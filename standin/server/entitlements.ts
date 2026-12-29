/**
 * The entitlement engine, read from entitlementProcesses/madoguchi_sla: when a case with an
 * entitlement is created, every milestone whose criteria match gets a CaseMilestone with
 * StartDate = CreatedDate and TargetDate = StartDate + minutesToComplete.
 */
import { rt } from "./runtime.ts";
import type { Rec } from "./org.ts";

function matches(c: Rec, items: any[]): boolean {
  for (const it of items ?? []) {
    const field = String(it.field).replace(/^Case\./, "");
    const want = String(it.value);
    const have = c[field];
    const ok = it.operation === "equals" ? String(have) === want : it.operation === "notEqual" ? String(have) !== want : false;
    if (!ok) return false;
  }
  return true;
}

export function createMilestones(c: Rec) {
  const ep = rt.meta.entitlementProcess;
  if (!ep || !c.EntitlementId) return;
  const start = new Date(c.CreatedDate);
  for (const m of ep.milestones) {
    if (!matches(c, m.milestoneCriteriaFilterItems)) continue;
    const type = rt.org.one("MilestoneType", (t) => t.Name === m.milestoneName);
    const minutes = Number(m.minutesToComplete);
    rt.org.put("CaseMilestone", {
      Id: rt.org.newId("CaseMilestone"),
      CaseId: c.Id,
      MilestoneTypeId: type?.Id ?? null,
      MilestoneName: m.milestoneName,
      StartDate: start.toISOString(),
      TargetDate: new Date(start.getTime() + minutes * 60000).toISOString(),
      TargetResponseInMins: minutes,
      CompletionDate: null,
      IsCompleted: false,
    });
  }
}

/** CaseMilestone.IsViolated: past the target without completion, or completed late. */
export function isViolated(m: Rec, now = rt.now()): boolean {
  const target = new Date(m.TargetDate).getTime();
  return m.CompletionDate ? new Date(m.CompletionDate).getTime() > target : now.getTime() > target;
}
