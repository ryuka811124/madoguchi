/** Mirror of CaseEvents.cls: Case_Update__e, delivered to open consoles after commit. */
import { rt } from "../runtime.ts";

export function event(caseId: string, change: string, summary: string | null | undefined) {
  return { Case_Id__c: caseId, Change__c: change, Summary__c: summary ? summary.slice(0, 255) : null };
}

export function publish(events: ReturnType<typeof event>[]) {
  for (const e of events) rt.org.publish("/event/Case_Update__e", { ...e, CreatedDate: rt.nowIso() });
}
