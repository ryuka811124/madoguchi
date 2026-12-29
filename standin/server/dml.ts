/**
 * DML for the stand-in org, in the order Salesforce runs a save:
 * defaults → before triggers → formulas → save → field history → entitlement milestones
 * → after triggers → record-triggered (after-save) flows. Everything happens inside one
 * transaction; platform events go out after it commits.
 */
import { rt, ApexError } from "./runtime.ts";
import type { Rec } from "./org.ts";
import * as CaseTriggerHandler from "./apex/CaseTriggerHandler.ts";
import { runRecordFlows } from "./flow.ts";
import { createMilestones } from "./entitlements.ts";

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

/** Fields whose changes are written to CaseHistory (trackHistory in the field metadata). */
export function trackedCaseFields(): string[] {
  return Object.values(rt.meta.fields.Case).filter((f) => f.trackHistory).map((f) => f.name);
}

const closedStatuses = () => new Set(rt.meta.standardValueSets.CaseStatus.filter((v) => v.closed).map((v) => v.value));

function minutesBetween(a: string, b: string) {
  return (new Date(b).getTime() - new Date(a).getTime()) / 60000;
}

/** The three Case formula fields (see their .field-meta.xml). */
export function caseFormulas(c: Rec) {
  c.First_Response_Minutes__c = c.First_Response_At__c ? Math.round(minutesBetween(c.CreatedDate, c.First_Response_At__c)) : null;
  c.Resolution_Hours__c = c.ClosedDate ? Math.round((minutesBetween(c.CreatedDate, c.ClosedDate) / 60) * 10) / 10 : null;
  c.SLA_Compliance__c = c.SLA_Status__c === "Violated" ? 0 : 100;
}

function defaults(sobject: string, r: Rec) {
  const now = rt.nowIso();
  r.CreatedDate ??= now;
  r.CreatedById ??= rt.userId;
  r.LastModifiedDate = r.CreatedDate;
  r.LastModifiedById = rt.userId;
  if (sobject === "Case") {
    r.CaseNumber ??= String(rt.org.next("CaseNumber") + 1000).padStart(8, "0");
    r.Status ??= "New";
    r.OwnerId ??= rt.userId;
    r.IsEscalated ??= false;
    r.IsClosed = closedStatuses().has(r.Status);
    if (r.IsClosed) r.ClosedDate ??= now;
  }
  if (sobject === "Survey_Response__c") r.Name ??= `SV-${String(rt.org.next("Survey") ).padStart(4, "0")}`;
  if (sobject === "Task") r.Status ??= "Completed";
  if (sobject === "CaseMilestone") r.IsCompleted = !!r.CompletionDate;
}

export function insert(sobject: string, input: Partial<Rec> | Partial<Rec>[]): Rec[] {
  const list = Array.isArray(input) ? input : [input];
  return rt.org.transaction(() => {
    const recs = list.map((r) => {
      const rec = { ...clone(r), Id: rt.org.newId(sobject) } as Rec;
      defaults(sobject, rec);
      return rec;
    });
    if (sobject === "Case") CaseTriggerHandler.beforeInsert(recs);
    for (const r of recs) {
      if (sobject === "Case") caseFormulas(r);
      rt.org.put(sobject, r);
    }
    if (sobject === "Case") {
      for (const r of recs) createMilestones(r);
      CaseTriggerHandler.afterInsert(recs);
    }
    runRecordFlows(sobject, "Create", recs.map((r) => rt.org.get(r.Id)!), null);
    return recs.map((r) => rt.org.get(r.Id)!);
  });
}

export function update(sobject: string, input: Partial<Rec> | Partial<Rec>[]): Rec[] {
  const list = Array.isArray(input) ? input : [input];
  return rt.org.transaction(() => {
    const olds = new Map<string, Rec>();
    const recs: Rec[] = [];
    for (const change of list) {
      if (!change.Id) throw new ApexError("MISSING_ID: update に Id がありません", false);
      const old = rt.org.get(change.Id);
      if (!old) throw new ApexError(`ENTITY_IS_DELETED: ${change.Id}`, false);
      olds.set(old.Id, clone(old));
      const next = { ...clone(old), ...clone(change) } as Rec;
      next.LastModifiedDate = rt.nowIso();
      next.LastModifiedById = rt.userId;
      if (sobject === "Case") {
        next.IsClosed = closedStatuses().has(next.Status);
        if (next.IsClosed && !old.IsClosed) next.ClosedDate = next.ClosedDate && change.ClosedDate ? next.ClosedDate : rt.nowIso();
        if (!next.IsClosed) next.ClosedDate = null;
      }
      if (sobject === "CaseMilestone") next.IsCompleted = !!next.CompletionDate;
      recs.push(next);
    }
    if (sobject === "Case") CaseTriggerHandler.beforeUpdate(recs, olds);
    for (const r of recs) {
      if (sobject === "Case") {
        caseFormulas(r);
        history(r, olds.get(r.Id)!);
      }
      rt.org.put(sobject, r);
    }
    if (sobject === "Case") CaseTriggerHandler.afterUpdate(recs, olds);
    runRecordFlows(sobject, "Update", recs.map((r) => rt.org.get(r.Id)!), olds);
    return recs.map((r) => rt.org.get(r.Id)!);
  });
}

export function remove(sobject: string, ids: string[]) {
  rt.org.transaction(() => {
    for (const id of ids) rt.org.remove(sobject, id);
  });
}

function ownerName(id: string | null | undefined) {
  const o = rt.org.get(id);
  return o ? o.Name : null;
}

function history(next: Rec, old: Rec) {
  for (const f of trackedCaseFields()) {
    if ((old[f] ?? null) === (next[f] ?? null)) continue;
    const isOwner = f === "OwnerId";
    const rec: Rec = {
      Id: rt.org.newId("CaseHistory"),
      CaseId: next.Id,
      Field: isOwner ? "Owner" : f,
      OldValue: isOwner ? ownerName(old[f]) : (old[f] ?? null),
      NewValue: isOwner ? ownerName(next[f]) : (next[f] ?? null),
      CreatedDate: rt.nowIso(),
      CreatedById: rt.userId,
    };
    rt.org.put("CaseHistory", rec);
  }
}
