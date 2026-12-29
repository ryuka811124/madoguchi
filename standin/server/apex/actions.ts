/**
 * Mirrors of the Flow actions and small helpers:
 * RouteCaseAction.cls, EscalateCaseAction.cls, CreateSurveyAction.cls, Notifier.cls.
 */
import { randomBytes } from "node:crypto";
import { rt } from "../runtime.ts";
import * as dml from "../dml.ts";
import { recommend } from "./AgentRecommender.ts";
import * as Notifier from "./Notifier.ts";

export const SUPPORT_ADDRESS = "support@madoguchi.example";

export function queuesByName(): Map<string, any> {
  return new Map(rt.org.where("Group", (g) => g.Type === "Queue").map((g) => [g.DeveloperName, g]));
}

// ---------------------------------------------------------------- RouteCaseAction
export interface RouteResponse {
  outcome: "Agent" | "Queue" | "Triage";
  ownerId: string;
  ownerName: string | null;
  reason: string;
}

export function routeOne(caseId: string): RouteResponse {
  const c = rt.org.get(caseId)!;
  const category = c.Category__c ?? c.Suggested_Category__c;
  const rec = recommend(category, c.Inquiry_Type__c, c.Sentiment_Score__c);
  const queues = queuesByName();
  const res: RouteResponse = { outcome: "Queue", ownerId: c.OwnerId, ownerName: null, reason: rec.reason };
  const upd: any = { Id: c.Id, Suggested_Queue__c: rec.queue, Suggested_Agent__c: rec.agentId };
  if (c.Category__c && rec.agentId) {
    res.outcome = "Agent";
    res.ownerId = rec.agentId;
    res.ownerName = rec.agentName;
  } else {
    const q = queues.get(c.Category__c ? rec.queue : "Triage");
    res.outcome = c.Category__c ? "Queue" : "Triage";
    res.ownerId = q ? q.Id : c.OwnerId;
    res.ownerName = q ? q.Name : null;
    if (!c.Category__c) res.reason = "確信度がしきい値に届かないため、担当者が分類を確認します";
  }
  upd.OwnerId = res.ownerId;
  dml.update("Case", upd);
  return res;
}

// ---------------------------------------------------------------- EscalateCaseAction
export interface EscalateResponse {
  recipientId: string;
  level: number;
  message: string;
}

export function escalateOne(caseId: string, reason: string | null): EscalateResponse {
  const c = rt.org.get(caseId)!;
  const level = (c.Escalation_Level__c ?? 0) + 1;
  const owner = rt.org.get(c.OwnerId);
  const managerId = c.OwnerId?.startsWith("005") ? (owner?.ManagerId ?? null) : null;
  const target = level === 1 && managerId ? managerId : queuesByName().get("Escalation_Desk").Id;
  dml.update("Case", {
    Id: c.Id,
    Escalation_Level__c: level,
    IsEscalated: true,
    Status: "Escalated",
    Priority: "High",
    Escalated_At__c: rt.nowIso(),
    Escalation_Reason__c: reason ? reason.slice(0, 255) : null,
    OwnerId: target,
  });
  return { recipientId: target, level, message: `ケース ${c.CaseNumber}「${c.Subject}」がエスカレーションされました（第${level}段階）: ${reason}` };
}

// ---------------------------------------------------------------- CreateSurveyAction
export function token(): string {
  return randomBytes(16).toString("hex").slice(0, 24);
}

export function sendSurveys(caseIds: string[]): { surveyUrl: string; surveyId: string }[] {
  const out: { surveyUrl: string; surveyId: string }[] = [];
  const surveys = dml.insert(
    "Survey_Response__c",
    caseIds.map((id) => ({ Case__c: id, Token__c: token(), Status__c: "Sent", Sent_At__c: rt.nowIso() })),
  );
  for (const s of surveys) {
    const c = rt.org.get(s.Case__c)!;
    const contact = rt.org.get(c.ContactId);
    const url = `${siteUrl()}/survey?t=${s.Token__c}`;
    const to = contact?.Email ?? c.SuppliedEmail;
    const name = contact?.Name ?? c.SuppliedName;
    const subject = `【サンプル家電】アンケートのお願い [${c.CaseNumber}]`;
    const body = `${name ? `${name} 様\n\n` : ""}お問い合わせ「${c.Subject}」は解決として完了しました。\n対応について、1 分ほどのアンケートにご協力ください。\n\n${url}\n\nサンプル家電 サポートセンター`;
    dml.insert("EmailMessage", { ParentId: c.Id, Incoming: false, Status: "3", FromAddress: SUPPORT_ADDRESS, ToAddress: to, Subject: subject, TextBody: body, MessageDate: rt.nowIso() });
    out.push({ surveyUrl: url, surveyId: s.Id });
  }
  return out;
}

/** System.Label.Madoguchi_Site_Url; the stand-in serves the site itself, so it uses its own address. */
export function siteUrl(): string {
  return process.env.MADOGUCHI_SITE_URL ?? `http://localhost:${process.env.PORT ?? 8008}/s`;
}

export { Notifier };
