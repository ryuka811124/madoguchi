/**
 * Runs before a new case is saved (from CaseTrigger): classifies it, scores the tone,
 * sets the priority and attaches the default entitlement so the SLA milestones start.
 * When the classifier is confident enough for the route's threshold, the category is
 * confirmed at once; otherwise the case waits for a person in the triage queue.
 */
public with sharing class CaseIntakeService {
    public static final String ENTITLEMENT_NAME = '標準サポート';
    public static final Decimal NEGATIVE_COMPLAINT = -0.5;

    public static void prepare(List<Case> cases) {
        InquiryClassifier classifier = InquiryClassifier.forOrg();
        Id entitlementId = defaultEntitlementId();
        for (Case c : cases) {
            if (c.Inquiry_Type__c == null) {
                c.Inquiry_Type__c = 'Inquiry';
            }
            apply(c, classifier.classify(c.Subject, c.Description));
            if (c.EntitlementId == null) {
                c.EntitlementId = entitlementId;
            }
            c.SLA_Status__c = 'On_Track';
            if (c.Escalation_Level__c == null) {
                c.Escalation_Level__c = 0;
            }
        }
    }

    public static void apply(Case c, InquiryClassifier.Result r) {
        c.Suggested_Category__c = r.category;
        c.Classification_Confidence__c = r.confidence;
        c.Classified_By__c = r.method == 'None' ? null : r.method;
        c.Sentiment_Score__c = r.sentiment;
        c.Classification_Detail__c = System.JSON.serialize(r);
        Category_Route__mdt route = AgentRecommender.routeFor(r.category);
        if (route != null && r.confidence >= route.Auto_Assign_Threshold__c && c.Category__c == null) {
            c.Category__c = r.category;
        }
        c.Priority = priority(c, r);
    }

    /** High for urgent wording or an angry complaint, Low for requests, otherwise as given (Medium). */
    public static String priority(Case c, InquiryClassifier.Result r) {
        if (c.Priority == 'High') {
            return 'High';
        }
        if (r.urgent || (c.Inquiry_Type__c == 'Complaint' && r.sentiment <= NEGATIVE_COMPLAINT)) {
            return 'High';
        }
        if (c.Inquiry_Type__c == 'Request' && c.Priority == null) {
            return 'Low';
        }
        return c.Priority == null ? 'Medium' : c.Priority;
    }

    public static Id defaultEntitlementId() {
        List<Entitlement> rows = [SELECT Id FROM Entitlement WHERE Name = :ENTITLEMENT_NAME AND Status = 'Active' LIMIT 1];
        return rows.isEmpty() ? null : rows[0].Id;
    }
}
