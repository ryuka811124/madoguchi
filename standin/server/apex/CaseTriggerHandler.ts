/** Mirror of CaseTriggerHandler.cls (CaseTrigger). */
import type { Rec } from "../org.ts";
import * as CaseIntakeService from "./CaseIntakeService.ts";
import * as CaseEvents from "./CaseEvents.ts";
import * as MilestoneService from "./MilestoneService.ts";
import { rt } from "../runtime.ts";

export function beforeInsert(cases: Rec[]) {
  CaseIntakeService.prepare(cases);
}

export function beforeUpdate(cases: Rec[], old: Map<string, Rec>) {
  for (const c of cases) {
    const before = old.get(c.Id)!;
    if (c.Category__c !== before.Category__c && c.Category__c && c.Classified_By__c === before.Classified_By__c && c.Category__c !== c.Suggested_Category__c) {
      c.Classified_By__c = "Agent";
    }
    if (c.Status === "Closed" && before.Status !== "Closed") c.SLA_Status__c = before.SLA_Status__c === "Violated" ? "Violated" : "Met";
  }
}

export function afterInsert(cases: Rec[]) {
  CaseEvents.publish(cases.map((c) => CaseEvents.event(c.Id, "created", c.Subject)));
}

export function afterUpdate(cases: Rec[], old: Map<string, Rec>) {
  const closed = new Set<string>();
  const events = [];
  for (const c of cases) {
    const b = old.get(c.Id)!;
    if (c.Status === "Closed" && b.Status !== "Closed") closed.add(c.Id);
    if (c.Status !== b.Status || c.OwnerId !== b.OwnerId || c.SLA_Status__c !== b.SLA_Status__c || c.Escalation_Level__c !== b.Escalation_Level__c || c.Category__c !== b.Category__c || c.CSAT_Score__c !== b.CSAT_Score__c) {
      events.push(CaseEvents.event(c.Id, "updated", c.Subject));
    }
  }
  if (closed.size) MilestoneService.complete(closed, MilestoneService.RESOLUTION, rt.now());
  CaseEvents.publish(events);
}
