/** Mirror of MilestoneService.cls. */
import { rt } from "../runtime.ts";
import * as dml from "../dml.ts";
import * as SlaMonitorJob from "./SlaMonitorJob.ts";

export const FIRST_RESPONSE = "First_Response";
export const RESOLUTION = "Resolution";

export function complete(caseIds: Set<string>, milestoneName: string, at: Date) {
  const open = rt.org.where("CaseMilestone", (m) => caseIds.has(m.CaseId) && m.MilestoneName === milestoneName && !m.IsCompleted);
  if (open.length) dml.update("CaseMilestone", open.map((m) => ({ Id: m.Id, CompletionDate: at.toISOString() })));
  if (milestoneName === FIRST_RESPONSE) {
    const cases = rt.org.where("Case", (c) => caseIds.has(c.Id) && !c.First_Response_At__c);
    if (cases.length) dml.update("Case", cases.map((c) => ({ Id: c.Id, First_Response_At__c: at.toISOString() })));
  }
  SlaMonitorJob.refresh(caseIds, at);
}
