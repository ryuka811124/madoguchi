/**
 * Watches the open milestones of open cases and sets Case.SLA_Status__c:
 * 期限超過 (Violated) once a target passes, 期限間近 (Warning) when 25% of the time or
 * 10 minutes is left (whichever is longer), otherwise 順調. Violated never goes back.
 * Setting Violated starts the Case_Sla_Escalation flow.
 *
 * Schedule every 15 minutes (four hourly jobs):
 *   for (Integer m = 0; m < 60; m += 15) System.schedule('SLA 監視 ' + m, '0 ' + m + ' * * * ?', new SlaMonitorJob());
 */
public with sharing class SlaMonitorJob implements Schedulable {
    public static final Long WARNING_FLOOR_MS = 10 * 60 * 1000;

    public void execute(SchedulableContext sc) {
        run(System.now());
    }

    /** Re-evaluates every open case with milestones; returns the number of cases changed. */
    public static Integer run(Datetime now) {
        return evaluate([
            SELECT CaseId, StartDate, TargetDate, IsCompleted, Case.SLA_Status__c
            FROM CaseMilestone
            WHERE IsCompleted = FALSE AND Case.IsClosed = FALSE
        ], null, now);
    }

    /** Re-evaluates the given cases (after a milestone was completed). */
    public static Integer refresh(Set<Id> caseIds, Datetime now) {
        return evaluate([
            SELECT CaseId, StartDate, TargetDate, IsCompleted, Case.SLA_Status__c
            FROM CaseMilestone
            WHERE IsCompleted = FALSE AND Case.IsClosed = FALSE AND CaseId IN :caseIds
        ], caseIds, now);
    }

    private static Integer evaluate(List<CaseMilestone> milestones, Set<Id> scope, Datetime now) {
        Map<Id, String> worst = new Map<Id, String>();
        Map<Id, String> current = new Map<Id, String>();
        for (CaseMilestone m : milestones) {
            current.put(m.CaseId, m.Case.SLA_Status__c);
            worst.put(m.CaseId, worse(worst.get(m.CaseId), state(m.StartDate, m.TargetDate, now)));
        }
        if (scope != null) {
            // cases whose milestones are all complete are back on track (unless already violated)
            for (Case c : [SELECT Id, SLA_Status__c FROM Case WHERE Id IN :scope AND IsClosed = FALSE]) {
                current.put(c.Id, c.SLA_Status__c);
                if (!worst.containsKey(c.Id)) {
                    worst.put(c.Id, 'On_Track');
                }
            }
        }
        List<Case> changed = new List<Case>();
        for (Id caseId : worst.keySet()) {
            String was = current.get(caseId);
            String next = was == 'Violated' ? 'Violated' : worst.get(caseId);
            if (next != was) {
                changed.add(new Case(Id = caseId, SLA_Status__c = next));
            }
        }
        update changed;
        return changed.size();
    }

    public static String state(Datetime startAt, Datetime targetAt, Datetime now) {
        Long remaining = targetAt.getTime() - now.getTime();
        if (remaining <= 0) {
            return 'Violated';
        }
        Long total = targetAt.getTime() - startAt.getTime();
        Long warnAt = Math.max(WARNING_FLOOR_MS, total / 4);
        return remaining <= warnAt ? 'Warning' : 'On_Track';
    }

    public static String worse(String a, String b) {
        List<String> order = new List<String>{ 'On_Track', 'Warning', 'Violated' };
        if (a == null) {
            return b;
        }
        return order.indexOf(a) >= order.indexOf(b) ? a : b;
    }
}
