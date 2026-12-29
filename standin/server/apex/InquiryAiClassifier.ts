/**
 * Mirror of InquiryAiClassifier.cls + AiClassificationJob.cls, using the official
 * Anthropic SDK. Off unless the AI setting is enabled and a credential is available
 * (ANTHROPIC_API_KEY, or an `ant auth login` profile). The reply is constrained to the
 * org's category values by a JSON schema; only an end_turn reply is used.
 */
import Anthropic from "@anthropic-ai/sdk";
import { rt } from "../runtime.ts";
import * as dml from "../dml.ts";
import { routeFor } from "./AgentRecommender.ts";
import { routeOne } from "./actions.ts";

export const DEFAULT_MODEL = "claude-opus-5-6";

export interface AiResult {
  category: string;
  confidence: number;
  reason: string;
  model: string;
}

export function settings() {
  const s = rt.org.all("Inquiry_Ai_Settings__c")[0];
  return { enabled: s?.Enabled__c === true, model: (s?.Model__c as string) || DEFAULT_MODEL, below: (s?.Use_Below_Confidence__c as number) ?? 70 };
}

export function wanted(confidence: number | null): boolean {
  const s = settings();
  return s.enabled && (confidence === null || confidence < s.below);
}

export function prompt(subject: string, description: string): string {
  const lines = rt.meta.picklist("Case", "Category__c").map((v) => `- ${v.value}: ${v.label}`);
  return (
    "あなたは家電メーカーのサポートセンターで、お問い合わせを担当部署に振り分ける係です。\n" +
    "次のお問い合わせを、下の分類のどれか 1 つに分けてください。理由は日本語で短く書いてください。\n\n" +
    `分類:\n${lines.join("\n")}\n\n<inquiry>\n件名: ${subject}\n内容: ${description}\n</inquiry>`
  );
}

export function schema() {
  return {
    type: "object",
    properties: {
      category: { type: "string", enum: rt.meta.categories() },
      confidence: { type: "integer", description: "0〜100" },
      reason: { type: "string", description: "日本語で 60 文字以内" },
    },
    required: ["category", "confidence", "reason"],
    additionalProperties: false,
  };
}

let client: Anthropic | null = null;
export const setClient = (c: Anthropic | null) => (client = c);

export async function classify(subject: string, description: string): Promise<AiResult> {
  client ??= new Anthropic();
  const response = await client.beta.messages.create({
    model: settings().model,
    max_tokens: 1024,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: schema() } },
    messages: [{ role: "user", content: prompt(subject, description) }],
  } as any);
  if (response.stop_reason !== "end_turn") throw new Error(`使える回答がありません（stop_reason: ${response.stop_reason}）`);
  const text = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  const out = JSON.parse(text);
  if (!rt.meta.categories().includes(out.category)) throw new Error(`想定外の分類: ${out.category}`);
  return { category: out.category, confidence: Number(out.confidence), reason: String(out.reason), model: response.model };
}

/** AiClassificationJob.execute, run after the transaction (callouts are not allowed in triggers). */
export async function runJob(caseId: string) {
  const c = rt.org.get(caseId);
  if (!c || c.Category__c) return;
  let r: AiResult;
  try {
    r = await classify(c.Subject, c.Description);
  } catch (e: any) {
    rt.as(rt.automatedUserId, () => dml.insert("CaseComment", { ParentId: caseId, IsPublished: false, CommentBody: `AI 分類を使えませんでした: ${String(e?.message ?? e).slice(0, 500)}` }));
    return;
  }
  rt.as(rt.automatedUserId, () =>
    rt.org.transaction(() => {
      const route = routeFor(r.category);
      const upd: any = { Id: caseId, Suggested_Category__c: r.category, Classification_Confidence__c: r.confidence, Classified_By__c: "AI" };
      if (route && r.confidence >= route.Auto_Assign_Threshold__c) upd.Category__c = r.category;
      dml.update("Case", upd);
      dml.insert("CaseComment", { ParentId: caseId, IsPublished: false, CommentBody: `AI 分類（${r.model}）: ${r.category} ${r.confidence}% — ${r.reason}` });
      if (upd.Category__c) routeOne(caseId);
    }),
  );
}

/** The flow action: enqueue (System.enqueueJob) for cases that want the AI step. */
export const queue: string[] = [];
export function enqueue(caseIds: string[]) {
  for (const id of caseIds) {
    const c = rt.org.get(id);
    if (c && !c.Category__c && wanted(c.Classification_Confidence__c ?? null)) queue.push(id);
  }
}
