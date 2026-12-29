/**
 * Apex behind the support site's inquiryForm component (guest users of the Experience
 * Cloud site). Runs without sharing because guests cannot see cases; every method checks
 * the case number together with the customer's email address before returning anything.
 */
public without sharing class InquiryIntakeController {
    public class Receipt {
        @AuraEnabled public String caseNumber;
        @AuraEnabled public String email;
    }

    public class PublicMessage {
        @AuraEnabled public String direction; // in | out
        @AuraEnabled public Datetime at;
        @AuraEnabled public String body;
    }

    public class Status {
        @AuraEnabled public String caseNumber;
        @AuraEnabled public String subject;
        @AuraEnabled public String status;
        @AuraEnabled public String statusLabel;
        @AuraEnabled public Datetime createdDate;
        @AuraEnabled public List<PublicMessage> messages = new List<PublicMessage>();
        @AuraEnabled public String surveyUrl;
        @AuraEnabled public Boolean surveyAnswered = false;
    }

    /** Self-service: articles that may answer the question before it is sent. */
    @AuraEnabled(cacheable=true)
    public static List<KnowledgeService.Article> suggestArticles(String subject, String description) {
        String text = (subject == null ? '' : subject) + ' ' + (description == null ? '' : description);
        if (text.trim().length() < 4) {
            return new List<KnowledgeService.Article>();
        }
        return KnowledgeService.suggest(text, null, 3, true);
    }

    @AuraEnabled
    public static Receipt submitInquiry(String name, String email, String phone, String inquiryType, String product,
                                        String orderNumber, String subject, String description) {
        if (String.isBlank(name) || String.isBlank(email) || String.isBlank(subject) || String.isBlank(description)) {
            throw new AuraHandledException('お名前・メールアドレス・件名・内容を入力してください。');
        }
        if (!Pattern.matches('^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$', email.trim())) {
            throw new AuraHandledException('メールアドレスの形式を確認してください。');
        }
        Case c = new Case(
            Origin = 'Web', SuppliedName = name.trim(), SuppliedEmail = email.trim(), SuppliedPhone = phone,
            Inquiry_Type__c = String.isBlank(inquiryType) ? 'Inquiry' : inquiryType, Product_Name__c = product,
            Order_Number__c = orderNumber, Subject = subject.trim(), Description = description.trim()
        );
        insert c;
        insert new EmailMessage(ParentId = c.Id, Incoming = true, Status = '0', FromName = c.SuppliedName, FromAddress = c.SuppliedEmail,
            ToAddress = CaseConsoleController.SUPPORT_ADDRESS, Subject = c.Subject, TextBody = c.Description, MessageDate = System.now());
        Receipt r = new Receipt();
        r.caseNumber = [SELECT CaseNumber FROM Case WHERE Id = :c.Id].CaseNumber;
        r.email = c.SuppliedEmail;
        return r;
    }

    @AuraEnabled
    public static Status getStatus(String caseNumber, String email) {
        List<Case> rows = [
            SELECT Id, CaseNumber, Subject, Status, CreatedDate, SuppliedEmail
            FROM Case WHERE CaseNumber = :caseNumber AND SuppliedEmail = :email LIMIT 1
        ];
        if (rows.isEmpty()) {
            throw new AuraHandledException('受付番号とメールアドレスの組み合わせが見つかりません。');
        }
        Case c = rows[0];
        Status s = new Status();
        s.caseNumber = c.CaseNumber;
        s.subject = c.Subject;
        s.status = c.Status;
        for (Schema.PicklistEntry e : Case.Status.getDescribe().getPicklistValues()) {
            if (e.getValue() == c.Status) {
                s.statusLabel = e.getLabel();
            }
        }
        s.createdDate = c.CreatedDate;
        for (EmailMessage e : [SELECT Incoming, TextBody, MessageDate FROM EmailMessage WHERE ParentId = :c.Id ORDER BY MessageDate ASC]) {
            PublicMessage m = new PublicMessage();
            m.direction = e.Incoming ? 'in' : 'out';
            m.at = e.MessageDate;
            m.body = e.TextBody;
            s.messages.add(m);
        }
        for (Survey_Response__c sv : [SELECT Token__c, Status__c FROM Survey_Response__c WHERE Case__c = :c.Id ORDER BY Sent_At__c DESC LIMIT 1]) {
            s.surveyAnswered = sv.Status__c == 'Answered';
            s.surveyUrl = System.Label.Madoguchi_Site_Url + '/survey?t=' + sv.Token__c;
        }
        return s;
    }
}
