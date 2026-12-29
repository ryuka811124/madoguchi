/**
 * Builds the stand-in org's sample data (all fictional). Six months of closed cases are
 * imported directly, the way a data migration would load history; the classifier is then
 * trained on them, and the open cases are created through the normal save path so that
 * classification, routing, milestones and flows run exactly as for a new inquiry.
 *
 *   npm run org:seed               rebuild var/org.db
 *   ESCALATE_IN_MIN=12 npm run org:seed   the demo complaint passes its SLA 12 minutes after seeding
 *   MADOGUCHI_AI=on npm run org:seed      turn on the optional Claude classifier (needs a credential)
 */
import { rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { scryptSync, randomBytes } from "node:crypto";
import { Org, type Rec } from "./org.ts";
import { rt, boot } from "./runtime.ts";
import { metadata, ROOT } from "./metadata.ts";
import * as dml from "./dml.ts";
import { caseFormulas } from "./dml.ts";
import { train } from "./apex/InquiryClassifier.ts";
import { measure, save, trainingBatch } from "./apex/ClassifierModel.ts";
import { AGENTS, ARTICLES, CATEGORIES, COMPANIES, CUSTOMER_NAMES, PRODUCTS, makeInquiry, rng, type Category } from "./seed-data.ts";
import { queue as aiQueue } from "./apex/InquiryAiClassifier.ts";

export const PASSWORD = "madoguchi-demo";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function hashPassword(pw: string): string {
  const salt = randomBytes(8).toString("hex");
  return `${salt}:${scryptSync(pw, salt, 32).toString("hex")}`;
}

const SKILL_OF: Record<Category, string> = {
  Product_Defect: "Product_Support", Order_Delivery: "Orders", Billing: "Billing", How_To: "Usage_Guidance", Repair_Warranty: "Repairs", Membership: "Membership",
};

const QUEUE_MEMBERS: Record<string, string[]> = {
  Technical_Support: ["sato", "yamamoto", "kimura"], Order_Support: ["inoue", "shimizu"], Billing_Desk: ["kato", "inoue"],
  Customer_Care: ["matsumoto", "sato", "shimizu"], Repair_Center: ["kimura", "yamamoto"], Membership_Desk: ["matsumoto", "kato"],
  Triage: ["hayashi", "shimizu"], Escalation_Desk: ["hayashi"],
};

const REPLIES: Record<Category, string> = {
  Product_Defect: "ご不便をおかけして申し訳ございません。本体のリセット手順をご案内します。改善しない場合は修理を承ります。",
  Order_Delivery: "お問い合わせありがとうございます。配送状況を確認し、お届け予定をご連絡いたします。",
  Billing: "ご確認ありがとうございます。請求内容を確認し、誤りがあれば返金の手続きをいたします。",
  How_To: "お問い合わせありがとうございます。設定の手順をご案内します。",
  Repair_Warranty: "修理のお申し込みを承りました。引き取りの日時をご案内します。",
  Membership: "お問い合わせありがとうございます。会員情報の手続きをご案内します。",
};

const COMMENTS_GOOD = ["丁寧に教えていただき助かりました。", "すぐに解決しました。ありがとうございます。", "説明がわかりやすかったです。", "対応が早くて安心しました。", ""];
const COMMENTS_MID = ["解決はしましたが、少し時間がかかりました。", "もう少し早く連絡がほしかったです。", ""];
const COMMENTS_BAD = ["何度も同じ説明をする必要があった。", "回答が遅かった。"];

export interface SeedOptions {
  /** Minutes after seeding at which the demo complaint passes its first-response target. */
  escalateInMin?: number;
  now?: Date;
}

export function seed(org: Org, opts: SeedOptions = {}) {
  const meta = metadata();
  boot(org, meta);
  const realNow = opts.now ?? new Date();
  const at = (t: number) => new Date(t);
  const setClock = (t: number) => (org.clock = () => at(t));
  setClock(realNow.getTime() - 200 * DAY);
  const r = rng(20261230);

  // ---------------------------------------------------------------- users
  const put = (sobject: string, rec: Partial<Rec>) => {
    const full = { Id: org.newId(sobject), CreatedDate: rt.nowIso(), ...rec } as Rec;
    org.put(sobject, full);
    return full;
  };
  const auto = put("User", { Name: "Automated Process", Username: "autoproc@madoguchi.example", Alias: "autoproc", IsActive: true, Profile: "System", UserType: "AutomatedProcess" });
  rt.automatedUserId = auto.Id;
  rt.userId = auto.Id;
  const integ = put("User", { Name: "EC サイト連携", Username: "integration@madoguchi.example", Alias: "ecapi", IsActive: true, Profile: "Integration", Email: "integration@madoguchi.example" });
  const guest = put("User", { Name: "サポートサイト ゲストユーザー", Username: "guest@madoguchi.example", Alias: "guest", IsActive: true, Profile: "Guest", UserType: "Guest" });
  put("PermissionSetAssignment", { AssigneeId: guest.Id, PermissionSet: "Madoguchi_Site_Guest" });
  const users: Record<string, Rec> = {};
  const pw = hashPassword(PASSWORD);
  for (const a of AGENTS) {
    users[a.key] = put("User", { Name: a.name, Username: a.email, Email: a.email, Alias: a.key, Title: a.title, IsActive: true, Profile: a.supervisor ? "Supervisor" : "Agent", PasswordHash: pw });
  }
  for (const a of AGENTS) if (!a.supervisor) org.put("User", { ...users[a.key], ManagerId: users.hayashi.Id });
  for (const a of AGENTS) {
    put("PermissionSetAssignment", { AssigneeId: users[a.key].Id, PermissionSet: "Madoguchi_Agent" });
    if (a.supervisor) put("PermissionSetAssignment", { AssigneeId: users[a.key].Id, PermissionSet: "Madoguchi_Supervisor" });
  }

  // ---------------------------------------------------------------- setup records from metadata
  const groups: Record<string, Rec> = {};
  for (const q of meta.queues) groups[q.developerName] = put("Group", { Name: q.name, DeveloperName: q.developerName, Type: "Queue" });
  for (const [q, members] of Object.entries(QUEUE_MEMBERS)) for (const m of members) put("GroupMember", { GroupId: groups[q].Id, UserOrGroupId: users[m].Id });
  const skills: Record<string, Rec> = {};
  for (const s of meta.skills) skills[s.developerName] = put("Skill", { DeveloperName: s.developerName, MasterLabel: s.label });
  for (const n of meta.notificationTypes) put("CustomNotificationType", { DeveloperName: n.developerName, CustomNotifTypeName: n.label });
  for (const m of meta.milestoneTypes) put("MilestoneType", { Name: m.name, Description: m.description });
  put("Entitlement", { Name: "標準サポート", Status: "Active", SlaProcessName: meta.entitlementProcess?.name });
  for (const a of AGENTS) {
    const res = put("ServiceResource", { Name: a.name, RelatedRecordId: users[a.key].Id, IsActive: true, ResourceType: "A", Case_Capacity__c: a.capacity });
    for (const [skill, level] of Object.entries(a.skills)) put("ServiceResourceSkill", { ServiceResourceId: res.Id, SkillId: skills[skill].Id, SkillLevel: level });
  }
  const presence = (key: string, status: string, since: number) => {
    for (const p of org.where("UserServicePresence", (p) => p.UserId === users[key].Id && p.IsCurrentState)) org.put("UserServicePresence", { ...p, IsCurrentState: false });
    put("UserServicePresence", { UserId: users[key].Id, StatusDeveloperName: status, IsCurrentState: true, StatusStartDate: at(since).toISOString() });
  };
  put("Inquiry_Ai_Settings__c", { Name: "組織の既定値", Enabled__c: process.env.MADOGUCHI_AI === "on", Model__c: "claude-opus-5-6", Use_Below_Confidence__c: 70 });
  const app = put("ConnectedApp", { Name: "EC サイト連携", ClientId: "3MVG9madoguchi.ec.local", ClientSecret: randomBytes(18).toString("hex"), RunAsUserId: integ.Id });

  // ---------------------------------------------------------------- knowledge
  for (const a of ARTICLES) {
    put("Knowledge__kav", {
      KnowledgeArticleId: org.newId("KnowledgeArticle"), Title: a.title, UrlName: a.urlName, Summary: a.summary, Answer__c: a.answer.replaceAll("\n", "<br>"),
      Inquiry_Category__c: a.category, PublishStatus: "Online", Language: "ja", IsVisibleInPkb: true, VersionNumber: 1, ArticleNumber: String(1000 + ARTICLES.indexOf(a)),
    });
  }

  // ---------------------------------------------------------------- history (imported)
  const agentsFor = (cat: Category) => AGENTS.filter((a) => !a.supervisor && a.skills[SKILL_OF[cat]]).map((a) => a.key);
  const ep = meta.entitlementProcess;
  const targetMin = (name: string, priority: string) => Number(ep.milestones.find((m: any) => m.milestoneName === name && m.milestoneCriteriaFilterItems[0].value === priority).minutesToComplete);
  const mt = (name: string) => org.one("MilestoneType", (t) => t.Name === name)!.Id;
  const ent = org.one("Entitlement", () => true)!.Id;
  const history: Rec[] = [];
  const HISTORY = 330;
  for (let i = 0; i < HISTORY; i++) {
    // spread over 180 days, denser recently
    const ageDays = Math.pow(r.next(), 1.3) * 180 + 0.4;
    const created = realNow.getTime() - ageDays * DAY;
    const cat = CATEGORIES[(i * 7 + r.int(0, 5)) % 6] as Category;
    const inq = makeInquiry(r, cat);
    const name = r.pick(CUSTOMER_NAMES);
    const complaint = r.chance(0.12);
    const priority = complaint ? "High" : r.chance(0.18) ? "Low" : "Medium";
    let ownerKey = r.pick(agentsFor(cat));
    if (ageDays < 30 && cat === "Product_Defect" && r.chance(0.55)) ownerKey = "sato";
    if (ageDays < 30 && cat === "How_To" && r.chance(0.35)) ownerKey = "sato";
    const owner = users[ownerKey];
    const frTarget = targetMin("First_Response", priority);
    const late = r.chance(ownerKey === "sato" ? 0.04 : 0.09);
    const frMin = late ? frTarget * (1.1 + r.next()) : frTarget * (0.08 + r.next() * 0.6);
    const resHours = r.chance(0.7) ? 2 + r.next() * 20 : 20 + r.next() * 50;
    const closed = Math.min(created + resHours * HOUR, realNow.getTime() - 2 * HOUR);
    const fr = Math.min(created + frMin * MIN, closed - MIN);
    const origin = r.pick(["Web", "Web", "Email", "Email", "Phone", "Chat", "API"]);
    const c: Rec = {
      Id: org.newId("Case"), CaseNumber: String(org.next("CaseNumber") + 1000).padStart(8, "0"), Subject: inq.subject, Description: inq.description,
      Status: "Closed", IsClosed: true, Priority: priority, Origin: origin, Inquiry_Type__c: complaint ? "Complaint" : r.chance(0.1) ? "Request" : "Inquiry",
      Category__c: cat, Suggested_Category__c: cat, Classified_By__c: "Agent", Classification_Confidence__c: null, Product_Name__c: inq.product,
      SuppliedName: name, SuppliedEmail: `customer${i + 1}@mail.example`, OwnerId: owner.Id, EntitlementId: ent, Escalation_Level__c: late && complaint ? 1 : 0,
      IsEscalated: late && complaint, SLA_Status__c: late ? "Violated" : "Met", Sentiment_Score__c: complaint ? -0.6 : 0, CreatedDate: at(created).toISOString(),
      CreatedById: auto.Id, ClosedDate: at(closed).toISOString(), First_Response_At__c: at(fr).toISOString(), LastModifiedDate: at(closed).toISOString(),
    };
    caseFormulas(c);
    org.put("Case", c);
    history.push(c);
    put("EmailMessage", { ParentId: c.Id, Incoming: true, Status: "0", FromName: name, FromAddress: c.SuppliedEmail, Subject: c.Subject, TextBody: c.Description, MessageDate: c.CreatedDate, CreatedDate: c.CreatedDate });
    put("EmailMessage", { ParentId: c.Id, Incoming: false, Status: "3", FromAddress: "support@madoguchi.example", ToAddress: c.SuppliedEmail, Subject: `Re: ${c.Subject} [${c.CaseNumber}]`, TextBody: REPLIES[cat], MessageDate: at(fr).toISOString(), CreatedDate: at(fr).toISOString(), CreatedById: owner.Id });
    for (const [name, startT, endT] of [["First_Response", created, fr], ["Resolution", created, closed]] as const) {
      const minutes = targetMin(name, priority);
      put("CaseMilestone", { CaseId: c.Id, MilestoneTypeId: mt(name), MilestoneName: name, StartDate: at(startT).toISOString(), TargetDate: at(startT + minutes * MIN).toISOString(), TargetResponseInMins: minutes, CompletionDate: at(endT).toISOString(), IsCompleted: true });
    }
    // about two thirds answer the survey
    if (r.chance(0.68)) {
      const base = late ? 2.6 : complaint ? 3.2 : ownerKey === "sato" ? 4.35 : 4.0;
      const score = Math.max(1, Math.min(5, Math.round(base + (r.next() - 0.5) * 2.2)));
      const comment = score >= 4 ? r.pick(COMMENTS_GOOD) : score === 3 ? r.pick(COMMENTS_MID) : r.pick(COMMENTS_BAD);
      put("Survey_Response__c", { Name: `SV-${String(org.next("Survey")).padStart(4, "0")}`, Case__c: c.Id, Token__c: randomBytes(12).toString("hex"), Status__c: "Answered", Score__c: score, Comment__c: comment || null, Sent_At__c: c.ClosedDate, Responded_At__c: at(closed + 3 * HOUR).toISOString() });
      org.put("Case", { ...c, CSAT_Score__c: score });
    }
  }

  // ---------------------------------------------------------------- classifier: last month's model, then last night's
  const categories = meta.categories();
  const older = history.filter((c) => new Date(c.ClosedDate).getTime() < realNow.getTime() - 30 * DAY).sort((a, b) => (a.ClosedDate < b.ClosedDate ? -1 : 1));
  const doc = (c: Rec) => ({ text: `${c.Subject} ${c.Description}`, category: c.Category__c });
  setClock(realNow.getTime() - 31 * DAY);
  const v1Holdout = older.filter((_, i) => i % 5 === 4);
  save(train(older.map(doc), categories), measure(train(older.filter((_, i) => i % 5 !== 4).map(doc), categories), v1Holdout, categories));
  const lastNight = new Date(realNow);
  lastNight.setHours(2, 0, 0, 0);
  if (lastNight.getTime() > realNow.getTime()) lastNight.setDate(lastNight.getDate() - 1);
  setClock(lastNight.getTime());
  trainingBatch();
  org.put("AsyncApexJob", { Id: org.newId("AsyncApexJob"), ApexClassName: "ClassifierTrainingBatch", JobType: "BatchApex", Status: "Completed", CompletedDate: lastNight.toISOString(), CreatedDate: lastNight.toISOString() });

  // ---------------------------------------------------------------- open cases (through the normal save path)
  for (const a of AGENTS) presence(a.key, "Available", realNow.getTime() - DAY);
  const open = (minsAgo: number, data: Partial<Rec>, after?: (c: Rec) => void) => {
    setClock(realNow.getTime() - minsAgo * MIN);
    rt.userId = auto.Id;
    const [c] = dml.insert("Case", data);
    dml.insert("EmailMessage", { ParentId: c.Id, Incoming: true, Status: "0", FromName: c.SuppliedName, FromAddress: c.SuppliedEmail, ToAddress: "support@madoguchi.example", Subject: c.Subject, TextBody: c.Description, MessageDate: c.CreatedDate });
    after?.(rt.org.get(c.Id)!);
    return rt.org.get(c.Id)!;
  };
  const reply = (c: Rec, who: string, minsAgo: number, body: string) => {
    setClock(realNow.getTime() - minsAgo * MIN);
    rt.as(users[who].Id, () => {
      dml.insert("EmailMessage", { ParentId: c.Id, Incoming: false, Status: "3", FromAddress: "support@madoguchi.example", ToAddress: c.SuppliedEmail, Subject: `Re: ${c.Subject} [${c.CaseNumber}]`, TextBody: body, MessageDate: rt.nowIso() });
      const ms = org.where("CaseMilestone", (m) => m.CaseId === c.Id && m.MilestoneName === "First_Response" && !m.IsCompleted);
      if (ms.length) dml.update("CaseMilestone", ms.map((m) => ({ Id: m.Id, CompletionDate: rt.nowIso() })));
      dml.update("Case", { Id: c.Id, First_Response_At__c: rt.nowIso(), Status: "Working" });
    });
  };
  // assigned cases: below the auto-assign threshold the agent has already set the category by hand
  const assign = (c: Rec, who: string, category?: string) => {
    rt.as(auto.Id, () => dml.update("Case", { Id: c.Id, OwnerId: users[who].Id }));
    const now = rt.org.get(c.Id)!;
    if (!now.Category__c) rt.as(users[who].Id, () => dml.update("Case", { Id: c.Id, Category__c: category ?? now.Suggested_Category__c, Classified_By__c: "Agent" }));
  };
  const web = (i: number) => ({ SuppliedName: CUSTOMER_NAMES[i % CUSTOMER_NAMES.length], SuppliedEmail: `open${i}@mail.example`, Origin: r.pick(["Web", "Email", "Chat"]) });

  // 佐藤's own open work
  const s1 = open(19 * 60, { ...web(1), Subject: "炊飯器 RC-10 の予約設定ができない", Description: "炊飯器 RC-10 のタイマー予約の設定方法がわかりません。説明書どおりにしても予約ランプが点きません。", Product_Name__c: "炊飯器 RC-10" });
  assign(s1, "sato");
  reply(s1, "sato", 18 * 60 + 40, "お問い合わせありがとうございます。予約ボタンを2秒長押ししてから時刻を合わせてください。");
  const s2 = open(5 * 60, { ...web(2), Subject: "空気清浄機 AP-300 から異音がします", Description: "購入して8か月ですが、運転中にカタカタと異音がするようになりました。フィルターは先月掃除しました。", Product_Name__c: "空気清浄機 AP-300" });
  assign(s2, "sato");
  reply(s2, "sato", 4 * 60 + 20, "ご不便をおかけしております。ファンに異物が挟まっていないか、次の手順でご確認ください。");
  setClock(realNow.getTime() - 4 * 60 * MIN);
  rt.as(users.sato.Id, () => dml.update("Case", { Id: s2.Id, Status: "Waiting" }));
  open(70, { ...web(3), Subject: "電子レンジ MW-26 のお手入れ方法", Description: "庫内のにおいが気になります。お手入れの方法を知りたいです。", Product_Name__c: "電子レンジ MW-26" }, (c) => assign(c, "sato"));

  // others' work, spread across the team
  const spread: [string, Category, number][] = [
    ["inoue", "Order_Delivery", 300], ["inoue", "Order_Delivery", 160], ["kato", "Billing", 210], ["kato", "Billing", 50], ["kato", "Membership", 380],
    ["matsumoto", "How_To", 120], ["matsumoto", "Membership", 90], ["kimura", "Repair_Warranty", 260], ["kimura", "Repair_Warranty", 180],
    ["kimura", "Repair_Warranty", 75], ["kimura", "Product_Defect", 140], ["yamamoto", "Product_Defect", 330], ["yamamoto", "Product_Defect", 100],
    ["shimizu", "Order_Delivery", 45], ["shimizu", "How_To", 230], ["hayashi", "Billing", 240], ["hayashi", "Order_Delivery", 200], ["hayashi", "Product_Defect", 180],
    ["hayashi", "Membership", 150], ["hayashi", "Repair_Warranty", 110],
  ];
  spread.forEach(([who, cat, minsAgo], i) => {
    const inq = makeInquiry(r, cat);
    const c = open(minsAgo, { ...web(10 + i), Subject: inq.subject, Description: inq.description, Product_Name__c: inq.product });
    assign(c, who, cat);
    // every case older than the tightest first-response target (30 min) has been answered in time;
    // a case that came in as High must still be inside its 8-hour resolution target
    if (minsAgo > 25) reply(c, who, minsAgo - r.int(8, 25), REPLIES[cat]);
  });

  // the low-confidence case waiting in triage (points vs. orders) — used in the learning demo
  open(35, { ...web(40), Subject: "ポイントについて", Description: "注文 A-30311 のポイントが付いていないようです。注文はキャンセルしていません。", Order_Number__c: "A-30311" });

  // the angry complaint whose first-response target passes during the demo
  const escIn = opts.escalateInMin ?? Number(process.env.ESCALATE_IN_MIN ?? 14);
  const complaint = open(30 - escIn, {
    SuppliedName: "田中 一郎", SuppliedEmail: "tanaka.ichiro@mail.example", Origin: "Email", Inquiry_Type__c: "Complaint", Order_Number__c: "A-48213", Product_Name__c: "冷蔵庫 FR-450",
    Subject: "注文した冷蔵庫がまだ届きません",
    Description: "注文番号 A-48213 の冷蔵庫 FR-450 が予定日を3日過ぎても届きません。何度も問い合わせているのに連絡がなく、本当にひどい対応です。二度と利用しません。",
  });
  assign(complaint, "inoue");

  // final presence: 佐藤 (the demo agent) starts offline, 山本 busy, 井上 offline
  setClock(realNow.getTime() - 20 * MIN);
  for (const a of AGENTS) presence(a.key, a.presence, realNow.getTime() - r.int(20, 90) * MIN);

  // housekeeping: notifications and queued AI jobs from the setup are not part of the demo
  for (const n of org.all("Notification")) org.remove("Notification", n.Id);
  aiQueue.length = 0;
  org.clock = null;
  return { users, groups, app, complaint };
}

if (import.meta.main) {
  const path = process.env.ORG_DB ?? join(ROOT, "var/org.db");
  rmSync(path, { force: true });
  const org = new Org(null);
  const t0 = Date.now();
  const out = seed(org);
  mkdirSync(dirname(path), { recursive: true });
  org.persist(path);
  writeFileSync(process.env.CONNECTED_APP ?? join(ROOT, "var/connected-app.json"), JSON.stringify({ client_id: out.app.ClientId, client_secret: out.app.ClientSecret }, null, 2));
  const cases = org.all("Case");
  console.log(`seeded: ${cases.length} cases (${cases.filter((c) => !c.IsClosed).length} open), ${org.all("User").length} users, ${org.all("Knowledge__kav").length} articles in ${Date.now() - t0} ms`);
  org.close();
}
