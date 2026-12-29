/** Completes entitlement milestones (first response, resolution) and keeps the SLA status in step. */
public with sharing class MilestoneService {
    public static final String FIRST_RESPONSE = 'First_Response';
    public static final String RESOLUTION = 'Resolution';

    public static void complete(Set<Id> caseIds, String milestoneName, Datetime at) {
        List<CaseMilestone> open = [
            SELECT Id, CaseId FROM CaseMilestone
            WHERE CaseId IN :caseIds AND MilestoneType.Name = :milestoneName AND IsCompleted = FALSE
        ];
        for (CaseMilestone m : open) {
            m.CompletionDate = at;
        }
        update open;
        if (milestoneName == FIRST_RESPONSE) {
            List<Case> cases = [SELECT Id, First_Response_At__c FROM Case WHERE Id IN :caseIds AND First_Response_At__c = NULL];
            for (Case c : cases) {
                c.First_Response_At__c = at;
            }
            update cases;
        }
        SlaMonitorJob.refresh(caseIds, at);
    }
}
