/**
 * Runs the project's record-triggered flows (force-app/main/default/flows) in the stand-in
 * org. It supports the elements these flows use: start filters (with "only when the
 * record changes to meet the criteria"), Apex and custom-notification actions, Get Records,
 * Update Records, decisions, assignments, text templates and collection variables.
 * Each flow runs at most once per record in a transaction, like Salesforce's recursion guard.
 */
import { rt, ApexError } from "./runtime.ts";
import type { Rec } from "./org.ts";
import { invocables } from "./apex/registry.ts";
import * as Notifier from "./apex/Notifier.ts";
import * as dml from "./dml.ts";

export interface FlowRun {
  flow: string;
  recordId: string;
  path: string[];
}

/** Recent runs, newest last (shown on the stand-in's flow log page and used in tests). */
export const flowLog: FlowRun[] = [];
let running = new Set<string>();

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function literal(v: any): any {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue === undefined || typeof v.stringValue === "object" ? "" : String(v.stringValue);
  if ("numberValue" in v) return Number(v.numberValue);
  if ("booleanValue" in v) return v.booleanValue === "true";
  return null;
}

class Interview {
  vars: Record<string, any> = {};
  outputs: Record<string, any> = {};
  path: string[] = [];

  constructor(readonly flow: any, readonly record: Rec, readonly prior: Rec | null) {
    for (const v of arr(flow.variables)) this.vars[v.name] = v.isCollection === "true" ? [] : null;
  }

  ref(name: string): any {
    if (name === "$Flow.CurrentDateTime") return rt.nowIso();
    if (name.startsWith("$Record__Prior.")) return this.prior?.[name.slice(15)] ?? null;
    if (name === "$Record") return this.record;
    if (name.startsWith("$Record.")) return this.record[name.slice(8)] ?? null;
    if (name in this.vars) return this.vars[name];
    const tpl = arr(this.flow.textTemplates).find((t: any) => t.name === name);
    if (tpl) return this.merge(String(tpl.text));
    const [el, field] = name.split(".");
    if (el in this.outputs) {
      const out = this.outputs[el];
      return field ? (out?.[field] ?? null) : out;
    }
    throw new ApexError(`フロー ${this.flow.label}: 参照 ${name} が見つかりません`, false);
  }

  value(v: any): any {
    if (v && typeof v === "object" && "elementReference" in v) return this.ref(String(v.elementReference));
    return literal(v);
  }

  merge(text: string): string {
    return text.replace(/\{!([^}]+)\}/g, (_, r) => {
      const v = this.ref(r.trim());
      return v === null || v === undefined ? "" : String(v);
    });
  }

  test(c: any): boolean {
    const left = this.ref(String(c.leftValueReference));
    const right = this.value(c.rightValue);
    return compare(left, String(c.operator), right);
  }

  run() {
    let next: string | undefined = this.flow.start?.connector?.targetReference;
    const elements = new Map<string, [string, any]>();
    for (const kind of ["actionCalls", "assignments", "decisions", "recordLookups", "recordUpdates"]) {
      for (const e of arr(this.flow[kind])) elements.set(e.name, [kind, e]);
    }
    let guard = 0;
    while (next) {
      if (++guard > 200) throw new ApexError(`フロー ${this.flow.label}: 要素が多すぎます（ループ？）`, false);
      const found = elements.get(next);
      if (!found) throw new ApexError(`フロー ${this.flow.label}: 要素 ${next} がありません`, false);
      const [kind, el] = found;
      this.path.push(el.name);
      next = this[kind as "actionCalls"](el);
    }
  }

  actionCalls(el: any): string | undefined {
    const inputs: Record<string, any> = {};
    for (const p of arr(el.inputParameters)) inputs[p.name] = this.value(p.value);
    if (el.actionType === "apex") {
      const fn = invocables[el.actionName];
      if (!fn) throw new ApexError(`Apex アクション ${el.actionName} がありません`, false);
      this.outputs[el.name] = fn([inputs])[0] ?? null;
    } else if (el.actionType === "customNotificationAction") {
      const recipients = arr(inputs.recipientIds).filter(Boolean);
      const type = rt.org.get(inputs.customNotifTypeId);
      if (type) Notifier.send(type.DeveloperName, new Set(recipients), String(inputs.title ?? ""), String(inputs.body ?? ""), inputs.targetId);
      this.outputs[el.name] = null;
    } else {
      throw new ApexError(`未対応のアクション種別 ${el.actionType}`, false);
    }
    return el.connector?.targetReference;
  }

  assignments(el: any): string | undefined {
    for (const it of arr(el.assignmentItems)) {
      const to = String(it.assignToReference);
      const v = this.value(it.value);
      if (it.operator === "Assign") this.vars[to] = v;
      else if (it.operator === "Add") {
        if (Array.isArray(this.vars[to])) {
          if (v !== null && v !== undefined) this.vars[to].push(v);
        } else this.vars[to] = Number(this.vars[to] ?? 0) + Number(v ?? 0);
      } else throw new ApexError(`未対応の代入演算子 ${it.operator}`, false);
    }
    return el.connector?.targetReference;
  }

  decisions(el: any): string | undefined {
    for (const rule of arr(el.rules)) {
      const results = arr(rule.conditions).map((c: any) => this.test(c));
      const ok = rule.conditionLogic === "or" ? results.some(Boolean) : results.every(Boolean);
      if (ok) {
        this.path.push(`→${rule.name}`);
        return rule.connector?.targetReference;
      }
    }
    this.path.push("→default");
    return el.defaultConnector?.targetReference;
  }

  private filtersMatch(r: Rec, filters: any[]) {
    return filters.every((f: any) => compare(r[f.field], String(f.operator), this.value(f.value)));
  }

  recordLookups(el: any): string | undefined {
    const filters = arr(el.filters);
    const rows = rt.org.where(String(el.object), (r) => this.filtersMatch(r, filters));
    this.outputs[el.name] = el.getFirstRecordOnly === "true" ? (rows[0] ?? null) : rows;
    return el.connector?.targetReference;
  }

  recordUpdates(el: any): string | undefined {
    const values: Record<string, any> = {};
    for (const a of arr(el.inputAssignments)) values[a.field] = this.value(a.value);
    if (el.inputReference === "$Record") {
      dml.update(this.flow.start.object, { Id: this.record.Id, ...values });
    } else {
      const filters = arr(el.filters);
      const rows = rt.org.where(String(el.object), (r) => this.filtersMatch(r, filters));
      if (rows.length) dml.update(String(el.object), rows.map((r) => ({ Id: r.Id, ...values })));
    }
    return el.connector?.targetReference;
  }
}

export function compare(left: any, op: string, right: any): boolean {
  const num = (v: any) => (v === null || v === undefined || v === "" ? null : Number(v));
  switch (op) {
    case "EqualTo":
      if (typeof right === "boolean") return Boolean(left) === right;
      return (left ?? "") === (right ?? "") || (num(left) !== null && num(left) === num(right) && typeof right === "number");
    case "NotEqualTo":
      return !compare(left, "EqualTo", right);
    case "GreaterThan":
      return num(left) !== null && num(left)! > num(right)!;
    case "LessThan":
      return num(left) !== null && num(left)! < num(right)!;
    case "GreaterThanOrEqualTo":
      return num(left) !== null && num(left)! >= num(right)!;
    case "LessThanOrEqualTo":
      return num(left) !== null && num(left)! <= num(right)!;
    case "IsNull":
      return (left === null || left === undefined || left === "") === right;
    default:
      throw new ApexError(`未対応の演算子 ${op}`, false);
  }
}

function startMatches(flow: any, rec: Rec | null): boolean {
  if (!rec) return false;
  const filters = arr(flow.start.filters);
  const it = new Interview(flow, rec, null);
  const results = filters.map((f: any) => compare(rec[f.field], String(f.operator), it.value(f.value)));
  return flow.start.filterLogic === "or" ? results.some(Boolean) : results.every(Boolean);
}

/** Called by the DML layer after a save. */
export function runRecordFlows(sobject: string, event: "Create" | "Update", recs: Rec[], olds: Map<string, Rec> | null) {
  const outer = running.size === 0;
  try {
    for (const [name, flow] of Object.entries(rt.meta.flows)) {
      const st = flow.start;
      if (!st || st.object !== sobject || flow.status !== "Active") continue;
      const type = st.recordTriggerType;
      if (!(type === event || type === "CreateAndUpdate")) continue;
      for (const r of recs) {
        const key = `${name}:${r.Id}`;
        if (running.has(key)) continue;
        const prior = olds?.get(r.Id) ?? null;
        if (!startMatches(flow, r)) continue;
        if (event === "Update" && st.doesRequireRecordChangedToMeetCriteria === "true" && startMatches(flow, prior)) continue;
        running.add(key);
        const it = new Interview(flow, rt.org.get(r.Id)!, prior);
        it.run();
        flowLog.push({ flow: name, recordId: r.Id, path: it.path });
        if (flowLog.length > 200) flowLog.shift();
      }
    }
  } finally {
    if (outer) running = new Set();
  }
}
