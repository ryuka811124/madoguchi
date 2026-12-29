/**
 * The save path: CaseTrigger classifies and prepares an inquiry, the Case_Intake_Routing flow
 * calls RouteCaseAction, escalations follow the owner's manager and then the desk queue,
 * and closing a case sends a survey whose answer is copied back to the case.
 */
@IsTest
private class ServiceFlowTest {
    private static Group queue(String developerName) {
        return [SELECT Id FROM Group WHERE Type = 'Queue' AND DeveloperName = :developerName LIMIT 1];
    }

    private static Case inquiry(String subject, String description, String inquiryType) {
        Case c = new Case(Subject = subject, Description = description, Origin = 'Web', SuppliedName = '山田 花子',
            SuppliedEmail = 'hanako@mail.example', Inquiry_Type__c = inquiryType);
        insert c;
        return [SELECT Id, CaseNumber, Status, Priority, OwnerId, Category__c, Suggested_Category__c, Classified_By__c,
                Classification_Confidence__c, Sentiment_Score__c, SLA_Status__c, Escalation_Level__c FROM Case WHERE Id = :c.Id];
    }

    @IsTest
    static void classifiesOnInsert() {
        Case c = inquiry('同じ注文で二重に請求されています', 'クレジットカードの請求が2回計上されています。返金をお願いします。', 'Inquiry');
        Assert.areEqual('Billing', c.Suggested_Category__c);
        Assert.areEqual('Rules', c.Classified_By__c, 'no model is trained in a test org, so the keyword rules decide');
        Assert.areEqual('On_Track', c.SLA_Status__c);
        Assert.areEqual(0, c.Escalation_Level__c);
    }

    @IsTest
    static void routesToTheQueueWhenNoAgentIsAvailable() {
        Case c = inquiry('同じ注文で二重に請求されています', '請求が二重です。返金してください。', 'Inquiry');
        List<RouteCaseAction.Request> reqs = new List<RouteCaseAction.Request>();
        RouteCaseAction.Request r = new RouteCaseAction.Request();
        r.caseId = c.Id;
        reqs.add(r);
        Test.startTest();
        List<RouteCaseAction.Response> out = RouteCaseAction.route(reqs);
        Test.stopTest();
        Assert.areEqual('Queue', out[0].outcome);
        Assert.areEqual(queue('Billing_Desk').Id, [SELECT OwnerId FROM Case WHERE Id = :c.Id].OwnerId);
    }

    @IsTest
    static void raisesAnAngryComplaint() {
        Case c = inquiry('対応がひどい', '何度も連絡しているのに返事がない。最悪です。二度と買いません。', 'Complaint');
        Assert.areEqual('High', c.Priority);
        Assert.isTrue(c.Sentiment_Score__c <= -0.5);
    }

    @IsTest
    static void escalatesToTheManagerThenTheDesk() {
        Case c = inquiry('注文した冷蔵庫がまだ届きません', '予定日を過ぎても届きません。', 'Complaint');
        Test.startTest();
        CaseConsoleController.escalate(c.Id, '一次対応');
        CaseConsoleController.escalate(c.Id, 'お客様相談室へ');
        Test.stopTest();
        Case after = [SELECT Status, Priority, Escalation_Level__c, OwnerId, Escalation_Reason__c FROM Case WHERE Id = :c.Id];
        Assert.areEqual(2, after.Escalation_Level__c);
        Assert.areEqual('Escalated', after.Status);
        Assert.areEqual('High', after.Priority);
        Assert.areEqual(queue('Escalation_Desk').Id, after.OwnerId);
        Assert.areEqual('お客様相談室へ', after.Escalation_Reason__c);
    }

    @IsTest
    static void sendsASurveyOnCloseAndCopiesTheScore() {
        Case c = inquiry('炊飯器の予約のやり方', 'タイマー予約の設定方法を教えてください。', 'Inquiry');
        Test.startTest();
        update new Case(Id = c.Id, Status = 'Closed');
        Test.stopTest();
        Survey_Response__c s = [SELECT Token__c, Status__c FROM Survey_Response__c WHERE Case__c = :c.Id];
        Assert.areEqual('Sent', s.Status__c);

        SurveyController.Survey answered = SurveyController.submit(s.Token__c, 5, 'すぐに解決しました');
        Assert.isTrue(answered.answered);
        Assert.areEqual(5, [SELECT CSAT_Score__c FROM Case WHERE Id = :c.Id].CSAT_Score__c);
        try {
            SurveyController.submit(s.Token__c, 4, null);
            Assert.fail('a second answer must be refused');
        } catch (AuraHandledException e) {
            Assert.isTrue(e.getMessage().length() > 0);
        }
    }

    @IsTest
    static void slaStates() {
        Datetime start = Datetime.newInstanceGmt(2026, 12, 30, 1, 0, 0);
        Datetime target = start.addMinutes(30);
        Assert.areEqual('On_Track', SlaMonitorJob.state(start, target, start.addMinutes(10)));
        Assert.areEqual('Warning', SlaMonitorJob.state(start, target, start.addMinutes(21)));
        Assert.areEqual('Violated', SlaMonitorJob.state(start, target, start.addMinutes(31)));
        Assert.areEqual('Violated', SlaMonitorJob.worse('Violated', 'Warning'));
        Assert.areEqual('Warning', SlaMonitorJob.worse(null, 'Warning'));
    }
}
