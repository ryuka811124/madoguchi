@IsTest
private class ClassifierAdminControllerTest {
    @IsTest
    static void describesRoutingAndRules() {
        ClassifierAdminController.Setup s = ClassifierAdminController.getSetup();
        Assert.areEqual(InquiryClassifier.categoryValues().size(), s.routes.size());
        Assert.isFalse(s.rules.isEmpty());
        Assert.isFalse(s.aiEnabled);
    }

    @IsTest
    static void retrainsFromClosedCases() {
        List<Case> cases = new List<Case>();
        for (Integer i = 0; i < 10; i++) {
            cases.add(new Case(Subject = '請求が二重です ' + i, Description = '返金してください', Origin = 'Web', Status = 'Closed', Category__c = 'Billing'));
            cases.add(new Case(Subject = 'パスワードを忘れました ' + i, Description = 'ログインできません', Origin = 'Web', Status = 'Closed', Category__c = 'Membership'));
        }
        insert cases;
        Test.startTest();
        Database.executeBatch(new ClassifierTrainingBatch(), 2000);
        Test.stopTest();
        List<ClassifierAdminController.ModelInfo> models = ClassifierAdminController.getModels();
        Assert.areEqual(1, models.size());
        Assert.isTrue(models[0].active);
        Assert.areEqual(20, models[0].trainedCases);
    }

    @IsTest
    static void refusesRetrainingWithoutThePermission() {
        User agent = new User(
            Alias = 'agent1', Email = 'agent1@madoguchi.example', EmailEncodingKey = 'UTF-8', LastName = '担当', LanguageLocaleKey = 'ja',
            LocaleSidKey = 'ja_JP', TimeZoneSidKey = 'Asia/Tokyo', Username = 'agent1.' + System.currentTimeMillis() + '@madoguchi.example',
            ProfileId = [SELECT Id FROM Profile WHERE Name = 'Standard User' LIMIT 1].Id
        );
        insert agent;
        System.runAs(agent) {
            try {
                ClassifierAdminController.retrain();
                Assert.fail('agents must not retrain the model');
            } catch (AuraHandledException e) {
                Assert.isTrue(e.getMessage().length() > 0);
            }
        }
    }
}
