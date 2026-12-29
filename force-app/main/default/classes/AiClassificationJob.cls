/**
 * Runs the optional AI step after the case is saved (callouts are not allowed inside a
 * trigger). Enqueued by the Case_Intake_Routing flow's Apex action for low-confidence
 * cases when Inquiry_Ai_Settings__c is enabled. If Claude is confident enough for the
 * route's threshold, the category is confirmed and the case is routed again.
 */
public with sharing class AiClassificationJob implements Queueable, Database.AllowsCallouts {
    private final Id caseId;

    public AiClassificationJob(Id caseId) {
        this.caseId = caseId;
    }

    public void execute(QueueableContext context) {
        Case c = [SELECT Id, Subject, Description, Category__c, Classification_Detail__c FROM Case WHERE Id = :caseId];
        if (c.Category__c != null) {
            return; // a person or the model already confirmed it
        }
        InquiryAiClassifier.AiResult r;
        try {
            r = InquiryAiClassifier.classify(c.Subject, c.Description);
        } catch (Exception e) {
            insert new CaseComment(ParentId = c.Id, IsPublished = false, CommentBody = 'AI 分類を使えませんでした: ' + e.getMessage().left(500));
            return;
        }
        Category_Route__mdt route = AgentRecommender.routeFor(r.category);
        Case upd = new Case(Id = c.Id, Suggested_Category__c = r.category, Classification_Confidence__c = r.confidence, Classified_By__c = 'AI');
        if (route != null && r.confidence != null && r.confidence >= route.Auto_Assign_Threshold__c) {
            upd.Category__c = r.category;
        }
        update upd;
        insert new CaseComment(ParentId = c.Id, IsPublished = false, CommentBody = 'AI 分類（' + r.model + '）: ' + r.category + ' ' + r.confidence + '% — ' + r.reason);
        if (upd.Category__c != null) {
            RouteCaseAction.routeOne(c.Id);
        }
    }

    /** Flow action: enqueue the AI step for the cases that want it. */
    @InvocableMethod(label='AI で分類を補う' description='確信度が低く AI 分類が有効なケースを、Claude で分類し直します' category='窓口')
    public static void enqueue(List<Id> caseIds) {
        for (Case c : [SELECT Id, Classification_Confidence__c, Category__c FROM Case WHERE Id IN :caseIds]) {
            if (c.Category__c == null && InquiryAiClassifier.wanted(c.Classification_Confidence__c)) {
                System.enqueueJob(new AiClassificationJob(c.Id));
            }
        }
    }
}
