/**
 * Flow action used by Case_Intake_Routing: assigns a new case from its classification.
 * Confirmed category + an available agent → the agent; otherwise the category's queue;
 * no category → the triage queue.
 */
public with sharing class RouteCaseAction {
    public class Request {
        @InvocableVariable(label='ケース ID' required=true)
        public Id caseId;
    }

    public class Response {
        @InvocableVariable(label='結果（Agent / Queue / Triage）')
        public String outcome;
        @InvocableVariable(label='割り当て先 ID')
        public Id ownerId;
        @InvocableVariable(label='割り当て先の名前')
        public String ownerName;
        @InvocableVariable(label='理由')
        public String reason;
    }

    @InvocableMethod(label='分類に基づいて割り当てる' description='推奨キュー・担当者を記録し、確信度がしきい値以上なら担当者に割り当てます' category='窓口')
    public static List<Response> route(List<Request> requests) {
        List<Response> out = new List<Response>();
        for (Request r : requests) {
            out.add(routeOne(r.caseId));
        }
        return out;
    }

    public static Response routeOne(Id caseId) {
        Case c = [
            SELECT Id, Category__c, Suggested_Category__c, Inquiry_Type__c, Sentiment_Score__c, OwnerId
            FROM Case WHERE Id = :caseId
        ];
        String category = c.Category__c != null ? c.Category__c : c.Suggested_Category__c;
        AgentRecommender.Recommendation rec = AgentRecommender.recommend(category, c.Inquiry_Type__c, c.Sentiment_Score__c);
        Map<String, Group> queues = queuesByName();
        Response res = new Response();
        res.reason = rec.reason;
        c.Suggested_Queue__c = rec.queue;
        c.Suggested_Agent__c = rec.agentId;
        if (c.Category__c != null && rec.agentId != null) {
            res.outcome = 'Agent';
            res.ownerId = rec.agentId;
            res.ownerName = rec.agentName;
        } else {
            Group q = queues.get(c.Category__c != null ? rec.queue : 'Triage');
            res.outcome = c.Category__c != null ? 'Queue' : 'Triage';
            res.ownerId = q == null ? c.OwnerId : q.Id;
            res.ownerName = q == null ? null : q.Name;
            if (c.Category__c == null) {
                res.reason = '確信度がしきい値に届かないため、担当者が分類を確認します';
            }
        }
        c.OwnerId = res.ownerId;
        update c;
        return res;
    }

    public static Map<String, Group> queuesByName() {
        Map<String, Group> m = new Map<String, Group>();
        for (Group g : [SELECT Id, Name, DeveloperName FROM Group WHERE Type = 'Queue']) {
            m.put(g.DeveloperName, g);
        }
        return m;
    }
}
