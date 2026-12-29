/** Apex behind the supervisors' classifier settings page: model history, rules and retraining. */
public with sharing class ClassifierAdminController {
    public class ModelInfo {
        @AuraEnabled public Id id;
        @AuraEnabled public String name;
        @AuraEnabled public Integer trainedCases;
        @AuraEnabled public Datetime trainedAt;
        @AuraEnabled public Double accuracy;
        @AuraEnabled public Boolean active;
    }

    public class RuleInfo {
        @AuraEnabled public String name;
        @AuraEnabled public String keyword;
        @AuraEnabled public String signal;
        @AuraEnabled public String category;
        @AuraEnabled public String categoryLabel;
        @AuraEnabled public Double weight;
    }

    public class RouteInfo {
        @AuraEnabled public String category;
        @AuraEnabled public String categoryLabel;
        @AuraEnabled public String queue;
        @AuraEnabled public String queueLabel;
        @AuraEnabled public String skill;
        @AuraEnabled public Double threshold;
    }

    public class Setup {
        @AuraEnabled public List<ModelInfo> models;
        @AuraEnabled public List<RuleInfo> rules = new List<RuleInfo>();
        @AuraEnabled public List<RouteInfo> routes = new List<RouteInfo>();
        /** Agents' corrections of the suggested category in the last 30 days. */
        @AuraEnabled public Integer corrections = 0;
        /** Closed, categorised cases since the active model was trained. */
        @AuraEnabled public Integer newTrainingCases = 0;
        @AuraEnabled public Boolean canRetrain;
        @AuraEnabled public Boolean aiEnabled;
        @AuraEnabled public String aiModel;
    }

    /** Everything the settings page shows: models, routing, rules, learning backlog, AI switch. */
    @AuraEnabled
    public static Setup getSetup() {
        Setup s = new Setup();
        s.models = getModels();
        Map<String, String> labels = new Map<String, String>();
        for (Schema.PicklistEntry e : Case.Category__c.getDescribe().getPicklistValues()) {
            labels.put(e.getValue(), e.getLabel());
        }
        Map<String, Classification_Rule__mdt> rules = Classification_Rule__mdt.getAll();
        List<String> names = new List<String>(rules.keySet());
        names.sort();
        for (String n : names) {
            Classification_Rule__mdt r = rules.get(n);
            RuleInfo i = new RuleInfo();
            i.name = n;
            i.keyword = r.Keyword__c;
            i.signal = r.Signal__c;
            i.category = r.Category__c;
            i.categoryLabel = r.Category__c == null ? '' : labels.get(r.Category__c);
            i.weight = r.Weight__c;
            s.rules.add(i);
        }
        Map<String, String> queueNames = new Map<String, String>();
        for (Group g : [SELECT DeveloperName, Name FROM Group WHERE Type = 'Queue']) {
            queueNames.put(g.DeveloperName, g.Name);
        }
        for (Schema.PicklistEntry e : Case.Category__c.getDescribe().getPicklistValues()) {
            for (Category_Route__mdt r : Category_Route__mdt.getAll().values()) {
                if (r.Category__c != e.getValue()) {
                    continue;
                }
                RouteInfo i = new RouteInfo();
                i.category = r.Category__c;
                i.categoryLabel = e.getLabel();
                i.queue = r.Queue__c;
                i.queueLabel = queueNames.get(r.Queue__c);
                i.skill = r.Skill__c;
                i.threshold = r.Auto_Assign_Threshold__c;
                s.routes.add(i);
            }
        }
        for (Case c : [
            SELECT Category__c, Suggested_Category__c FROM Case
            WHERE Classified_By__c = 'Agent' AND Suggested_Category__c != null AND LastModifiedDate = LAST_N_DAYS:30
        ]) {
            if (c.Category__c != c.Suggested_Category__c) {
                s.corrections++;
            }
        }
        Datetime since = null;
        for (ModelInfo m : s.models) {
            if (m.active == true) {
                since = m.trainedAt;
            }
        }
        if (since != null) {
            s.newTrainingCases = [SELECT COUNT() FROM Case WHERE IsClosed = true AND Category__c != null AND ClosedDate > :since];
        }
        s.canRetrain = FeatureManagement.checkPermission('Madoguchi_Manage_Classifier');
        Inquiry_Ai_Settings__c ai = Inquiry_Ai_Settings__c.getOrgDefaults();
        s.aiEnabled = ai.Enabled__c == true;
        s.aiModel = ai.Model__c;
        return s;
    }

    @AuraEnabled
    public static List<ModelInfo> getModels() {
        List<ModelInfo> out = new List<ModelInfo>();
        for (Classifier_Model__c m : [
            SELECT Id, Name, Trained_Cases__c, Trained_At__c, Accuracy__c, Is_Active__c
            FROM Classifier_Model__c ORDER BY Trained_At__c DESC LIMIT 10
        ]) {
            ModelInfo i = new ModelInfo();
            i.id = m.Id;
            i.name = m.Name;
            i.trainedCases = m.Trained_Cases__c == null ? 0 : m.Trained_Cases__c.intValue();
            i.trainedAt = m.Trained_At__c;
            i.accuracy = m.Accuracy__c;
            i.active = m.Is_Active__c;
            out.add(i);
        }
        return out;
    }

    /** Starts ClassifierTrainingBatch; returns the async job Id. */
    @AuraEnabled
    public static Id retrain() {
        if (!FeatureManagement.checkPermission('Madoguchi_Manage_Classifier')) {
            throw new AuraHandledException('分類モデルを管理する権限がありません。');
        }
        return Database.executeBatch(new ClassifierTrainingBatch(), 2000);
    }
}
