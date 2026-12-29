/** Mirror of CaseIntakeService.cls. */
import { rt } from "../runtime.ts";
import type { Rec } from "../org.ts";
import { forOrg } from "./ClassifierModel.ts";
import { routeFor } from "./AgentRecommender.ts";
import type { Result } from "./InquiryClassifier.ts";

export const ENTITLEMENT_NAME = "標準サポート";
export const NEGATIVE_COMPLAINT = -0.5;

export function prepare(cases: Rec[]) {
  const classifier = forOrg();
  const entitlementId = defaultEntitlementId();
  for (const c of cases) {
    c.Inquiry_Type__c ??= "Inquiry";
    apply(c, classifier.classify(c.Subject, c.Description));
    c.EntitlementId ??= entitlementId;
    c.SLA_Status__c = "On_Track";
    c.Escalation_Level__c ??= 0;
  }
}

export function apply(c: Rec, r: Result) {
  c.Suggested_Category__c = r.category;
  c.Classification_Confidence__c = r.confidence;
  c.Classified_By__c = r.method === "None" ? null : r.method;
  c.Sentiment_Score__c = r.sentiment;
  c.Classification_Detail__c = JSON.stringify(r);
  const route = routeFor(r.category);
  if (route && r.confidence >= route.Auto_Assign_Threshold__c && !c.Category__c) c.Category__c = r.category;
  c.Priority = priority(c, r);
}

export function priority(c: Rec, r: Result): string {
  if (c.Priority === "High") return "High";
  if (r.urgent || (c.Inquiry_Type__c === "Complaint" && r.sentiment <= NEGATIVE_COMPLAINT)) return "High";
  if (c.Inquiry_Type__c === "Request" && !c.Priority) return "Low";
  return c.Priority ?? "Medium";
}

export function defaultEntitlementId(): string | null {
  return rt.org.one("Entitlement", (e) => e.Name === ENTITLEMENT_NAME && e.Status === "Active")?.Id ?? null;
}
