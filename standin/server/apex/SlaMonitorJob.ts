/** Mirror of SlaMonitorJob.cls. The stand-in runs it every 10 seconds instead of every 15 minutes. */
import { rt } from "../runtime.ts";
import type { Rec } from "../org.ts";
import * as dml from "../dml.ts";

export const WARNING_FLOOR_MS = 10 * 60 * 1000;

const openMilestones = (scope: Set<string> | null) =>
  rt.org.where("CaseMilestone", (m) => {
    if (m.IsCompleted || (scope && !scope.has(m.CaseId))) return false;
    const c = rt.org.get(m.CaseId);
    return !!c && !c.IsClosed;
  });

export function run(now: Date): number {
  return evaluate(openMilestones(null), null, now);
}

export function refresh(caseIds: Set<string>, now: Date): number {
  return evaluate(openMilestones(caseIds), caseIds, now);
}

function evaluate(milestones: Rec[], scope: Set<string> | null, now: Date): number {
  const worst = new Map<string, string>();
  const current = new Map<string, string>();
  for (const m of milestones) {
    current.set(m.CaseId, rt.org.get(m.CaseId)!.SLA_Status__c);
    worst.set(m.CaseId, worse(worst.get(m.CaseId) ?? null, state(new Date(m.StartDate), new Date(m.TargetDate), now)));
  }
  if (scope) {
    for (const id of scope) {
      const c = rt.org.get(id);
      if (!c || c.IsClosed) continue;
      current.set(id, c.SLA_Status__c);
      if (!worst.has(id)) worst.set(id, "On_Track");
    }
  }
  const changed: { Id: string; SLA_Status__c: string }[] = [];
  for (const [id, w] of worst) {
    const was = current.get(id);
    const next = was === "Violated" ? "Violated" : w;
    if (next !== was) changed.push({ Id: id, SLA_Status__c: next });
  }
  if (changed.length) dml.update("Case", changed);
  return changed.length;
}

export function state(start: Date, target: Date, now: Date): string {
  const remaining = target.getTime() - now.getTime();
  if (remaining <= 0) return "Violated";
  const total = target.getTime() - start.getTime();
  const warnAt = Math.max(WARNING_FLOOR_MS, Math.trunc(total / 4));
  return remaining <= warnAt ? "Warning" : "On_Track";
}

export function worse(a: string | null, b: string): string {
  const order = ["On_Track", "Warning", "Violated"];
  if (a === null) return b;
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}
