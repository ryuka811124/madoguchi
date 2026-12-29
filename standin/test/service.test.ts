import { beforeEach, describe, expect, it } from "vitest";
import { freshOrg } from "./helpers.ts";
import * as C from "../server/apex/controllers.ts";
import * as SlaMonitorJob from "../server/apex/SlaMonitorJob.ts";
import * as dml from "../server/dml.ts";
import { rt, ApexError } from "../server/runtime.ts";
import { runDashboard, runListView, runReport } from "../server/reports.ts";
import { queue as aiQueue, runJob, setClient } from "../server/apex/InquiryAiClassifier.ts";

const RV = {
  name: "山田 花子", email: "hanako@mail.example", product: "ロボット掃除機 RV-20",
  subject: "ロボット掃除機の電源が入らない",
  description: "昨日まで使えていたロボット掃除機 RV-20 の電源が入らなくなりました。充電台に置いてもランプが点きません。",
};
const POINTS = { name: "小林 大地", email: "daichi@mail.example", subject: "ポイントについて", description: "注文 A-30311 のポイントが付いていないようです。注文はキャンセルしていません。" };

let o: ReturnType<typeof freshOrg>;
const caseBy = (number: string) => o.org.one("Case", (c) => c.CaseNumber === number)!;
const milestones = (id: string) => o.org.where("CaseMilestone", (m) => m.CaseId === id);

beforeEach(() => {
  o = freshOrg();
  aiQueue.length = 0;
});

describe("intake and routing (CaseTrigger + Case_Intake_Routing)", () => {
  it("classifies a web inquiry and assigns it to the least-loaded available agent with the skill", () => {
    o.online("sato");
    const { caseNumber } = o.guest(() => C.submitInquiry(RV));
    const c = caseBy(caseNumber);
    expect(c.Category__c).toBe("Product_Defect");
    expect(c.Classified_By__c).toBe("Model");
    expect(c.Classification_Confidence__c).toBeGreaterThan(70);
    expect(c.OwnerId).toBe(o.users.sato.Id);
    expect(c.Suggested_Queue__c).toBe("Technical_Support");
    expect(c.Origin).toBe("Web");

    const ms = milestones(c.Id);
    expect(ms.map((m) => m.MilestoneName).sort()).toEqual(["First_Response", "Resolution"]);
    const first = ms.find((m) => m.MilestoneName === "First_Response")!;
    expect(new Date(first.TargetDate).getTime() - new Date(first.StartDate).getTime()).toBe(120 * 60_000);

    const n = o.notificationsOf("sato");
    expect(n).toHaveLength(1);
    expect(n[0].TypeName).toBe("Case_Assigned");
    expect(n[0].Body).toContain(caseNumber);
    expect(o.events.some((e) => e.channel === "/event/Case_Update__e" && e.payload.Case_Id__c === c.Id)).toBe(true);
  });

  it("does not route to an agent who is offline", () => {
    const { caseNumber } = o.guest(() => C.submitInquiry(RV));
    expect(o.org.get(caseBy(caseNumber).OwnerId)!.Name).not.toBe("佐藤 健");
  });

  it("keeps a low-confidence inquiry in the triage queue without an agent", () => {
    const { caseNumber } = o.guest(() => C.submitInquiry(POINTS));
    const c = caseBy(caseNumber);
    expect(c.Category__c ?? null).toBeNull();
    expect(c.Classification_Confidence__c).toBeLessThan(65);
    expect(o.org.get(c.OwnerId)!.DeveloperName).toBe("Triage");
    expect(aiQueue).toHaveLength(0); // the AI step is off by default
  });

  it("asks Claude only when the AI setting is on, and applies a confident answer", async () => {
    const s = o.org.all("Inquiry_Ai_Settings__c")[0];
    o.org.put("Inquiry_Ai_Settings__c", { ...s, Enabled__c: true });
    const { caseNumber } = o.guest(() => C.submitInquiry(POINTS));
    const c = caseBy(caseNumber);
    expect(aiQueue).toEqual([c.Id]);

    let request: any;
    setClient({
      beta: { messages: { create: async (req: any) => {
        request = req;
        return { stop_reason: "end_turn", model: "claude-opus-5-6", content: [{ type: "text", text: JSON.stringify({ category: "Membership", confidence: 88, reason: "ポイント付与の確認のため" }) }] };
      } } },
    } as any);
    o.online("matsumoto");
    await runJob(c.Id);
    setClient(null);

    expect(request.model).toBe("claude-opus-5-6");
    expect(request.output_config.format.schema.properties.category.enum).toContain("Membership");
    expect(request.fallbacks).toBe("default");
    const after = o.org.get(c.Id)!;
    expect(after.Classified_By__c).toBe("AI");
    expect(after.Category__c).toBe("Membership");
    expect(o.org.get(after.OwnerId)!.UserType).toBeUndefined();
    expect(o.org.where("CaseComment", (n) => n.ParentId === c.Id)[0].CommentBody).toContain("AI 分類");
  });

  it("records a note and leaves the case alone when the AI answer is unusable", async () => {
    const s = o.org.all("Inquiry_Ai_Settings__c")[0];
    o.org.put("Inquiry_Ai_Settings__c", { ...s, Enabled__c: true });
    const { caseNumber } = o.guest(() => C.submitInquiry(POINTS));
    const c = caseBy(caseNumber);
    setClient({ beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [], model: "claude-opus-5-6" }) } } } as any);
    await runJob(c.Id);
    setClient(null);
    expect(o.org.get(c.Id)!.Category__c ?? null).toBeNull();
    expect(o.org.where("CaseComment", (n) => n.ParentId === c.Id)[0].CommentBody).toContain("refusal");
  });

  it("raises an angry complaint to High and alerts the customer relations desk", () => {
    const { caseNumber } = o.guest(() =>
      C.submitInquiry({ ...RV, inquiryType: "Complaint", subject: "対応がひどい", description: "何度も連絡しているのに返事がない。最悪です。二度と買いません。" }),
    );
    const c = caseBy(caseNumber);
    expect(c.Priority).toBe("High");
    expect(c.Sentiment_Score__c).toBeLessThanOrEqual(-0.5);
    const desk = o.notificationsOf("hayashi").filter((n) => n.Title === "強い不満のある苦情が届きました");
    expect(desk).toHaveLength(1);
  });

  it("rejects an inquiry without the required fields", () => {
    expect(() => o.guest(() => C.submitInquiry({ ...RV, email: "not-an-address" }))).toThrow(ApexError);
    expect(() => o.guest(() => C.submitInquiry({ ...RV, subject: " " }))).toThrow("お名前・メールアドレス・件名・内容を入力してください。");
  });
});

describe("SLA monitoring and escalation (SlaMonitorJob + Case_Sla_Escalation)", () => {
  it("warns, then escalates the complaint to the owner's manager when its first response is late", () => {
    const id = o.complaint.Id;
    expect(o.org.get(id)!.SLA_Status__c).toBe("On_Track");

    o.at(8);
    rt.as(rt.automatedUserId, () => SlaMonitorJob.run(rt.now()));
    expect(o.org.get(id)!.SLA_Status__c).toBe("Warning");

    o.at(15);
    rt.as(rt.automatedUserId, () => SlaMonitorJob.run(rt.now()));
    const c = o.org.get(id)!;
    expect(c.SLA_Status__c).toBe("Violated");
    expect(c.Status).toBe("Escalated");
    expect(c.Escalation_Level__c).toBe(1);
    expect(c.OwnerId).toBe(o.users.hayashi.Id);
    expect(c.Escalation_Reason__c).toBe("SLA の期限を超過しました（優先度 High）");
    const n = o.notificationsOf("hayashi").filter((x) => x.TypeName === "Case_Escalated");
    expect(n).toHaveLength(1);
    expect(n[0].TargetId).toBe(id);

    // running again changes nothing: Violated is final and the flow only fires on the change
    rt.as(rt.automatedUserId, () => SlaMonitorJob.run(rt.now()));
    expect(o.org.get(id)!.Escalation_Level__c).toBe(1);
  });

  it("sends a second escalation to the customer relations desk queue", () => {
    o.as("hayashi", () => C.escalate({ caseId: o.complaint.Id, reason: "一次対応" }));
    o.as("hayashi", () => C.escalate({ caseId: o.complaint.Id, reason: "お客様相談室へ" }));
    const c = o.org.get(o.complaint.Id)!;
    expect(c.Escalation_Level__c).toBe(2);
    expect(o.org.get(c.OwnerId)!.DeveloperName).toBe("Escalation_Desk");
  });

  it("completes the first-response milestone when the agent replies in time", () => {
    o.online("sato");
    const { caseNumber } = o.guest(() => C.submitInquiry(RV));
    const c = caseBy(caseNumber);
    o.at(6);
    const items = o.as("sato", () => C.sendReply({ caseId: c.Id, body: "電源ボタンを10秒長押ししてください。" }));
    expect(items[0].kind).toBe("emailOut");
    const first = milestones(c.Id).find((m) => m.MilestoneName === "First_Response")!;
    expect(first.IsCompleted).toBe(true);
    const after = o.org.get(c.Id)!;
    expect(after.Status).toBe("Working");
    expect(after.First_Response_Minutes__c).toBe(6);
    const sla = o.as("sato", () => C.getServiceLevel({ caseId: c.Id }));
    expect(sla.milestones.find((m) => m.name === "First_Response")!.isViolated).toBe(false);
  });
});

describe("closing and satisfaction (Case_Closed_Survey + Survey_Answered)", () => {
  it("emails a survey link on close and copies the answer to the case", () => {
    o.online("sato");
    const { caseNumber } = o.guest(() => C.submitInquiry(RV));
    const c = caseBy(caseNumber);
    o.as("sato", () => C.sendReply({ caseId: c.Id, body: "リセット手順をご案内します。" }));
    o.at(30);
    o.as("sato", () => dml.update("Case", { Id: c.Id, Status: "Closed" }));

    const survey = o.org.one("Survey_Response__c", (s) => s.Case__c === c.Id)!;
    expect(survey.Status__c).toBe("Sent");
    const mail = o.org.where("EmailMessage", (e) => e.ParentId === c.Id && e.Subject.includes("アンケート"))[0];
    expect(mail.TextBody).toContain(`/s/survey?t=${survey.Token__c}`);
    expect(o.org.get(c.Id)!.Resolution_Hours__c).toBe(0.5);

    const status = o.guest(() => C.getStatus({ caseNumber, email: RV.email }));
    expect(status.statusLabel).toBe("完了");
    expect(status.surveyUrl).toContain(survey.Token__c);

    o.guest(() => C.submitSurvey({ token: survey.Token__c, score: 5, comment: "すぐに直りました" }));
    expect(o.org.get(c.Id)!.CSAT_Score__c).toBe(5);
    expect(o.notificationsOf("hayashi").some((n) => n.TypeName === "Low_Satisfaction")).toBe(false);
    expect(() => o.guest(() => C.submitSurvey({ token: survey.Token__c, score: 4 }))).toThrow("このアンケートには回答済みです。");
  });

  it("alerts the desk about a low score", () => {
    const open = o.org.one("Case", (c) => !c.IsClosed && c.OwnerId === o.users.kato.Id)!;
    o.as("kato", () => dml.update("Case", { Id: open.Id, Status: "Closed" }));
    const survey = o.org.one("Survey_Response__c", (s) => s.Case__c === open.Id)!;
    o.guest(() => C.submitSurvey({ token: survey.Token__c, score: 2, comment: "回答が遅かった" }));
    const n = o.notificationsOf("hayashi").filter((x) => x.TypeName === "Low_Satisfaction");
    expect(n).toHaveLength(1);
    expect(n[0].Body).toBe("満足度 2：回答が遅かった");
  });

  it("does not show another customer's case", () => {
    const c = o.org.one("Case", (x) => !x.IsClosed && !!x.SuppliedEmail)!;
    expect(() => o.guest(() => C.getStatus({ caseNumber: c.CaseNumber, email: "someone@else.example" }))).toThrow(ApexError);
  });
});

describe("reports, dashboards and list views (from the metadata)", () => {
  it("computes the agent dashboard for the person viewing it", () => {
    const d = runDashboard("Service_Agent_Dashboard", o.users.sato.Id);
    const open = o.org.where("Case", (c) => c.OwnerId === o.users.sato.Id && !c.IsClosed).length;
    const metric = d.components.find((c) => c.type === "Metric")!;
    expect(metric.value).toBe(open);
    const byPriority = d.components.find((c) => c.type === "Bar")!;
    expect(byPriority.groups!.reduce((a, g) => a + g.count, 0)).toBe(open);

    const since = new Date(o.org.now().getTime() - 30 * 86_400_000);
    const scores = o.org
      .where("Case", (c) => c.OwnerId === o.users.sato.Id && c.Status === "Closed" && c.CSAT_Score__c != null && new Date(c.ClosedDate) >= since)
      .map((c) => c.CSAT_Score__c);
    const csat = d.components.find((c) => c.title === "満足度")!;
    expect(csat.value).toBeCloseTo(scores.reduce((a, b) => a + b, 0) / scores.length, 6);
    expect(csat.gauge).toMatchObject({ min: 0, max: 5, break1: 3, break2: 4 });
  });

  it("scopes organization reports to every case", () => {
    expect(runReport("Service_Reports/Team_Open_Cases").rowCount).toBe(o.org.where("Case", (c) => !c.IsClosed).length);
    const team = runDashboard("Service_Supervisor_Dashboard", o.users.hayashi.Id);
    expect(team.components).toHaveLength(8);
  });

  it("lists the triage queue and the agent's own open cases", () => {
    const triage = runListView("Triage_Queue");
    expect(triage.rows.length).toBeGreaterThan(0);
    for (const r of triage.rows) expect(o.org.get(r.OwnerId)!.DeveloperName).toBe("Triage");
    const mine = runListView("My_Open_Cases", o.users.sato.Id);
    expect(mine.rows.every((r) => r.OwnerId === o.users.sato.Id && !r.IsClosed)).toBe(true);
  });
});

describe("InquiryRestResource", () => {
  it("creates a case from the EC site and reports its status", () => {
    const integ = o.org.one("User", (u) => u.Profile === "Integration")!;
    rt.as(integ.Id, () => {
      expect(C.restCreate(null).status).toBe(400);
      expect(C.restCreate({ subject: "x" }).body[0].errorCode).toBe("REQUIRED_FIELD_MISSING");
      const out = C.restCreate({ name: "高橋 誠", email: "makoto@mail.example", orderNumber: "A-51172", subject: "同じ注文で二重に請求されています", description: "クレジットカードの請求が2回計上されています。返金をお願いします。" });
      expect(out.status).toBe(201);
      expect(out.body.category).toBe("Billing");
      expect(out.body.queue).toBe("Billing_Desk");
      expect(o.org.get(out.body.id)!.Origin).toBe("API");
      const st = C.restStatus(out.body.caseNumber);
      expect(st.status).toBe(200);
      expect(st.body.serviceLevel.milestones).toHaveLength(2);
      expect(C.restStatus("99999999").status).toBe(404);
    });
  });
});

describe("learning from corrections (ClassifierAdminController)", () => {
  it("reroutes a triaged case when an agent confirms its category, and counts the correction", () => {
    const triaged = o.org.one("Case", (c) => c.Subject === "ポイントについて")!;
    o.online("matsumoto");
    const result = o.as("hayashi", () => C.applyCategory({ caseId: triaged.Id, category: "Membership", reroute: true }));
    expect(result.category).toBe("Membership");
    expect(result.method).toBe("Agent");
    expect(["松本 さくら", "加藤 大輔"]).toContain(result.ownerName);
    expect(o.as("hayashi", () => C.getSetup()).corrections).toBeGreaterThanOrEqual(1);
  });

  it("lets only supervisors retrain, and activates the new model", () => {
    expect(() => o.as("sato", () => C.retrain())).toThrow("分類モデルを管理する権限がありません。");
    const before = o.as("hayashi", () => C.getModels());
    o.at(60);
    o.as("hayashi", () => C.retrain());
    const after = o.as("hayashi", () => C.getModels());
    expect(after).toHaveLength(before.length + 1);
    expect(after.filter((m) => m.active)).toHaveLength(1);
    expect(after[0].active).toBe(true);
    expect(after[0].accuracy).toBeGreaterThan(80);
    expect(o.org.one("AsyncApexJob", (j) => j.ApexClassName === "ClassifierTrainingBatch")).toBeTruthy();
  });
});
