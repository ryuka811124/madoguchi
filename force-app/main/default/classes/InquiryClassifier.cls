/**
 * Classifies an inquiry into one of the Inquiry_Category values and explains why.
 *
 * Model: multinomial naive Bayes over character bigrams (works for Japanese without a
 * morphological analyser), trained on closed cases by ClassifierTrainingBatch, plus the
 * keyword rules in Classification_Rule__mdt. Rules marked Sentiment or Urgent feed the
 * sentiment score and the urgency flag instead of the category.
 *
 * The local stand-in org runs standin/server/apex/InquiryClassifier.ts, which does the
 * same arithmetic; InquiryClassifierTest and the stand-in's tests both check the cases
 * in the ClassifierFixtures static resource.
 */
public with sharing class InquiryClassifier {
    /** Log-space bonus for one point of rule weight. */
    public static final Double RULE_BOOST = 0.6;
    /** The model's log-likelihood is averaged per bigram and multiplied by this before the softmax. */
    public static final Double SCALE = 4;

    private static final Set<String> DROP = new Set<String>(
        ' \t\r\n　、。・，．！？!?「」『』（）()[]【】…〜~:：;；/／"\'’“”,.-_=+*#&%$@^|<>'.split('')
    );

    public class Rule {
        public String keyword;
        public String category;
        public Double weight;
        public String signal;
        public Rule(String keyword, String category, Double weight, String signal) {
            this.keyword = keyword;
            this.category = category;
            this.weight = weight;
            this.signal = signal;
        }
    }

    public class Score {
        @AuraEnabled public String category;
        @AuraEnabled public Double probability;
        public Score(String category, Double probability) {
            this.category = category;
            this.probability = probability;
        }
    }

    public class Result {
        @AuraEnabled public String category;
        @AuraEnabled public Double confidence;
        @AuraEnabled public String method;
        @AuraEnabled public List<Score> ranking = new List<Score>();
        @AuraEnabled public List<String> keywords = new List<String>();
        @AuraEnabled public List<String> evidence = new List<String>();
        @AuraEnabled public Double sentiment;
        @AuraEnabled public Boolean urgent;
    }

    private final ClassifierModel model;
    private final List<Rule> rules;
    private final List<String> categories;

    public InquiryClassifier(ClassifierModel model, List<Rule> rules, List<String> categories) {
        this.model = model;
        this.rules = rules;
        this.categories = categories;
    }

    /** The classifier with the org's active model, rules and category values. */
    public static InquiryClassifier forOrg() {
        return new InquiryClassifier(ClassifierModel.active(), loadRules(), categoryValues());
    }

    public static List<Rule> loadRules() {
        Map<String, Classification_Rule__mdt> all = Classification_Rule__mdt.getAll();
        List<String> names = new List<String>(all.keySet());
        names.sort();
        List<Rule> result = new List<Rule>();
        for (String name : names) {
            Classification_Rule__mdt r = all.get(name);
            result.add(new Rule(r.Keyword__c, r.Category__c, r.Weight__c == null ? 0 : (Double) r.Weight__c, r.Signal__c));
        }
        return result;
    }

    public static List<String> categoryValues() {
        List<String> values = new List<String>();
        for (Schema.PicklistEntry e : Case.Category__c.getDescribe().getPicklistValues()) {
            if (e.isActive()) {
                values.add(e.getValue());
            }
        }
        return values;
    }

    /** Lower-case, fold full-width ASCII to half-width, drop spaces and punctuation. */
    public static String normalize(String text) {
        if (String.isEmpty(text)) {
            return '';
        }
        List<Integer> folded = new List<Integer>();
        for (Integer c : text.toLowerCase().getChars()) {
            folded.add(c >= 65281 && c <= 65374 ? c - 65248 : c);
        }
        String lower = String.fromCharArray(folded).toLowerCase();
        List<String> kept = new List<String>();
        for (String ch : lower.split('')) {
            if (!DROP.contains(ch)) {
                kept.add(ch);
            }
        }
        return String.join(kept, '');
    }

    /** Character bigrams of an already normalised string (a single character gives itself). */
    public static List<String> bigrams(String s) {
        List<String> grams = new List<String>();
        if (String.isEmpty(s)) {
            return grams;
        }
        if (s.length() == 1) {
            grams.add(s);
            return grams;
        }
        for (Integer i = 0; i < s.length() - 1; i++) {
            grams.add(s.substring(i, i + 2));
        }
        return grams;
    }

    public static List<String> tokens(String subject, String description) {
        return bigrams(normalize((subject == null ? '' : subject) + ' ' + (description == null ? '' : description)));
    }

    public Result classify(String subject, String description) {
        String text = normalize((subject == null ? '' : subject) + ' ' + (description == null ? '' : description));
        List<String> toks = bigrams(text);
        Result result = new Result();

        // ---- sentiment and urgency from the rules (independent of the category)
        Double sentiment = 0;
        Boolean urgent = false;
        Map<String, Double> boost = new Map<String, Double>();
        for (Rule r : rules) {
            String k = normalize(r.keyword);
            if (String.isEmpty(k) || !text.contains(k)) {
                continue;
            }
            if (r.signal == 'Sentiment') {
                sentiment += r.weight;
            } else if (r.signal == 'Urgent') {
                urgent = true;
            } else if (String.isNotBlank(r.category)) {
                boost.put(r.category, (boost.containsKey(r.category) ? boost.get(r.category) : 0) + r.weight);
                result.keywords.add(r.keyword);
            }
        }
        result.sentiment = round(Math.max(-1, Math.min(1, sentiment)), 2);
        result.urgent = urgent;

        // ---- category scores in log space
        Map<String, Double> scores = new Map<String, Double>();
        String method = 'None';
        if (model != null && model.trainedCases > 0) {
            method = 'Model';
            for (String c : categories) {
                ClassifierModel.CategoryStats st = model.categories.get(c);
                if (st == null) {
                    continue;
                }
                Double denom = st.total + model.vocabulary;
                Double s = Math.log((st.docs + 1.0) / (model.trainedCases + categories.size()));
                for (String t : toks) {
                    if (!known(t)) {
                        continue;
                    }
                    Integer n = st.terms.get(t);
                    s += Math.log(((n == null ? 0 : n) + 1.0) / denom);
                }
                scores.put(c, (s / Math.max(1, toks.size())) * SCALE + (boost.containsKey(c) ? boost.get(c) : 0) * RULE_BOOST);
            }
        } else if (!boost.isEmpty()) {
            method = 'Rules';
            for (String c : categories) {
                scores.put(c, (boost.containsKey(c) ? boost.get(c) : 0) * RULE_BOOST);
            }
        }

        List<Score> ranking = softmax(scores, categories);
        result.method = method;
        result.category = method == 'None' ? null : ranking[0].category;
        result.confidence = method == 'None' ? 0 : round(ranking[0].probability * 100, 1);
        for (Integer i = 0; i < Math.min(3, ranking.size()); i++) {
            result.ranking.add(new Score(ranking[i].category, round(ranking[i].probability * 100, 1)));
        }
        if (method == 'Model' && ranking.size() > 1) {
            result.evidence = evidence(toks, ranking[0].category, ranking[1].category);
        }
        return result;
    }

    private Boolean known(String t) {
        for (String c : categories) {
            ClassifierModel.CategoryStats st = model.categories.get(c);
            if (st != null && st.terms.containsKey(t)) {
                return true;
            }
        }
        return false;
    }

    private class Contribution {
        String term;
        Double value;
        Contribution(String term, Double value) {
            this.term = term;
            this.value = value;
        }
    }

    /** Up to five distinct bigrams that pull most towards the winner and away from the runner-up. */
    private List<String> evidence(List<String> toks, String winner, String second) {
        ClassifierModel.CategoryStats w = model.categories.get(winner);
        ClassifierModel.CategoryStats s = model.categories.get(second);
        Set<String> seen = new Set<String>();
        List<Contribution> contrib = new List<Contribution>();
        for (String t : toks) {
            if (seen.contains(t) || !known(t) || !isContentGram(t)) {
                continue;
            }
            seen.add(t);
            Integer wn = w.terms.get(t);
            Integer sn = s.terms.get(t);
            Double v = Math.log(((wn == null ? 0 : wn) + 1.0) / (w.total + model.vocabulary))
                - Math.log(((sn == null ? 0 : sn) + 1.0) / (s.total + model.vocabulary));
            if (v > 0) {
                contrib.add(new Contribution(t, v));
            }
        }
        // insertion sort: highest value first, ties by term
        for (Integer i = 1; i < contrib.size(); i++) {
            Contribution cur = contrib[i];
            Integer j = i - 1;
            while (j >= 0 && (contrib[j].value < cur.value || (contrib[j].value == cur.value && contrib[j].term.compareTo(cur.term) > 0))) {
                contrib[j + 1] = contrib[j];
                j--;
            }
            contrib[j + 1] = cur;
        }
        List<String> out = new List<String>();
        for (Integer i = 0; i < Math.min(5, contrib.size()); i++) {
            out.add(contrib[i].term);
        }
        return out;
    }

    /** A bigram worth showing as evidence: every character is a kanji or katakana. */
    public static Boolean isContentGram(String t) {
        if (String.isEmpty(t)) {
            return false;
        }
        for (Integer c : t.getChars()) {
            Boolean kanji = c >= 19968 && c <= 40959;
            Boolean katakana = c >= 12449 && c <= 12540;
            if (!kanji && !katakana) {
                return false;
            }
        }
        return true;
    }

    /** Probabilities sorted highest first (ties keep the category order). */
    public static List<Score> softmax(Map<String, Double> scores, List<String> categories) {
        List<Score> sorted = new List<Score>();
        List<String> present = new List<String>();
        for (String c : categories) {
            if (scores.containsKey(c)) {
                present.add(c);
            }
        }
        if (present.isEmpty()) {
            for (String c : categories) {
                sorted.add(new Score(c, 0));
            }
            return sorted;
        }
        Double max = null;
        for (String c : present) {
            max = max == null ? scores.get(c) : Math.max(max, scores.get(c));
        }
        Double sum = 0;
        Map<String, Double> e = new Map<String, Double>();
        for (String c : present) {
            e.put(c, Math.exp(scores.get(c) - max));
            sum += e.get(c);
        }
        for (String c : present) {
            Score sc = new Score(c, e.get(c) / sum);
            Integer pos = sorted.size();
            while (pos > 0 && sorted[pos - 1].probability < sc.probability) {
                pos--;
            }
            if (pos == sorted.size()) {
                sorted.add(sc);
            } else {
                sorted.add(pos, sc);
            }
        }
        return sorted;
    }

    /** Jaccard similarity of two token sets. */
    public static Double jaccard(List<String> a, List<String> b) {
        Set<String> sa = new Set<String>(a);
        Set<String> sb = new Set<String>(b);
        if (sa.isEmpty() || sb.isEmpty()) {
            return 0;
        }
        Integer inter = 0;
        for (String t : sa) {
            if (sb.contains(t)) {
                inter++;
            }
        }
        return inter / (Double) (sa.size() + sb.size() - inter);
    }

    /** Round half up, like Math.round in JavaScript. */
    public static Double round(Double value, Integer places) {
        Double f = Math.pow(10, places);
        return Math.roundToLong(value * f) / f;
    }
}
