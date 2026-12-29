/** Publishes Case_Update__e so open consoles (lightning/empApi) refresh at once. */
public with sharing class CaseEvents {
    public static Case_Update__e event(Id caseId, String change, String summary) {
        return new Case_Update__e(Case_Id__c = caseId, Change__c = change, Summary__c = summary == null ? null : summary.left(255));
    }

    public static void publish(List<Case_Update__e> events) {
        if (!events.isEmpty()) {
            EventBus.publish(events);
        }
    }
}
