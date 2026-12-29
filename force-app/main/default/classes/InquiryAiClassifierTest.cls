@IsTest
private class InquiryAiClassifierTest {
    private class ClaudeMock implements HttpCalloutMock {
        private final String stopReason;
        private final String answer;
        public HttpRequest seen;

        ClaudeMock(String stopReason, String json) {
            this.stopReason = stopReason;
            this.answer = json;
        }

        public HttpResponse respond(HttpRequest req) {
            seen = req;
            HttpResponse res = new HttpResponse();
            res.setStatusCode(200);
            res.setHeader('Content-Type', 'application/json');
            res.setBody(JSON.serialize(new Map<String, Object>{
                'model' => 'claude-opus-5-6',
                'stop_reason' => stopReason,
                'content' => new List<Object>{ new Map<String, Object>{ 'type' => 'text', 'text' => answer } }
            }));
            return res;
        }
    }

    @IsTest
    static void isOffUntilEnabled() {
        Assert.isFalse(InquiryAiClassifier.wanted(40));
        insert new Inquiry_Ai_Settings__c(SetupOwnerId = UserInfo.getOrganizationId(), Enabled__c = true, Use_Below_Confidence__c = 70);
        Assert.isTrue(InquiryAiClassifier.wanted(40));
        Assert.isFalse(InquiryAiClassifier.wanted(90));
    }

    @IsTest
    static void sendsAStructuredRequestAndReadsTheAnswer() {
        ClaudeMock mock = new ClaudeMock('end_turn', '{"category":"Membership","confidence":88,"reason":"ポイント付与の確認のため"}');
        Test.setMock(HttpCalloutMock.class, mock);
        Test.startTest();
        InquiryAiClassifier.AiResult r = InquiryAiClassifier.classify('ポイントについて', '注文のポイントが付いていません。');
        Test.stopTest();
        Assert.areEqual('Membership', r.category);
        Assert.areEqual(88, r.confidence);
        Assert.areEqual('2026-10-21', mock.seen.getHeader('anthropic-version'));
        Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(mock.seen.getBody());
        Assert.areEqual('default', body.get('fallbacks'));
        Assert.isTrue(mock.seen.getEndpoint().startsWith('callout:Anthropic'));
    }

    @IsTest
    static void refusesAnUnfinishedOrUnknownAnswer() {
        Test.setMock(HttpCalloutMock.class, new ClaudeMock('refusal', ''));
        try {
            InquiryAiClassifier.classify('件名', '本文');
            Assert.fail('a refusal must not be used');
        } catch (InquiryAiClassifier.AiException e) {
            Assert.isTrue(e.getMessage().contains('refusal'));
        }
        try {
            InquiryAiClassifier.parse('{"category":"Unknown","confidence":90,"reason":"x"}', new Set<String>{ 'Billing' });
            Assert.fail('a category outside the picklist must not be used');
        } catch (InquiryAiClassifier.AiException e) {
            Assert.isTrue(e.getMessage().length() > 0);
        }
    }
}
