/** Mirror of AgentRecommender.cls. */
import { rt } from "../runtime.ts";

export const COMPLAINT_SKILL = "Complaint_Handling";
export const NEGATIVE_COMPLAINT = -0.5;

export interface Candidate {
  userId: string;
  name: string;
  skillLevel: number;
  openCases: number;
  capacity: number;
  complaintSkill: boolean;
  load: number;
}

export interface Recommendation {
  category: string | null;
  queue: string;
  skill: string | null;
  threshold: number | null;
  agentId: string | null;
  agentName: string | null;
  reason: string;
  candidates: Candidate[];
}

export function routeFor(category: string | null | undefined): Record<string, any> | null {
  if (!category) return null;
  return Object.values(rt.meta.customMetadata.Category_Route__mdt ?? {}).find((r) => r.Category__c === category) ?? null;
}

export function recommend(category: string | null, inquiryType: string | null, sentiment: number | null): Recommendation {
  const rec: Recommendation = { category, queue: "Triage", skill: null, threshold: null, agentId: null, agentName: null, reason: "", candidates: [] };
  const route = routeFor(category);
  if (!route) {
    rec.reason = "分類が決まらないため、振り分け待ちキューへ";
    return rec;
  }
  rec.queue = route.Queue__c;
  rec.skill = route.Skill__c;
  rec.threshold = route.Auto_Assign_Threshold__c;
  const wantsComplaintSkill = inquiryType === "Complaint" && sentiment !== null && sentiment !== undefined && sentiment <= NEGATIVE_COMPLAINT;

  const skillId = (dev: string) => rt.org.one("Skill", (s) => s.DeveloperName === dev)?.Id;
  const routeSkill = skillId(route.Skill__c);
  const complaintSkill = skillId(COMPLAINT_SKILL);
  const level = new Map<string, number>();
  const capacity = new Map<string, number>();
  const names = new Map<string, string>();
  const complaintPeople = new Set<string>();
  for (const s of rt.org.all("ServiceResourceSkill")) {
    const res = rt.org.get(s.ServiceResourceId);
    if (!res || !res.IsActive) continue;
    const user = rt.org.get(res.RelatedRecordId);
    if (s.SkillId === complaintSkill) complaintPeople.add(res.RelatedRecordId);
    else if (s.SkillId === routeSkill) {
      level.set(res.RelatedRecordId, s.SkillLevel ?? 1);
      capacity.set(res.RelatedRecordId, res.Case_Capacity__c ?? 5);
      names.set(res.RelatedRecordId, user?.Name ?? "");
    }
  }
  const available = new Set(
    rt.org
      .where("UserServicePresence", (p) => p.IsCurrentState && p.StatusDeveloperName === "Available" && level.has(p.UserId))
      .map((p) => p.UserId),
  );
  const open = new Map<string, number>();
  for (const c of rt.org.where("Case", (c) => !c.IsClosed && available.has(c.OwnerId))) open.set(c.OwnerId, (open.get(c.OwnerId) ?? 0) + 1);

  let anyComplaintSkill = false;
  for (const u of available) {
    const c: Candidate = {
      userId: u,
      name: names.get(u)!,
      skillLevel: level.get(u)!,
      capacity: capacity.get(u)!,
      openCases: open.get(u) ?? 0,
      complaintSkill: complaintPeople.has(u),
      load: 0,
    };
    c.load = c.capacity === 0 ? 1 : c.openCases / c.capacity;
    if (c.openCases < c.capacity) {
      rec.candidates.push(c);
      anyComplaintSkill ||= c.complaintSkill;
    }
  }
  sortCandidates(rec.candidates);
  const best = rec.candidates.find((c) => !wantsComplaintSkill || !anyComplaintSkill || c.complaintSkill) ?? null;
  if (!best) {
    rec.reason = `スキル「${route.Skill__c}」を持つ対応可能な担当者がいないため、キューへ`;
    return rec;
  }
  rec.agentId = best.userId;
  rec.agentName = best.name;
  rec.reason = `スキル Lv${best.skillLevel} · 担当中 ${best.openCases}/${best.capacity} 件` + (wantsComplaintSkill && best.complaintSkill ? " · 苦情対応スキルあり" : "");
  return rec;
}

/** Lowest load first, then higher skill level, then name. */
export function sortCandidates(list: Candidate[]) {
  list.sort((a, b) => (a.load !== b.load ? a.load - b.load : a.skillLevel !== b.skillLevel ? b.skillLevel - a.skillLevel : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
