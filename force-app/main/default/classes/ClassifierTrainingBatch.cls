/**
 * Retrains the inquiry classifier from closed cases whose category was confirmed.
 * Every fifth case is held out and used to measure accuracy, then the model is retrained
 * on all cases and saved as the active Classifier_Model__c.
 *
 * Schedule nightly:  System.schedule('分類モデルの再学習', '0 0 2 * * ?', new ClassifierTrainingBatch());
 * Run now:           Database.executeBatch(new ClassifierTrainingBatch(), 2000);
 */
public with sharing class ClassifierTrainingBatch implements Database.Batchable<SObject>, Database.Stateful, Schedulable {
    private List<String> categories;
    private ClassifierModel.Counter all;
    private ClassifierModel.Counter train;
    private List<Case> holdout = new List<Case>();
    private Integer seen = 0;

    public ClassifierTrainingBatch() {
        categories = InquiryClassifier.categoryValues();
        all = new ClassifierModel.Counter(categories);
        train = new ClassifierModel.Counter(categories);
    }

    public Database.QueryLocator start(Database.BatchableContext bc) {
        return Database.getQueryLocator([
            SELECT Id, Subject, Description, Category__c
            FROM Case
            WHERE IsClosed = TRUE AND Category__c != NULL
            ORDER BY ClosedDate ASC, CaseNumber ASC
        ]);
    }

    public void execute(Database.BatchableContext bc, List<Case> scope) {
        for (Case c : scope) {
            String text = (c.Subject == null ? '' : c.Subject) + ' ' + (c.Description == null ? '' : c.Description);
            all.add(text, c.Category__c);
            if (Math.mod(seen, 5) == 4) {
                holdout.add(new Case(Subject = c.Subject, Description = c.Description, Category__c = c.Category__c));
            } else {
                train.add(text, c.Category__c);
            }
            seen++;
        }
    }

    public void finish(Database.BatchableContext bc) {
        save(all.build(categories), accuracy(train.build(categories), holdout, categories));
    }

    public void execute(SchedulableContext sc) {
        Database.executeBatch(new ClassifierTrainingBatch(), 2000);
    }

    /** Share of held-out cases the model puts in the right category, in percent. */
    public static Double accuracy(ClassifierModel model, List<Case> holdout, List<String> categories) {
        if (holdout.isEmpty()) {
            return null;
        }
        InquiryClassifier classifier = new InquiryClassifier(model, InquiryClassifier.loadRules(), categories);
        Integer right = 0;
        for (Case c : holdout) {
            if (classifier.classify(c.Subject, c.Description).category == c.Category__c) {
                right++;
            }
        }
        return InquiryClassifier.round(right * 100.0 / holdout.size(), 1);
    }

    public static Id save(ClassifierModel model, Double accuracy) {
        List<Classifier_Model__c> old = [SELECT Id FROM Classifier_Model__c WHERE Is_Active__c = TRUE];
        for (Classifier_Model__c o : old) {
            o.Is_Active__c = false;
        }
        update old;
        Classifier_Model__c row = new Classifier_Model__c(
            Name = '分類モデル ' + System.now().format('yyyy-MM-dd HH:mm'),
            Model_Json__c = model.toJson(),
            Trained_Cases__c = model.trainedCases,
            Trained_At__c = System.now(),
            Accuracy__c = accuracy,
            Is_Active__c = true
        );
        insert row;
        return row.Id;
    }
}
