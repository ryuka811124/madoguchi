/**
 * The stand-in's UI API: what Lightning's record pages, list views, the utility bar and
 * the notification bell read. Labels, picklists, layouts and pages all come from the
 * project's metadata.
 */
import { rt, ApexError } from "./runtime.ts";
import type { Rec } from "./org.ts";
import { typeOfId } from "./org.ts";
import * as dml from "./dml.ts";
import { runListView } from "./reports.ts";
import { jaccard, tokens } from "./apex/InquiryClassifier.ts";

const fmt = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const fmtDate = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });

export function nameOf(id: string | null | undefined): string {
  const r = rt.org.get(id);
  if (!r) return "";
  return r.Name ?? r.Title ?? r.CaseNumber ?? r.DeveloperName ?? "";
}

/** The value as Lightning shows it: picklist labels, lookup names, Japan time. */
export function display(obj: string, field: string, value: any): string {
  if (value === null || value === undefined || value === "") return "";
  const fm = rt.meta.fields[obj]?.[field];
  const type = fm?.type ?? "";
  if (field === "OwnerId" || type === "Lookup" || type === "MasterDetail") return nameOf(value);
  if (fm?.picklist) return rt.meta.label(obj, field, value);
  if (type === "DateTime") return fmt.format(new Date(value));
  if (type === "Date") return fmtDate.format(new Date(value));
  if (type === "Checkbox") return value ? "✔" : "";
  if (field === "CreatedDate" || field === "ClosedDate") return fmt.format(new Date(value));
  if (type === "Percent") return `${value}%`;
  return String(value);
}

export function me() {
  const u = rt.user()!;
  const assigned = rt.org.where("PermissionSetAssignment", (a) => a.AssigneeId === u.Id).map((a) => a.PermissionSet);
  const customPermissions = [...new Set(assigned.flatMap((ps) => rt.meta.permissionSetCustomPermissions[ps] ?? []))];
  return {
    id: u.Id, name: u.Name, alias: u.Alias, title: u.Title ?? "", email: u.Email ?? "",
    permissionSets: assigned.map((ps) => ({ name: ps, label: rt.meta.permissionSetLabels[ps] ?? ps })),
    customPermissions,
    presence: presenceOf(u.Id),
    presenceStatuses: rt.meta.presenceStatuses,
    unread: rt.org.where("Notification", (n) => n.UserId === u.Id && !n.IsRead).length,
  };
}

export function presenceOf(userId: string): string {
  const p = rt.org.one("UserServicePresence", (p) => p.UserId === userId && p.IsCurrentState);
  return p?.StatusDeveloperName ?? "Offline";
}

/** Omni-Channel: the agent changes status in the utility bar. */
export function setPresence(status: string) {
  const known = rt.meta.presenceStatuses.some((s) => s.developerName === status);
  if (!known && status !== "Offline") throw new ApexError(`状態 ${status} はありません。`);
  rt.org.transaction(() => {
    for (const p of rt.org.where("UserServicePresence", (p) => p.UserId === rt.userId && p.IsCurrentState)) {
      rt.org.put("UserServicePresence", { ...p, IsCurrentState: false, StatusEndDate: rt.nowIso() });
    }
    if (status !== "Offline") {
      rt.org.put("UserServicePresence", { Id: rt.org.newId("UserServicePresence"), UserId: rt.userId, StatusDeveloperName: status, IsCurrentState: true, StatusStartDate: rt.nowIso(), CreatedDate: rt.nowIso() });
    }
    rt.org.publish("/presence", { userId: rt.userId, status });
  });
  return { status, workload: workload(rt.userId) };
}

export function workload(userId: string) {
  const res = rt.org.one("ServiceResource", (s) => s.RelatedRecordId === userId);
  const open = rt.org.where("Case", (c) => c.OwnerId === userId && !c.IsClosed).length;
  return { open, capacity: res?.Case_Capacity__c ?? null };
}

export function omni() {
  const status = presenceOf(rt.userId);
  const mine = rt.org
    .where("Case", (c) => c.OwnerId === rt.userId && !c.IsClosed)
    .sort((a, b) => (a.CreatedDate < b.CreatedDate ? 1 : -1))
    .map((c) => ({ id: c.Id, caseNumber: c.CaseNumber, subject: c.Subject, priority: c.Priority, priorityLabel: display("Case", "Priority", c.Priority), sla: c.SLA_Status__c, slaLabel: display("Case", "SLA_Status__c", c.SLA_Status__c), createdDate: c.CreatedDate }));
  return { status, statuses: rt.meta.presenceStatuses, workload: workload(rt.userId), work: mine };
}

export function listView(name: string) {
  const lv = runListView(name, rt.userId);
  return {
    name, label: lv.label,
    columns: lv.columns.map((f: string) => ({ field: f, label: f === "OwnerId" ? "所有者" : rt.meta.fieldLabel("Case", f) })),
    rows: lv.rows.map((c) => ({
      id: c.Id,
      cells: lv.columns.map((f: string) => ({ field: f, value: c[f] ?? null, display: f === "CreatedDate" ? fmtDate.format(new Date(c.CreatedDate)) : display("Case", f, c[f]) })),
    })),
    total: lv.rows.length,
  };
}

export function listViews() {
  return Object.entries(rt.meta.listViews).map(([name, lv]) => ({ name, label: lv.label }));
}

function field(obj: string, name: string, r: Rec) {
  const fm = rt.meta.fields[obj]?.[name];
  return {
    name,
    label: name === "OwnerId" ? "所有者" : rt.meta.fieldLabel(obj, name),
    type: fm?.type ?? "Text",
    value: r[name] ?? null,
    display: display(obj, name, r[name]),
    picklist: fm?.picklist ?? null,
    href: (fm?.type === "Lookup" || name === "OwnerId") && r[name] ? `/lightning/r/${typeOfId(r[name])}/${r[name]}/view` : null,
  };
}

/** A record page: the record, its compact layout (highlights), page layout sections and the Lightning page. */
export function recordView(id: string) {
  const obj = typeOfId(id);
  const r = rt.org.get(id);
  if (!obj || !r) throw new ApexError("レコードが見つかりません。削除されたか、アクセス権がありません。", true);
  if (obj !== "Case") return { id, sobject: obj, title: nameOf(id), record: r };
  const compact = (rt.meta.compactLayouts.Case ?? []).map((f) => field("Case", f, r));
  const sections = (rt.meta.layouts.Case ?? []).map((s) => ({ label: s.label, columns: s.columns.map((col) => col.map((i) => ({ ...field("Case", i.field, r), behavior: i.behavior }))) }));
  return {
    id, sobject: obj, title: r.Subject, caseNumber: r.CaseNumber, isClosed: !!r.IsClosed,
    objectLabel: "ケース", compact, sections, page: rt.meta.recordPages.Case ?? null,
    path: { field: "Status", value: r.Status, steps: rt.meta.picklist("Case", "Status") },
    lastModifiedDate: r.LastModifiedDate,
  };
}

const EDITABLE = new Set(["Subject", "Description", "Status", "Priority", "Category__c", "Inquiry_Type__c", "Origin", "SuppliedName", "SuppliedEmail", "SuppliedPhone", "Product_Name__c", "Order_Number__c", "OwnerId"]);

export function updateRecord(id: string, fields: Record<string, any>) {
  if (typeOfId(id) !== "Case") throw new ApexError("このレコードは編集できません。");
  const upd: Record<string, any> = { Id: id };
  for (const [k, v] of Object.entries(fields)) {
    if (!EDITABLE.has(k)) throw new ApexError(`項目 ${k} は編集できません。`);
    upd[k] = v === "" ? null : v;
  }
  if (upd.Subject === null) throw new ApexError("件名を入力してください。");
  dml.update("Case", upd);
  return recordView(id);
}

export function createCase(fields: Record<string, any>) {
  const rec: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!EDITABLE.has(k) || k === "OwnerId" || k === "Status") continue;
    rec[k] = v === "" ? null : v;
  }
  if (!rec.Subject?.trim()) throw new ApexError("件名を入力してください。");
  rec.Origin ??= "Phone";
  const [c] = dml.insert("Case", rec);
  return { id: c.Id, caseNumber: rt.org.get(c.Id)!.CaseNumber };
}

export function notifications() {
  return rt.org
    .where("Notification", (n) => n.UserId === rt.userId)
    .sort((a, b) => (a.CreatedDate < b.CreatedDate ? 1 : -1))
    .slice(0, 30)
    .map((n) => ({ id: n.Id, type: n.TypeName, title: n.Title, body: n.Body, targetId: n.TargetId, read: !!n.IsRead, createdDate: n.CreatedDate }));
}

export function markRead(ids: string[] | "all") {
  for (const n of rt.org.where("Notification", (n) => n.UserId === rt.userId && !n.IsRead && (ids === "all" || ids.includes(n.Id)))) {
    rt.org.put("Notification", { ...n, IsRead: true });
  }
  return { unread: rt.org.where("Notification", (n) => n.UserId === rt.userId && !n.IsRead).length };
}

export function search(q: string) {
  const text = q.trim();
  if (!text) return { cases: [], articles: [] };
  const cases = rt.org
    .where("Case", (c) => c.CaseNumber === text || (c.Subject ?? "").includes(text) || (c.SuppliedName ?? "").includes(text) || (c.Order_Number__c ?? "") === text)
    .sort((a, b) => (a.CreatedDate < b.CreatedDate ? 1 : -1))
    .slice(0, 8)
    .map((c) => ({ id: c.Id, caseNumber: c.CaseNumber, subject: c.Subject, status: display("Case", "Status", c.Status), owner: nameOf(c.OwnerId) }));
  const articles = rt.org
    .where("Knowledge__kav", (k) => k.PublishStatus === "Online" && ((k.Title ?? "").includes(text) || (k.Summary ?? "").includes(text)))
    .slice(0, 5)
    .map((k) => ({ id: k.Id, title: k.Title }));
  return { cases, articles };
}

export function knowledgeList(q: string) {
  const qt = tokens(q, "");
  return rt.org
    .where("Knowledge__kav", (k) => k.PublishStatus === "Online")
    .map((k) => ({ k, score: q ? jaccard(qt, tokens(k.Title, k.Summary)) : 0 }))
    .filter((x) => !q || x.score > 0 || (x.k.Title ?? "").includes(q))
    .sort((a, b) => b.score - a.score || String(a.k.Title).localeCompare(String(b.k.Title), "ja"))
    .map(({ k }) => ({ id: k.Id, title: k.Title, summary: k.Summary, category: k.Inquiry_Category__c, categoryLabel: display("Knowledge__kav", "Inquiry_Category__c", k.Inquiry_Category__c) || rt.meta.label("Case", "Category__c", k.Inquiry_Category__c), isPublic: k.IsVisibleInPkb, views: k.ArticleTotalViewCount ?? 0 }));
}

export function knowledgeArticle(id: string) {
  const k = rt.org.get(id);
  if (!k) throw new ApexError("記事が見つかりません。");
  const attachedTo = rt.org.where("CaseArticle", (a) => a.KnowledgeArticleId === k.KnowledgeArticleId).length;
  return { id: k.Id, title: k.Title, summary: k.Summary, answerHtml: k.Answer__c, category: rt.meta.label("Case", "Category__c", k.Inquiry_Category__c), isPublic: k.IsVisibleInPkb, urlName: k.UrlName, lastPublished: k.LastPublishedDate, attachedTo };
}
