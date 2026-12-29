/**
 * Apex behind the support site's satisfactionSurvey component. The token in the link is
 * the only key; an answered survey cannot be answered again. Saving the answer starts the
 * Survey_Answered flow, which copies the score to the case and flags low scores.
 */
public without sharing class SurveyController {
    public class Survey {
        @AuraEnabled public String caseNumber;
        @AuraEnabled public String subject;
        @AuraEnabled public Boolean answered;
        @AuraEnabled public Integer score;
    }

    @AuraEnabled
    public static Survey getSurvey(String token) {
        Survey_Response__c s = find(token);
        Survey out = new Survey();
        out.caseNumber = s.Case__r.CaseNumber;
        out.subject = s.Case__r.Subject;
        out.answered = s.Status__c == 'Answered';
        out.score = s.Score__c == null ? null : s.Score__c.intValue();
        return out;
    }

    @AuraEnabled
    public static Survey submit(String token, Integer score, String comment) {
        if (score == null || score < 1 || score > 5) {
            throw new AuraHandledException('満足度を 1〜5 で選んでください。');
        }
        Survey_Response__c s = find(token);
        if (s.Status__c == 'Answered') {
            throw new AuraHandledException('このアンケートには回答済みです。');
        }
        s.Score__c = score;
        s.Comment__c = comment == null ? null : comment.left(4000);
        s.Status__c = 'Answered';
        s.Responded_At__c = System.now();
        update s;
        return getSurvey(token);
    }

    private static Survey_Response__c find(String token) {
        List<Survey_Response__c> rows = [
            SELECT Id, Status__c, Score__c, Case__r.CaseNumber, Case__r.Subject
            FROM Survey_Response__c WHERE Token__c = :token LIMIT 1
        ];
        if (String.isBlank(token) || rows.isEmpty()) {
            throw new AuraHandledException('アンケートが見つかりません。リンクを確認してください。');
        }
        return rows[0];
    }
}
