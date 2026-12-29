/**
 * The naive Bayes model used by InquiryClassifier: bigram counts per category.
 * Stored as JSON in Classifier_Model__c.Model_Json__c; the active record is the newest
 * one with Is_Active__c = true.
 */
public with sharing class ClassifierModel {
    /** Terms seen fewer times than this across all training cases are dropped. */
    public static final Integer MIN_TERM_COUNT = 2;

    public Integer version = 1;
    public Integer trainedCases = 0;
    public Integer vocabulary = 0;
    public Map<String, CategoryStats> categories = new Map<String, CategoryStats>();

    public class CategoryStats {
        public Integer docs = 0;
        public Integer total = 0;
        public Map<String, Integer> terms = new Map<String, Integer>();
    }

    /** Raw counts collected while reading training cases (also across batch chunks). */
    public class Counter {
        public Map<String, Map<String, Integer>> raw = new Map<String, Map<String, Integer>>();
        public Map<String, Integer> docs = new Map<String, Integer>();
        public Map<String, Integer> overall = new Map<String, Integer>();

        public Counter(List<String> categories) {
            for (String c : categories) {
                raw.put(c, new Map<String, Integer>());
                docs.put(c, 0);
            }
        }

        public void add(String text, String category) {
            if (!raw.containsKey(category)) {
                return;
            }
            docs.put(category, docs.get(category) + 1);
            Map<String, Integer> counts = raw.get(category);
            for (String t : InquiryClassifier.bigrams(InquiryClassifier.normalize(text))) {
                counts.put(t, (counts.containsKey(t) ? counts.get(t) : 0) + 1);
                overall.put(t, (overall.containsKey(t) ? overall.get(t) : 0) + 1);
            }
        }

        public ClassifierModel build(List<String> categories) {
            ClassifierModel m = new ClassifierModel();
            Set<String> keep = new Set<String>();
            for (String t : overall.keySet()) {
                if (overall.get(t) >= MIN_TERM_COUNT) {
                    keep.add(t);
                }
            }
            m.vocabulary = keep.size();
            for (String c : categories) {
                CategoryStats st = new CategoryStats();
                st.docs = docs.get(c);
                Map<String, Integer> counts = raw.get(c);
                for (String t : counts.keySet()) {
                    if (keep.contains(t)) {
                        st.terms.put(t, counts.get(t));
                        st.total += counts.get(t);
                    }
                }
                m.categories.put(c, st);
                m.trainedCases += st.docs;
            }
            return m;
        }
    }

    public static ClassifierModel fromJson(String json) {
        return String.isBlank(json) ? null : (ClassifierModel) System.JSON.deserialize(json, ClassifierModel.class);
    }

    public String toJson() {
        return System.JSON.serialize(this);
    }

    /** The newest active model, or null when none has been trained yet. */
    public static ClassifierModel active() {
        List<Classifier_Model__c> rows = [
            SELECT Model_Json__c
            FROM Classifier_Model__c
            WHERE Is_Active__c = TRUE
            ORDER BY Trained_At__c DESC
            LIMIT 1
        ];
        return rows.isEmpty() ? null : fromJson(rows[0].Model_Json__c);
    }
}
