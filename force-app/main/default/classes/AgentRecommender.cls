/**
 * Recommends the queue and the support employee for a category.
 *
 * Route: Category_Route__mdt (category → queue, skill, auto-assign threshold).
 * Candidates: active Omni-Channel service resources that have the skill and whose user is
 * currently Available. Complaints with a strongly negative tone prefer people who also have
 * the Complaint_Handling skill. The candidate with the lowest load (open cases ÷ capacity)
 * wins; ties go to the higher skill level.
 */
public with sharing class AgentRecommender {
    public static final String COMPLAINT_SKILL = 'Complaint_Handling';
    public static final Decimal NEGATIVE_COMPLAINT = -0.5;

    public class Candidate {
        @AuraEnabled public Id userId;
        @AuraEnabled public String name;
        @AuraEnabled public Integer skillLevel;
        @AuraEnabled public Integer openCases;
        @AuraEnabled public Integer capacity;
        @AuraEnabled public Boolean complaintSkill;
        @AuraEnabled public Double load;
    }

    public class Recommendation {
        @AuraEnabled public String category;
        @AuraEnabled public String queue;
        @AuraEnabled public String skill;
        @AuraEnabled public Decimal threshold;
        @AuraEnabled public Id agentId;
        @AuraEnabled public String agentName;
        @AuraEnabled public String reason;
        @AuraEnabled public List<Candidate> candidates = new List<Candidate>();
    }

    public static Category_Route__mdt routeFor(String category) {
        for (Category_Route__mdt r : Category_Route__mdt.getAll().values()) {
            if (r.Category__c == category) {
                return r;
            }
        }
        return null;
    }

    public static Recommendation recommend(String category, String inquiryType, Decimal sentiment) {
        Recommendation rec = new Recommendation();
        rec.category = category;
        Category_Route__mdt route = routeFor(category);
        if (route == null) {
            rec.queue = 'Triage';
            rec.reason = '分類が決まらないため、振り分け待ちキューへ';
            return rec;
        }
        rec.queue = route.Queue__c;
        rec.skill = route.Skill__c;
        rec.threshold = route.Auto_Assign_Threshold__c;
        Boolean wantsComplaintSkill = inquiryType == 'Complaint' && sentiment != null && sentiment <= NEGATIVE_COMPLAINT;

        Map<Id, Integer> level = new Map<Id, Integer>();
        Map<Id, Integer> capacity = new Map<Id, Integer>();
        Map<Id, String> names = new Map<Id, String>();
        Set<Id> complaintPeople = new Set<Id>();
        for (ServiceResourceSkill s : [
            SELECT SkillLevel, Skill.DeveloperName, ServiceResource.RelatedRecordId, ServiceResource.RelatedRecord.Name,
                   ServiceResource.Case_Capacity__c
            FROM ServiceResourceSkill
            WHERE ServiceResource.IsActive = TRUE AND Skill.DeveloperName IN :new List<String>{ route.Skill__c, COMPLAINT_SKILL }
        ]) {
            Id userId = s.ServiceResource.RelatedRecordId;
            if (s.Skill.DeveloperName == COMPLAINT_SKILL) {
                complaintPeople.add(userId);
            } else {
                level.put(userId, s.SkillLevel == null ? 1 : s.SkillLevel.intValue());
                capacity.put(userId, s.ServiceResource.Case_Capacity__c == null ? 5 : s.ServiceResource.Case_Capacity__c.intValue());
                names.put(userId, s.ServiceResource.RelatedRecord.Name);
            }
        }
        Set<Id> available = new Set<Id>();
        // UserServicePresence (Omni-Channel) is queried dynamically: it exists only in orgs with Omni-Channel enabled.
        Set<Id> people = level.keySet();
        for (SObject p : Database.query(
            'SELECT UserId FROM UserServicePresence WHERE IsCurrentState = TRUE '
            + 'AND ServicePresenceStatus.DeveloperName = \'Available\' AND UserId IN :people'
        )) {
            available.add((Id) p.get('UserId'));
        }
        Map<Id, Integer> open = new Map<Id, Integer>();
        for (AggregateResult ar : [
            SELECT OwnerId owner, COUNT(Id) n FROM Case WHERE IsClosed = FALSE AND OwnerId IN :available GROUP BY OwnerId
        ]) {
            open.put((Id) ar.get('owner'), (Integer) ar.get('n'));
        }

        Boolean anyComplaintSkill = false;
        for (Id u : available) {
            Candidate c = new Candidate();
            c.userId = u;
            c.name = names.get(u);
            c.skillLevel = level.get(u);
            c.capacity = capacity.get(u);
            c.openCases = open.containsKey(u) ? open.get(u) : 0;
            c.complaintSkill = complaintPeople.contains(u);
            c.load = c.capacity == 0 ? 1 : c.openCases / (Double) c.capacity;
            if (c.openCases < c.capacity) {
                rec.candidates.add(c);
                anyComplaintSkill = anyComplaintSkill || c.complaintSkill;
            }
        }
        sortCandidates(rec.candidates);

        Candidate best = null;
        for (Candidate c : rec.candidates) {
            if (!wantsComplaintSkill || !anyComplaintSkill || c.complaintSkill) {
                best = c;
                break;
            }
        }
        if (best == null) {
            rec.reason = 'スキル「' + route.Skill__c + '」を持つ対応可能な担当者がいないため、キューへ';
            return rec;
        }
        rec.agentId = best.userId;
        rec.agentName = best.name;
        rec.reason = 'スキル Lv' + best.skillLevel + ' · 担当中 ' + best.openCases + '/' + best.capacity + ' 件'
            + (wantsComplaintSkill && best.complaintSkill ? ' · 苦情対応スキルあり' : '');
        return rec;
    }

    /** Lowest load first, then higher skill level, then name. */
    public static void sortCandidates(List<Candidate> items) {
        for (Integer i = 1; i < items.size(); i++) {
            Candidate cur = items[i];
            Integer j = i - 1;
            while (j >= 0 && before(cur, items[j])) {
                items[j + 1] = items[j];
                j--;
            }
            items[j + 1] = cur;
        }
    }

    private static Boolean before(Candidate a, Candidate b) {
        if (a.load != b.load) {
            return a.load < b.load;
        }
        if (a.skillLevel != b.skillLevel) {
            return a.skillLevel > b.skillLevel;
        }
        return a.name.compareTo(b.name) < 0;
    }
}
