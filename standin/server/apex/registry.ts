/**
 * What the stand-in exposes, keyed the way Salesforce does:
 * - invocables: @InvocableMethod actions by Apex class name (used by the flow interpreter)
 * - aura: @AuraEnabled methods as "Class.method" (what `@salesforce/apex/Class.method` calls)
 */
import { routeOne, escalateOne, sendSurveys } from "./actions.ts";
import * as C from "./controllers.ts";
import { enqueue } from "./InquiryAiClassifier.ts";

const arr = (v: any) => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);

export const invocables: Record<string, (requests: Record<string, any>[]) => any[]> = {
  RouteCaseAction: (reqs) => reqs.map((r) => routeOne(r.caseId)),
  EscalateCaseAction: (reqs) => reqs.map((r) => escalateOne(r.caseId, r.reason ?? null)),
  CreateSurveyAction: (reqs) => sendSurveys(reqs.flatMap((r) => arr(r.caseIds))),
  AiClassificationJob: (reqs) => {
    enqueue(reqs.flatMap((r) => arr(r.caseIds)));
    return reqs.map(() => null);
  },
};

export interface AuraMethod {
  fn: (params: any) => any;
  /** true for the support site's guest user (InquiryIntakeController, SurveyController). */
  guest?: boolean;
}

export const aura: Record<string, AuraMethod> = {
  "CaseConsoleController.getClassification": { fn: C.getClassification },
  "CaseConsoleController.applyCategory": { fn: C.applyCategory },
  "CaseConsoleController.getServiceLevel": { fn: C.getServiceLevel },
  "CaseConsoleController.escalate": { fn: C.escalate },
  "CaseConsoleController.getTimeline": { fn: C.getTimeline },
  "CaseConsoleController.sendReply": { fn: C.sendReply },
  "CaseConsoleController.logCall": { fn: C.logCall },
  "CaseConsoleController.addNote": { fn: C.addNote },
  "CaseConsoleController.getSuggestedArticles": { fn: C.getSuggestedArticles },
  "CaseConsoleController.attachArticle": { fn: C.attachArticle },
  "InquiryIntakeController.suggestArticles": { fn: C.suggestArticles, guest: true },
  "InquiryIntakeController.submitInquiry": { fn: C.submitInquiry, guest: true },
  "InquiryIntakeController.getStatus": { fn: C.getStatus, guest: true },
  "SurveyController.getSurvey": { fn: C.getSurvey, guest: true },
  "SurveyController.submit": { fn: C.submitSurvey, guest: true },
  "ClassifierAdminController.getModels": { fn: C.getModels },
  "ClassifierAdminController.getSetup": { fn: C.getSetup },
  "ClassifierAdminController.retrain": { fn: C.retrain },
};
