/**
 * Flow action used by Case_Sla_Escalation (and the manual escalation button).
 * Level 1 goes to the owner's manager; level 2 and above, or an owner without a manager,
 * goes to the Escalation_Desk queue (お客様相談室).
 */
public with sharing class EscalateCaseAction {
    public class Request {
        @InvocableVariable(label='ケース ID' required=true)
        public Id caseId;
        @InvocableVariable(label='理由')
        public String reason;
    }

    public class Response {
        @InvocableVariable(label='通知先 ID')
        public Id recipientId;
        @InvocableVariable(label='段階')
        public Integer level;
        @InvocableVariable(label='通知の本文')
        public String message;
    }

    @InvocableMethod(label='ケースをエスカレーションする' description='段階を上げ、責任者またはお客様相談室に割り当てます' category='窓口')
    public static List<Response> escalate(List<Request> requests) {
        List<Response> out = new List<Response>();
        for (Request r : requests) {
            out.add(escalateOne(r.caseId, r.reason));
        }
        return out;
    }

    public static Response escalateOne(Id caseId, String reason) {
        Case c = [SELECT Id, CaseNumber, Subject, OwnerId, Escalation_Level__c FROM Case WHERE Id = :caseId];
        Integer level = (c.Escalation_Level__c == null ? 0 : c.Escalation_Level__c.intValue()) + 1;
        Id managerId = null;
        if (String.valueOf(c.OwnerId).startsWith('005')) {
            managerId = [SELECT ManagerId FROM User WHERE Id = :c.OwnerId].ManagerId;
        }
        Id target = level == 1 && managerId != null ? managerId : RouteCaseAction.queuesByName().get('Escalation_Desk').Id;
        c.Escalation_Level__c = level;
        c.IsEscalated = true;
        c.Status = 'Escalated';
        c.Priority = 'High';
        c.Escalated_At__c = System.now();
        c.Escalation_Reason__c = reason == null ? null : reason.left(255);
        c.OwnerId = target;
        update c;

        Response res = new Response();
        res.recipientId = target;
        res.level = level;
        res.message = 'ケース ' + c.CaseNumber + '「' + c.Subject + '」がエスカレーションされました（第' + level + '段階）: ' + reason;
        return res;
    }
}
