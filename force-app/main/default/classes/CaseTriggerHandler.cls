/**
 * Case trigger logic. Routing, escalation and the satisfaction survey are record-triggered
 * flows (Case_Intake_Routing, Case_Sla_Escalation, Case_Closed_Survey); this handler only
 * does what has to happen inside the save itself.
 */
public with sharing class CaseTriggerHandler {
    public static void beforeInsert(List<Case> cases) {
        CaseIntakeService.prepare(cases);
    }

    public static void beforeUpdate(List<Case> cases, Map<Id, Case> old) {
        for (Case c : cases) {
            Case before = old.get(c.Id);
            // A person confirmed or changed the category: it becomes training data for the model.
            if (c.Category__c != before.Category__c && c.Category__c != null && c.Classified_By__c == before.Classified_By__c
                && c.Category__c != c.Suggested_Category__c) {
                c.Classified_By__c = 'Agent';
            }
            if (c.Status == 'Closed' && before.Status != 'Closed') {
                c.SLA_Status__c = before.SLA_Status__c == 'Violated' ? 'Violated' : 'Met';
            }
        }
    }

    public static void afterInsert(List<Case> cases) {
        List<Case_Update__e> events = new List<Case_Update__e>();
        for (Case c : cases) {
            events.add(CaseEvents.event(c.Id, 'created', c.Subject));
        }
        CaseEvents.publish(events);
    }

    public static void afterUpdate(List<Case> cases, Map<Id, Case> old) {
        Set<Id> closed = new Set<Id>();
        List<Case_Update__e> events = new List<Case_Update__e>();
        for (Case c : cases) {
            Case before = old.get(c.Id);
            if (c.Status == 'Closed' && before.Status != 'Closed') {
                closed.add(c.Id);
            }
            if (c.Status != before.Status || c.OwnerId != before.OwnerId || c.SLA_Status__c != before.SLA_Status__c
                || c.Escalation_Level__c != before.Escalation_Level__c || c.Category__c != before.Category__c
                || c.CSAT_Score__c != before.CSAT_Score__c) {
                events.add(CaseEvents.event(c.Id, 'updated', c.Subject));
            }
        }
        if (!closed.isEmpty()) {
            MilestoneService.complete(closed, MilestoneService.RESOLUTION, System.now());
        }
        CaseEvents.publish(events);
    }
}
