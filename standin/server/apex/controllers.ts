/**
 * Mirrors of the @AuraEnabled controllers and the REST resource:
 * KnowledgeService.cls, CaseConsoleController.cls, InquiryIntakeController.cls,
 * SurveyController.cls, InquiryRestResource.cls, ClassifierAdminController.cls.
 */
import { rt, ApexError } from "../runtime.ts";
import type { Rec } from "../org.ts";
import * as dml from "../dml.ts";
import { bigrams, normalize, jaccard, tokens, type Result } from "./InquiryClassifier.ts";
import { recommend, type Recommendation } from "./AgentRecommender.ts";
import * as MilestoneService from "./MilestoneService.ts";
import { routeOne, escalateOne, SUPPORT_ADDRESS, siteUrl } from "./actions.ts";
import * as Notifier from "./Notifier.ts";
import { trainingBatch } from "./ClassifierModel.ts";
import { isViolated } from "../entitlements.ts";

const round = (n: number, p: number) => Math.round(n * 10 ** p) / 10 ** p;
const stripHtml = (s: string) => s.replace(/<[^>]*>/g, "");

// ================================================================ KnowledgeService
export const CATEGORY_BONUS = 15;
export const MIN_SCORE = 8;

export interface Article {
  id: string;
  knowledgeArticleId: string;
  title: string;
  summary: string;
  answer: string;
  urlName: string;
  category: string;
  score: number;
  attached: boolean;
}

export function suggest(text: string, category: string | null, max: number, publicOnly: boolean): Article[] {
  const query = bigrams(normalize(text));
  const scored: Article[] = [];
  for (const k of rt.org.where("Knowledge__kav", (k) => k.PublishStatus === "Online" && k.Language === "ja")) {
    if (publicOnly && !k.IsVisibleInPkb) continue;
    let score = jaccard(query, bigrams(normalize(`${k.Title} ${k.Summary}`))) * 100;
    if (category && k.Inquiry_Category__c === category) score += CATEGORY_BONUS;
    if (score < MIN_SCORE) continue;
    scored.push({
      id: k.Id, knowledgeArticleId: k.KnowledgeArticleId, title: k.Title, summary: k.Summary, answer: stripHtml(k.Answer__c ?? ""),
      urlName: k.UrlName, category: k.Inquiry_Category__c, score: round(score, 1), attached: false,
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, max);
}

// ================================================================ CaseConsoleController
export interface Classification {
  category: string | null;
  suggestedCategory: string | null;
  confidence: number | null;
  method: string | null;
  sentiment: number | null;
  inquiryType: string | null;
  detail: Result | null;
  recommendation: Recommendation;
  similar: { id: string; caseNumber: string; subject: string; category: string; similarity: number }[];
  ownerName: string | null;
  queueLabel: string | null;
  categoryLabels: Record<string, string>;
}

const caseOrThrow = (id: string) => {
  const c = rt.org.get(id);
  if (!c || !id.startsWith("500")) throw new ApexError("ケースが見つかりません。");
  return c;
};

export function getClassification({ caseId }: { caseId: string }): Classification {
  const c = caseOrThrow(caseId);
  const category = c.Category__c ?? c.Suggested_Category__c;
  const recommendation = recommend(category, c.Inquiry_Type__c, c.Sentiment_Score__c);
  const labels: Record<string, string> = {};
  for (const v of rt.meta.picklist("Case", "Category__c")) labels[v.value] = v.label;
  return {
    category: c.Category__c ?? null,
    suggestedCategory: c.Suggested_Category__c ?? null,
    confidence: c.Classification_Confidence__c ?? null,
    method: c.Classified_By__c ?? null,
    sentiment: c.Sentiment_Score__c ?? null,
    inquiryType: c.Inquiry_Type__c ?? null,
    detail: c.Classification_Detail__c ? JSON.parse(c.Classification_Detail__c) : null,
    recommendation,
    similar: similarCases(c, 3),
    ownerName: rt.org.get(c.OwnerId)?.Name ?? null,
    queueLabel: rt.org.one("Group", (g) => g.Type === "Queue" && g.DeveloperName === recommendation.queue)?.Name ?? null,
    categoryLabels: labels,
  };
}

export function similarCases(c: Rec, max: number) {
  const mine = tokens(c.Subject, c.Description);
  const others = rt.org
    .where("Case", (o) => o.IsClosed && !!o.Category__c && o.Id !== c.Id)
    .sort((a, b) => (a.ClosedDate < b.ClosedDate ? 1 : -1))
    .slice(0, 400);
  const found = [];
  for (const o of others) {
    const sim = jaccard(mine, tokens(o.Subject, o.Description));
    if (sim < 0.12) continue;
    found.push({ id: o.Id, caseNumber: o.CaseNumber, subject: o.Subject, category: o.Category__c, similarity: round(sim * 100, 0) });
  }
  found.sort((a, b) => b.similarity - a.similarity);
  return found.slice(0, max);
}

export function applyCategory({ caseId, category, reroute }: { caseId: string; category: string; reroute: boolean }): Classification {
  caseOrThrow(caseId);
  dml.update("Case", { Id: caseId, Category__c: category, Classified_By__c: "Agent" });
  if (reroute === true) routeOne(caseId);
  return getClassification({ caseId });
}

export function getServiceLevel({ caseId }: { caseId: string }) {
  const c = caseOrThrow(caseId);
  const milestones = rt.org
    .where("CaseMilestone", (m) => m.CaseId === caseId)
    .sort((a, b) => (a.TargetDate < b.TargetDate ? -1 : 1))
    .map((m) => ({ name: m.MilestoneName, startDate: m.StartDate, targetDate: m.TargetDate, completionDate: m.CompletionDate ?? null, isViolated: isViolated(m) }));
  return {
    slaStatus: c.SLA_Status__c ?? null,
    priority: c.Priority ?? null,
    escalationLevel: c.Escalation_Level__c ?? 0,
    escalatedAt: c.Escalated_At__c ?? null,
    escalationReason: c.Escalation_Reason__c ?? null,
    serverNow: rt.nowIso(),
    milestones,
  };
}

export function escalate({ caseId, reason }: { caseId: string; reason?: string }) {
  caseOrThrow(caseId);
  const r = escalateOne(caseId, reason?.trim() ? reason : "担当者による手動エスカレーション");
  Notifier.send("Case_Escalated", new Set([r.recipientId]), "ケースがエスカレーションされました", r.message, caseId);
  return getServiceLevel({ caseId });
}

export interface TimelineItem {
  id: string;
  kind: "emailIn" | "emailOut" | "call" | "note" | "change";
  at: string;
  actor: string | null;
  title: string | null;
  body: string | null;
}

const userName = (id: string | null | undefined) => rt.org.get(id)?.Name ?? null;

export function getTimeline({ caseId }: { caseId: string }): TimelineItem[] {
  caseOrThrow(caseId);
  const items: TimelineItem[] = [];
  for (const e of rt.org.where("EmailMessage", (e) => e.ParentId === caseId)) {
    items.push({ id: e.Id, kind: e.Incoming ? "emailIn" : "emailOut", at: e.MessageDate, actor: e.Incoming ? (e.FromName ?? e.FromAddress) : userName(e.CreatedById), title: e.Subject, body: e.TextBody });
  }
  for (const t of rt.org.where("Task", (t) => t.WhatId === caseId && t.TaskSubtype === "Call")) {
    items.push({ id: t.Id, kind: "call", at: t.CreatedDate, actor: userName(t.CreatedById), title: t.Subject, body: t.Description });
  }
  for (const n of rt.org.where("CaseComment", (n) => n.ParentId === caseId)) {
    items.push({ id: n.Id, kind: "note", at: n.CreatedDate, actor: userName(n.CreatedById), title: "社内メモ", body: n.CommentBody });
  }
  const fields = new Set(["Status", "Owner", "Priority", "Category__c", "SLA_Status__c", "Escalation_Level__c"]);
  for (const h of rt.org.where("CaseHistory", (h) => h.CaseId === caseId && fields.has(h.Field))) {
    const label = (v: any) => (v === null || v === undefined || v === "" ? "—" : rt.meta.label("Case", h.Field, v));
    const title = h.Field === "Owner" ? "所有者" : rt.meta.fieldLabel("Case", h.Field);
    items.push({ id: h.Id, kind: "change", at: h.CreatedDate, actor: userName(h.CreatedById), title, body: `${label(h.OldValue)} → ${label(h.NewValue)}` });
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return items;
}

function respond(c: Rec) {
  MilestoneService.complete(new Set([c.Id]), MilestoneService.FIRST_RESPONSE, rt.now());
  if (rt.org.get(c.Id)!.Status === "New") dml.update("Case", { Id: c.Id, Status: "Working" });
}

export function sendReply({ caseId, body }: { caseId: string; body: string }) {
  if (!body?.trim()) throw new ApexError("返信の本文を入力してください。");
  const c = caseOrThrow(caseId);
  const to = rt.org.get(c.ContactId)?.Email ?? c.SuppliedEmail;
  rt.org.transaction(() => {
    dml.insert("EmailMessage", { ParentId: caseId, Incoming: false, Status: "3", FromAddress: SUPPORT_ADDRESS, ToAddress: to, Subject: `Re: ${c.Subject} [${c.CaseNumber}]`, TextBody: body, MessageDate: rt.nowIso() });
    respond(c);
  });
  return getTimeline({ caseId });
}

export function logCall({ caseId, summary }: { caseId: string; summary: string }) {
  if (!summary?.trim()) throw new ApexError("通話の内容を入力してください。");
  const c = caseOrThrow(caseId);
  rt.org.transaction(() => {
    dml.insert("Task", { WhatId: caseId, Subject: "お電話", Description: summary, TaskSubtype: "Call", Status: "Completed", ActivityDate: rt.nowIso().slice(0, 10) });
    respond(c);
  });
  return getTimeline({ caseId });
}

export function addNote({ caseId, body }: { caseId: string; body: string }) {
  if (!body?.trim()) throw new ApexError("メモを入力してください。");
  caseOrThrow(caseId);
  dml.insert("CaseComment", { ParentId: caseId, CommentBody: body, IsPublished: false });
  return getTimeline({ caseId });
}

export function getSuggestedArticles({ caseId }: { caseId: string }): Article[] {
  const c = caseOrThrow(caseId);
  const articles = suggest(`${c.Subject} ${c.Description}`, c.Category__c ?? c.Suggested_Category__c, 3, false);
  const attached = new Set(rt.org.where("CaseArticle", (a) => a.CaseId === caseId).map((a) => a.KnowledgeArticleId));
  for (const a of articles) a.attached = attached.has(a.knowledgeArticleId);
  return articles;
}

export function attachArticle({ caseId, knowledgeArticleId }: { caseId: string; knowledgeArticleId: string }) {
  caseOrThrow(caseId);
  if (!rt.org.one("CaseArticle", (a) => a.CaseId === caseId && a.KnowledgeArticleId === knowledgeArticleId)) {
    dml.insert("CaseArticle", { CaseId: caseId, KnowledgeArticleId: knowledgeArticleId });
  }
  return null;
}

// ================================================================ InquiryIntakeController (guest)
export function suggestArticles({ subject, description }: { subject?: string; description?: string }): Article[] {
  const text = `${subject ?? ""} ${description ?? ""}`;
  if (text.trim().length < 4) return [];
  return suggest(text, null, 3, true);
}

export function submitInquiry(p: { name: string; email: string; phone?: string; inquiryType?: string; product?: string; orderNumber?: string; subject: string; description: string }) {
  if (!p.name?.trim() || !p.email?.trim() || !p.subject?.trim() || !p.description?.trim()) throw new ApexError("お名前・メールアドレス・件名・内容を入力してください。");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim())) throw new ApexError("メールアドレスの形式を確認してください。");
  const c = rt.org.transaction(() => {
    const [c] = dml.insert("Case", {
      Origin: "Web", SuppliedName: p.name.trim(), SuppliedEmail: p.email.trim(), SuppliedPhone: p.phone || null,
      Inquiry_Type__c: p.inquiryType || "Inquiry", Product_Name__c: p.product || null, Order_Number__c: p.orderNumber || null,
      Subject: p.subject.trim(), Description: p.description.trim(),
    });
    dml.insert("EmailMessage", { ParentId: c.Id, Incoming: true, Status: "0", FromName: c.SuppliedName, FromAddress: c.SuppliedEmail, ToAddress: SUPPORT_ADDRESS, Subject: c.Subject, TextBody: c.Description, MessageDate: rt.nowIso() });
    return rt.org.get(c.Id)!;
  });
  return { caseNumber: c.CaseNumber, email: c.SuppliedEmail };
}

export function getStatus({ caseNumber, email }: { caseNumber: string; email: string }) {
  const c = rt.org.one("Case", (c) => c.CaseNumber === caseNumber && c.SuppliedEmail === email);
  if (!c) throw new ApexError("受付番号とメールアドレスの組み合わせが見つかりません。");
  const messages = rt.org
    .where("EmailMessage", (e) => e.ParentId === c.Id)
    .sort((a, b) => (a.MessageDate < b.MessageDate ? -1 : 1))
    .map((e) => ({ direction: e.Incoming ? "in" : "out", at: e.MessageDate, body: e.TextBody }));
  const sv = rt.org.where("Survey_Response__c", (s) => s.Case__c === c.Id).sort((a, b) => (a.Sent_At__c < b.Sent_At__c ? 1 : -1))[0];
  return {
    caseNumber: c.CaseNumber,
    subject: c.Subject,
    status: c.Status,
    statusLabel: rt.meta.label("Case", "Status", c.Status),
    createdDate: c.CreatedDate,
    messages,
    surveyUrl: sv ? `${siteUrl()}/survey?t=${sv.Token__c}` : null,
    surveyAnswered: sv ? sv.Status__c === "Answered" : false,
  };
}

// ================================================================ SurveyController (guest)
function findSurvey(token: string) {
  const s = token ? rt.org.one("Survey_Response__c", (s) => s.Token__c === token) : undefined;
  if (!s) throw new ApexError("アンケートが見つかりません。リンクを確認してください。");
  return s;
}

export function getSurvey({ token }: { token: string }) {
  const s = findSurvey(token);
  const c = rt.org.get(s.Case__c)!;
  return { caseNumber: c.CaseNumber, subject: c.Subject, answered: s.Status__c === "Answered", score: s.Score__c ?? null };
}

export function submitSurvey({ token, score, comment }: { token: string; score: number; comment?: string }) {
  if (!Number.isInteger(score) || score < 1 || score > 5) throw new ApexError("満足度を 1〜5 で選んでください。");
  const s = findSurvey(token);
  if (s.Status__c === "Answered") throw new ApexError("このアンケートには回答済みです。");
  dml.update("Survey_Response__c", { Id: s.Id, Score__c: score, Comment__c: comment ? comment.slice(0, 4000) : null, Status__c: "Answered", Responded_At__c: rt.nowIso() });
  return getSurvey({ token });
}

// ================================================================ InquiryRestResource
export function describe(caseId: string) {
  const c = rt.org.get(caseId)!;
  const detail = c.Classification_Detail__c ? (JSON.parse(c.Classification_Detail__c) as Result) : null;
  return {
    id: c.Id,
    caseNumber: c.CaseNumber,
    status: c.Status,
    priority: c.Priority,
    category: c.Category__c ?? c.Suggested_Category__c ?? null,
    confidence: c.Classification_Confidence__c ?? null,
    classifiedBy: c.Classified_By__c ?? null,
    owner: rt.org.get(c.OwnerId)?.Name ?? null,
    queue: c.Suggested_Queue__c ?? null,
    keywords: detail?.keywords ?? [],
  };
}

export function restCreate(body: any): { status: number; body: any } {
  if (!body || typeof body !== "object") return { status: 400, body: [{ errorCode: "INVALID_JSON", message: "JSON を解析できません" }] };
  if (!body.subject?.trim?.() || !body.description?.trim?.() || !body.email?.trim?.()) {
    return { status: 400, body: [{ errorCode: "REQUIRED_FIELD_MISSING", message: "subject・description・email は必須です" }] };
  }
  const [c] = dml.insert("Case", {
    Origin: body.channel || "API", SuppliedName: body.name ?? null, SuppliedEmail: body.email, SuppliedPhone: body.phone ?? null,
    Inquiry_Type__c: body.inquiryType || "Inquiry", Product_Name__c: body.product ?? null, Order_Number__c: body.orderNumber ?? null,
    Subject: body.subject, Description: body.description,
  });
  return { status: 201, body: describe(c.Id) };
}

export function restStatus(caseNumber: string): { status: number; body: any } {
  const c = rt.org.one("Case", (c) => c.CaseNumber === caseNumber);
  if (!c) return { status: 404, body: [{ errorCode: "NOT_FOUND", message: `ケース ${caseNumber} はありません` }] };
  return { status: 200, body: { ...describe(c.Id), serviceLevel: getServiceLevel({ caseId: c.Id }) } };
}

// ================================================================ ClassifierAdminController
export function getModels() {
  return rt.org
    .all("Classifier_Model__c")
    .sort((a, b) => (a.Trained_At__c < b.Trained_At__c ? 1 : -1))
    .slice(0, 10)
    .map((m) => ({ id: m.Id, name: m.Name, trainedCases: m.Trained_Cases__c ?? 0, trainedAt: m.Trained_At__c, accuracy: m.Accuracy__c ?? null, active: m.Is_Active__c }));
}

export function getSetup() {
  const models = getModels();
  const labels = Object.fromEntries(rt.meta.picklist("Case", "Category__c").map((v) => [v.value, v.label]));
  const ruleMap = rt.meta.customMetadata.Classification_Rule__mdt ?? {};
  const rules = Object.keys(ruleMap).sort().map((n) => {
    const r = ruleMap[n];
    return { name: n, keyword: r.Keyword__c, signal: r.Signal__c, category: r.Category__c || null, categoryLabel: r.Category__c ? labels[r.Category__c] : "", weight: r.Weight__c };
  });
  const queueNames = new Map(rt.org.where("Group", (g) => g.Type === "Queue").map((g) => [g.DeveloperName, g.Name]));
  const routes = [];
  for (const v of rt.meta.picklist("Case", "Category__c")) {
    for (const r of Object.values(rt.meta.customMetadata.Category_Route__mdt ?? {})) {
      if (r.Category__c !== v.value) continue;
      routes.push({ category: r.Category__c, categoryLabel: v.label, queue: r.Queue__c, queueLabel: queueNames.get(r.Queue__c) ?? null, skill: r.Skill__c, threshold: r.Auto_Assign_Threshold__c });
    }
  }
  const monthAgo = new Date(rt.now().getTime() - 30 * 86_400_000).toISOString();
  const corrections = rt.org.where("Case", (c) => c.Classified_By__c === "Agent" && !!c.Suggested_Category__c && c.LastModifiedDate >= monthAgo && c.Category__c !== c.Suggested_Category__c).length;
  const since = models.find((m) => m.active)?.trainedAt ?? null;
  const newTrainingCases = since ? rt.org.where("Case", (c) => c.IsClosed && !!c.Category__c && c.ClosedDate > since).length : 0;
  const ai = rt.org.all("Inquiry_Ai_Settings__c")[0];
  return { models, rules, routes, corrections, newTrainingCases, canRetrain: hasCustomPermission("Madoguchi_Manage_Classifier"), aiEnabled: !!ai?.Enabled__c, aiModel: ai?.Model__c ?? null };
}

export function hasCustomPermission(name: string): boolean {
  const assigned = rt.org.where("PermissionSetAssignment", (a) => a.AssigneeId === rt.userId).map((a) => a.PermissionSet);
  return assigned.some((ps) => (rt.meta.permissionSetCustomPermissions?.[ps] ?? []).includes(name));
}

export function retrain() {
  if (!hasCustomPermission("Madoguchi_Manage_Classifier")) throw new ApexError("分類モデルを管理する権限がありません。");
  // Database.executeBatch: the stand-in runs the batch at once and records the job.
  const result = trainingBatch();
  const [job] = dml.insert("AsyncApexJob", { ApexClassName: "ClassifierTrainingBatch", JobType: "BatchApex", Status: "Completed", CompletedDate: rt.nowIso(), Result: JSON.stringify(result) });
  return job.Id;
}
