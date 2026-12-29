/**
 * Suggests published knowledge articles for an inquiry: bigram similarity between the
 * inquiry and the article's title and summary, plus a bonus when the category matches.
 * Used on the case page (agents) and on the support site form (self-service, before the
 * customer sends the inquiry).
 */
public with sharing class KnowledgeService {
    public static final Double CATEGORY_BONUS = 15;
    public static final Double MIN_SCORE = 8;

    public class Article {
        @AuraEnabled public Id id;
        @AuraEnabled public Id knowledgeArticleId;
        @AuraEnabled public String title;
        @AuraEnabled public String summary;
        @AuraEnabled public String answer;
        @AuraEnabled public String urlName;
        @AuraEnabled public String category;
        @AuraEnabled public Double score;
        @AuraEnabled public Boolean attached = false;
    }

    public static List<Article> suggest(String text, String category, Integer max, Boolean publicOnly) {
        List<String> query = InquiryClassifier.bigrams(InquiryClassifier.normalize(text));
        List<Article> scored = new List<Article>();
        for (Knowledge__kav k : [
            SELECT Id, KnowledgeArticleId, Title, Summary, Answer__c, UrlName, Inquiry_Category__c, IsVisibleInPkb
            FROM Knowledge__kav
            WHERE PublishStatus = 'Online' AND Language = 'ja'
            LIMIT 500
        ]) {
            if (publicOnly && !k.IsVisibleInPkb) {
                continue;
            }
            Double score = InquiryClassifier.jaccard(query, InquiryClassifier.bigrams(InquiryClassifier.normalize(k.Title + ' ' + k.Summary))) * 100;
            if (category != null && k.Inquiry_Category__c == category) {
                score += CATEGORY_BONUS;
            }
            if (score < MIN_SCORE) {
                continue;
            }
            Article a = new Article();
            a.id = k.Id;
            a.knowledgeArticleId = k.KnowledgeArticleId;
            a.title = k.Title;
            a.summary = k.Summary;
            a.answer = k.Answer__c == null ? '' : k.Answer__c.stripHtmlTags();
            a.urlName = k.UrlName;
            a.category = k.Inquiry_Category__c;
            a.score = InquiryClassifier.round(score, 1);
            Integer pos = scored.size();
            while (pos > 0 && scored[pos - 1].score < a.score) {
                pos--;
            }
            if (pos == scored.size()) {
                scored.add(a);
            } else {
                scored.add(pos, a);
            }
        }
        List<Article> out = new List<Article>();
        for (Integer i = 0; i < Math.min(max, scored.size()); i++) {
            out.add(scored[i]);
        }
        return out;
    }
}
