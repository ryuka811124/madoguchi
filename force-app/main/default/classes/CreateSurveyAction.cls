/**
 * Flow action used by Case_Closed_Survey: creates the satisfaction survey for a closed case
 * and emails the customer a one-time link to the support site.
 */
public with sharing class CreateSurveyAction {
    public class Response {
        @InvocableVariable(label='アンケート URL')
        public String surveyUrl;
        @InvocableVariable(label='アンケート ID')
        public Id surveyId;
    }

    @InvocableMethod(label='満足度アンケートを送る' description='アンケートを作成し、お客様に回答用のリンクをメールで送ります' category='窓口')
    public static List<Response> send(List<Id> caseIds) {
        List<Response> out = new List<Response>();
        Map<Id, Case> cases = new Map<Id, Case>([
            SELECT Id, CaseNumber, Subject, SuppliedName, SuppliedEmail, Contact.Name, Contact.Email
            FROM Case WHERE Id IN :caseIds
        ]);
        List<Survey_Response__c> surveys = new List<Survey_Response__c>();
        for (Id caseId : caseIds) {
            surveys.add(new Survey_Response__c(Case__c = caseId, Token__c = token(), Status__c = 'Sent', Sent_At__c = System.now()));
        }
        insert surveys;

        List<EmailMessage> log = new List<EmailMessage>();
        List<Messaging.SingleEmailMessage> mails = new List<Messaging.SingleEmailMessage>();
        for (Survey_Response__c s : surveys) {
            Case c = cases.get(s.Case__c);
            String url = System.Label.Madoguchi_Site_Url + '/survey?t=' + s.Token__c;
            String to = c.Contact != null && c.Contact.Email != null ? c.Contact.Email : c.SuppliedEmail;
            String name = c.Contact != null && c.Contact.Name != null ? c.Contact.Name : c.SuppliedName;
            String subject = '【サンプル家電】アンケートのお願い [' + c.CaseNumber + ']';
            String body = (name == null ? '' : name + ' 様\n\n') + 'お問い合わせ「' + c.Subject + '」は解決として完了しました。\n'
                + '対応について、1 分ほどのアンケートにご協力ください。\n\n' + url + '\n\nサンプル家電 サポートセンター';
            if (to != null) {
                Messaging.SingleEmailMessage m = new Messaging.SingleEmailMessage();
                m.setToAddresses(new List<String>{ to });
                m.setSubject(subject);
                m.setPlainTextBody(body);
                m.setSaveAsActivity(false);
                mails.add(m);
            }
            log.add(new EmailMessage(ParentId = c.Id, Incoming = false, Status = '3', FromAddress = 'support@madoguchi.example',
                ToAddress = to, Subject = subject, TextBody = body, MessageDate = System.now()));
            Response r = new Response();
            r.surveyUrl = url;
            r.surveyId = s.Id;
            out.add(r);
        }
        if (!mails.isEmpty()) {
            Messaging.sendEmail(mails, false);
        }
        insert log;
        return out;
    }

    public static String token() {
        return EncodingUtil.convertToHex(Crypto.generateAesKey(128)).left(24);
    }
}
