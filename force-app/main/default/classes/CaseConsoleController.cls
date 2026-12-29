/**
 * Apex behind the case-page components: caseClassification, caseServiceLevel,
 * caseTimeline and knowledgeSuggestions.
 */
public with sharing class CaseConsoleController {
    public static final String SUPPORT_ADDRESS = 'support@madoguchi.example';

    public class SimilarCase {
        @AuraEnabled public Id id;
        @AuraEnabled public String caseNumber;
        @AuraEnabled public String subject;
        @AuraEnabled public String category;
        @AuraEnabled public Double similarity;
    }

    public class Classification {
        @AuraEnabled public String category;
        @AuraEnabled public String suggestedCategory;
        @AuraEnabled public Double confidence;
        @AuraEnabled public String method;
        @AuraEnabled public Double sentiment;
        @AuraEnabled public String inquiryType;
        @AuraEnabled public InquiryClassifier.Result detail;
        @AuraEnabled public AgentRecommender.Recommendation recommendation;
        @AuraEnabled public List<SimilarCase> similar = new List<SimilarCase>();
        @AuraEnabled public String ownerName;
        @AuraEnabled public String queueLabel;
        @AuraEnabled public Map<String, String> categoryLabels = new Map<String, String>();
    }

    @AuraEnabled
    public static Classification getClassification(Id caseId) {
        Case c = [
            SELECT Id, Subject, Description, Category__c, Suggested_Category__c, Classification_Confidence__c, Classified_By__c,
                   Classification_Detail__c, Sentiment_Score__c, Inquiry_Type__c, Owner.Name
            FROM Case WHERE Id = :caseId
        ];
        Classification out = new Classification();
        out.category = c.Category__c;
        out.suggestedCategory = c.Suggested_Category__c;
        out.confidence = c.Classification_Confidence__c;
        out.method = c.Classified_By__c;
        out.sentiment = c.Sentiment_Score__c;
        out.inquiryType = c.Inquiry_Type__c;
        out.ownerName = c.Owner.Name;
        out.detail = String.isBlank(c.Classification_Detail__c) ? null
            : (InquiryClassifier.Result) System.JSON.deserialize(c.Classification_Detail__c, InquiryClassifier.Result.class);
        String category = c.Category__c != null ? c.Category__c : c.Suggested_Category__c;
        out.recommendation = AgentRecommender.recommend(category, c.Inquiry_Type__c, c.Sentiment_Score__c);
        for (Group q : [SELECT Name FROM Group WHERE Type = 'Queue' AND DeveloperName = :out.recommendation.queue LIMIT 1]) {
            out.queueLabel = q.Name;
        }
        out.similar = similarCases(c, 3);
        for (Schema.PicklistEntry e : Case.Category__c.getDescribe().getPicklistValues()) {
            if (e.isActive()) {
                out.categoryLabels.put(e.getValue(), e.getLabel());
            }
        }
        return out;
    }

    /** Closed cases that read most alike (Jaccard similarity of bigrams). */
    public static List<SimilarCase> similarCases(Case c, Integer max) {
        List<String> mine = InquiryClassifier.tokens(c.Subject, c.Description);
        List<SimilarCase> found = new List<SimilarCase>();
        for (Case other : [
            SELECT Id, CaseNumber, Subject, Description, Category__c FROM Case
            WHERE IsClosed = TRUE AND Category__c != NULL AND Id != :c.Id
            ORDER BY ClosedDate DESC LIMIT 400
        ]) {
            Double sim = InquiryClassifier.jaccard(mine, InquiryClassifier.tokens(other.Subject, other.Description));
            if (sim < 0.12) {
                continue;
            }
            SimilarCase s = new SimilarCase();
            s.id = other.Id;
            s.caseNumber = other.CaseNumber;
            s.subject = other.Subject;
            s.category = other.Category__c;
            s.similarity = InquiryClassifier.round(sim * 100, 0);
            Integer pos = found.size();
            while (pos > 0 && found[pos - 1].similarity < s.similarity) {
                pos--;
            }
            if (pos == found.size()) {
                found.add(s);
            } else {
                found.add(pos, s);
            }
        }
        List<SimilarCase> out = new List<SimilarCase>();
        for (Integer i = 0; i < Math.min(max, found.size()); i++) {
            out.add(found[i]);
        }
        return out;
    }

    /** Confirms (or corrects) the category; optionally hands the case to the recommended owner. */
    @AuraEnabled
    public static Classification applyCategory(Id caseId, String category, Boolean reroute) {
        update new Case(Id = caseId, Category__c = category, Classified_By__c = 'Agent');
        if (reroute == true) {
            RouteCaseAction.routeOne(caseId);
        }
        return getClassification(caseId);
    }

    public class Milestone {
        @AuraEnabled public String name;
        @AuraEnabled public Datetime startDate;
        @AuraEnabled public Datetime targetDate;
        @AuraEnabled public Datetime completionDate;
        @AuraEnabled public Boolean isViolated;
    }

    public class ServiceLevel {
        @AuraEnabled public String slaStatus;
        @AuraEnabled public String priority;
        @AuraEnabled public Integer escalationLevel;
        @AuraEnabled public Datetime escalatedAt;
        @AuraEnabled public String escalationReason;
        @AuraEnabled public Datetime serverNow;
        @AuraEnabled public List<Milestone> milestones = new List<Milestone>();
    }

    @AuraEnabled
    public static ServiceLevel getServiceLevel(Id caseId) {
        Case c = [SELECT SLA_Status__c, Priority, Escalation_Level__c, Escalated_At__c, Escalation_Reason__c FROM Case WHERE Id = :caseId];
        ServiceLevel out = new ServiceLevel();
        out.slaStatus = c.SLA_Status__c;
        out.priority = c.Priority;
        out.escalationLevel = c.Escalation_Level__c == null ? 0 : c.Escalation_Level__c.intValue();
        out.escalatedAt = c.Escalated_At__c;
        out.escalationReason = c.Escalation_Reason__c;
        out.serverNow = System.now();
        for (CaseMilestone m : [
            SELECT MilestoneType.Name, StartDate, TargetDate, CompletionDate, IsViolated
            FROM CaseMilestone WHERE CaseId = :caseId ORDER BY TargetDate ASC
        ]) {
            Milestone ms = new Milestone();
            ms.name = m.MilestoneType.Name;
            ms.startDate = m.StartDate;
            ms.targetDate = m.TargetDate;
            ms.completionDate = m.CompletionDate;
            ms.isViolated = m.IsViolated;
            out.milestones.add(ms);
        }
        return out;
    }

    @AuraEnabled
    public static ServiceLevel escalate(Id caseId, String reason) {
        EscalateCaseAction.Response r = EscalateCaseAction.escalateOne(caseId, String.isBlank(reason) ? '担当者による手動エスカレーション' : reason);
        Notifier.send('Case_Escalated', new Set<String>{ r.recipientId }, 'ケースがエスカレーションされました', r.message, caseId);
        return getServiceLevel(caseId);
    }

    public class TimelineItem {
        @AuraEnabled public String id;
        @AuraEnabled public String kind; // emailIn | emailOut | call | note | change
        @AuraEnabled public Datetime at;
        @AuraEnabled public String actor;
        @AuraEnabled public String title;
        @AuraEnabled public String body;
    }

    @AuraEnabled
    public static List<TimelineItem> getTimeline(Id caseId) {
        List<TimelineItem> items = new List<TimelineItem>();
        for (EmailMessage e : [
            SELECT Id, Incoming, FromName, FromAddress, ToAddress, Subject, TextBody, MessageDate, CreatedBy.Name
            FROM EmailMessage WHERE ParentId = :caseId
        ]) {
            TimelineItem t = new TimelineItem();
            t.id = e.Id;
            t.kind = e.Incoming ? 'emailIn' : 'emailOut';
            t.at = e.MessageDate;
            t.actor = e.Incoming ? (e.FromName != null ? e.FromName : e.FromAddress) : e.CreatedBy.Name;
            t.title = e.Subject;
            t.body = e.TextBody;
            items.add(t);
        }
        for (Task k : [SELECT Id, Subject, Description, CreatedDate, CreatedBy.Name FROM Task WHERE WhatId = :caseId AND TaskSubtype = 'Call']) {
            TimelineItem t = new TimelineItem();
            t.id = k.Id;
            t.kind = 'call';
            t.at = k.CreatedDate;
            t.actor = k.CreatedBy.Name;
            t.title = k.Subject;
            t.body = k.Description;
            items.add(t);
        }
        for (CaseComment cc : [SELECT Id, CommentBody, CreatedDate, CreatedBy.Name FROM CaseComment WHERE ParentId = :caseId]) {
            TimelineItem t = new TimelineItem();
            t.id = cc.Id;
            t.kind = 'note';
            t.at = cc.CreatedDate;
            t.actor = cc.CreatedBy.Name;
            t.title = '社内メモ';
            t.body = cc.CommentBody;
            items.add(t);
        }
        for (CaseHistory h : [
            SELECT Id, Field, OldValue, NewValue, CreatedDate, CreatedBy.Name
            FROM CaseHistory WHERE CaseId = :caseId AND Field IN ('Status', 'Owner', 'Priority', 'Category__c', 'SLA_Status__c', 'Escalation_Level__c')
        ]) {
            if (h.NewValue instanceof Id) {
                continue; // owner changes come twice: as names and as Ids
            }
            TimelineItem t = new TimelineItem();
            t.id = h.Id;
            t.kind = 'change';
            t.at = h.CreatedDate;
            t.actor = h.CreatedBy.Name;
            t.title = fieldLabel(h.Field);
            t.body = valueLabel(h.Field, h.OldValue) + ' → ' + valueLabel(h.Field, h.NewValue);
            items.add(t);
        }
        sortNewestFirst(items);
        return items;
    }

    private static String fieldLabel(String field) {
        if (field == 'Owner') {
            return '所有者';
        }
        Schema.SObjectField f = Schema.SObjectType.Case.fields.getMap().get(field);
        return f == null ? field : f.getDescribe().getLabel();
    }

    /** Picklist values as their labels (CaseHistory keeps API names). */
    private static String valueLabel(String field, Object value) {
        if (value == null) {
            return '—';
        }
        String v = String.valueOf(value);
        Schema.SObjectField f = Schema.SObjectType.Case.fields.getMap().get(field);
        if (f != null && f.getDescribe().getType() == Schema.DisplayType.PICKLIST) {
            for (Schema.PicklistEntry e : f.getDescribe().getPicklistValues()) {
                if (e.getValue() == v) {
                    return e.getLabel();
                }
            }
        }
        return v;
    }

    private static void sortNewestFirst(List<TimelineItem> items) {
        for (Integer i = 1; i < items.size(); i++) {
            TimelineItem cur = items[i];
            Integer j = i - 1;
            while (j >= 0 && items[j].at < cur.at) {
                items[j + 1] = items[j];
                j--;
            }
            items[j + 1] = cur;
        }
    }

    /** Emails the customer, logs it on the case and completes the first-response milestone. */
    @AuraEnabled
    public static List<TimelineItem> sendReply(Id caseId, String body) {
        if (String.isBlank(body)) {
            throw new AuraHandledException('返信の本文を入力してください。');
        }
        Case c = [SELECT Id, CaseNumber, Subject, Status, SuppliedEmail, Contact.Email FROM Case WHERE Id = :caseId];
        String to = c.Contact != null && c.Contact.Email != null ? c.Contact.Email : c.SuppliedEmail;
        String subject = 'Re: ' + c.Subject + ' [' + c.CaseNumber + ']';
        if (to != null) {
            Messaging.SingleEmailMessage m = new Messaging.SingleEmailMessage();
            m.setToAddresses(new List<String>{ to });
            m.setSubject(subject);
            m.setPlainTextBody(body);
            m.setSaveAsActivity(false);
            Messaging.sendEmail(new List<Messaging.SingleEmailMessage>{ m }, false);
        }
        insert new EmailMessage(ParentId = caseId, Incoming = false, Status = '3', FromAddress = SUPPORT_ADDRESS, ToAddress = to,
            Subject = subject, TextBody = body, MessageDate = System.now());
        respond(c);
        return getTimeline(caseId);
    }

    @AuraEnabled
    public static List<TimelineItem> logCall(Id caseId, String summary) {
        Case c = [SELECT Id, Status FROM Case WHERE Id = :caseId];
        insert new Task(WhatId = caseId, Subject = 'お電話', Description = summary, TaskSubtype = 'Call', Status = 'Completed',
            ActivityDate = System.today());
        respond(c);
        return getTimeline(caseId);
    }

    @AuraEnabled
    public static List<TimelineItem> addNote(Id caseId, String body) {
        insert new CaseComment(ParentId = caseId, CommentBody = body, IsPublished = false);
        return getTimeline(caseId);
    }

    private static void respond(Case c) {
        MilestoneService.complete(new Set<Id>{ c.Id }, MilestoneService.FIRST_RESPONSE, System.now());
        if (c.Status == 'New') {
            update new Case(Id = c.Id, Status = 'Working');
        }
    }

    @AuraEnabled
    public static List<KnowledgeService.Article> getSuggestedArticles(Id caseId) {
        Case c = [SELECT Subject, Description, Category__c, Suggested_Category__c FROM Case WHERE Id = :caseId];
        List<KnowledgeService.Article> articles = KnowledgeService.suggest(
            c.Subject + ' ' + c.Description, c.Category__c != null ? c.Category__c : c.Suggested_Category__c, 3, false);
        Set<Id> attached = new Set<Id>();
        for (CaseArticle ca : [SELECT KnowledgeArticleId FROM CaseArticle WHERE CaseId = :caseId]) {
            attached.add(ca.KnowledgeArticleId);
        }
        for (KnowledgeService.Article a : articles) {
            a.attached = attached.contains(a.knowledgeArticleId);
        }
        return articles;
    }

    @AuraEnabled
    public static void attachArticle(Id caseId, Id knowledgeArticleId) {
        if ([SELECT COUNT() FROM CaseArticle WHERE CaseId = :caseId AND KnowledgeArticleId = :knowledgeArticleId] == 0) {
            insert new CaseArticle(CaseId = caseId, KnowledgeArticleId = knowledgeArticleId);
        }
    }
}
