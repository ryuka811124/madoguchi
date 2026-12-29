/**
 * Runs the project's reports and dashboards (force-app/main/default/reports, dashboards) on the
 * stand-in org: report type CaseList, scope user/organization, filter criteria, the time
 * frame filter, groupings and aggregates. A LoggedInUser dashboard runs its reports as the
 * person viewing it, as a dynamic dashboard does in Salesforce.
 */
import { rt } from "./runtime.ts";
import type { Rec } from "./org.ts";

/** Report column → Case field (standard columns use the report type's names). */
const STANDARD_COLUMNS: Record<string, string> = {
  CASE_NUMBER: "CaseNumber", SUBJECT: "Subject", OWNER: "OwnerId", PRIORITY: "Priority", STATUS: "Status", ORIGIN: "Origin",
  CREATED_DATE: "CreatedDate", CLOSED_DATE: "ClosedDate", CLOSED: "IsClosed", ESCALATION_STATE: "IsEscalated",
};

export function fieldOf(column: string): string {
  if (STANDARD_COLUMNS[column]) return STANDARD_COLUMNS[column];
  return column.startsWith("Case.") ? column.slice(5) : column;
}

const DAY = 86_400_000;

/** Start of the window for the time frame intervals the project uses. */
function intervalStart(interval: string, now: Date): Date | null {
  const m = /^INTERVAL_LAST(\d+)$/.exec(interval);
  if (m) {
    const d = new Date(now.getTime() - Number(m[1]) * DAY);
    return d;
  }
  if (interval === "INTERVAL_TODAY") return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return null;
}

function matches(c: Rec, item: any): boolean {
  const field = fieldOf(item.column);
  const raw = c[field];
  const value = Array.isArray(item.value) ? item.value[0] : item.value;
  const want = value === undefined || value === "" ? null : String(value);
  const have = raw === null || raw === undefined || raw === "" ? null : String(raw);
  switch (item.operator) {
    case "equals":
      return have === want;
    case "notEqual":
      return have !== want;
    case "greaterThan":
      return have !== null && want !== null && Number(have) > Number(want);
    case "lessThan":
      return have !== null && want !== null && Number(have) < Number(want);
    case "contains":
      return have !== null && want !== null && have.includes(want);
    default:
      throw new Error(`report operator not supported: ${item.operator}`);
  }
}

export interface ReportResult {
  name: string;
  label: string;
  rows: Rec[];
  rowCount: number;
  groups: { key: string; label: string; count: number }[];
  aggregates: Record<string, number | null>;
}

export function runReport(fullName: string, runningUserId: string = rt.userId): ReportResult {
  const report = rt.meta.reports[fullName];
  if (!report) throw new Error(`no such report: ${fullName}`);
  if (report.reportType !== "CaseList") throw new Error(`report type not supported: ${report.reportType}`);
  const now = rt.now();
  let rows = rt.org.all("Case");
  if (report.scope === "user") rows = rows.filter((c) => c.OwnerId === runningUserId);
  for (const item of report.filter?.criteriaItems ?? []) rows = rows.filter((c) => matches(c, item));
  const tf = report.timeFrameFilter;
  if (tf) {
    const start = intervalStart(tf.interval, now);
    const field = fieldOf(tf.dateColumn);
    if (start) rows = rows.filter((c) => c[field] && new Date(c[field]) >= start && new Date(c[field]) <= now);
  }
  const aggregates: Record<string, number | null> = {};
  for (const col of report.columns ?? []) {
    if (!col.aggregateTypes) continue;
    const field = fieldOf(col.field);
    const values = rows.map((c) => c[field]).filter((v) => v !== null && v !== undefined).map(Number);
    const types = Array.isArray(col.aggregateTypes) ? col.aggregateTypes : [col.aggregateTypes];
    for (const t of types) {
      const key = `${t}:${col.field}`;
      if (t === "Average") aggregates[key] = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
      else if (t === "Sum") aggregates[key] = values.reduce((a, b) => a + b, 0);
      else if (t === "Maximum") aggregates[key] = values.length ? Math.max(...values) : null;
      else if (t === "Minimum") aggregates[key] = values.length ? Math.min(...values) : null;
    }
  }
  const groups: ReportResult["groups"] = [];
  const grouping = report.groupingsDown?.[0];
  if (grouping) {
    const field = fieldOf(grouping.field);
    const order = rt.meta.picklist("Case", field).map((v) => v.value);
    const counts = new Map<string, number>();
    for (const c of rows) counts.set(c[field] ?? "", (counts.get(c[field] ?? "") ?? 0) + 1);
    const keys = [...counts.keys()].sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    if (grouping.sortOrder === "Desc") keys.reverse();
    for (const k of keys) groups.push({ key: k, label: k ? rt.meta.label("Case", field, k) : "（未分類）", count: counts.get(k)! });
  }
  return { name: fullName, label: report.name, rows, rowCount: rows.length, groups, aggregates };
}

export interface DashboardComponent {
  type: string;
  title: string;
  report: string;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  value?: number | null;
  groups?: { key: string; label: string; count: number }[];
  gauge?: { min: number; max: number; break1: number; break2: number; low: string; mid: string; high: string; decimals: number };
}

const num = (v: any) => (v === undefined || v === null || v === "" ? 0 : Number(v));

export function runDashboard(name: string, viewerId: string = rt.userId) {
  const d = rt.meta.dashboards[name];
  if (!d) throw new Error(`no such dashboard: ${name}`);
  const runAs = d.dashboardType === "LoggedInUser" ? viewerId : rt.userId;
  const components: DashboardComponent[] = [];
  for (const g of d.dashboardGridLayout.dashboardGridComponents) {
    const dc = g.dashboardComponent;
    const result = runReport(dc.report, runAs);
    const comp: DashboardComponent = {
      type: dc.componentType, title: dc.title, report: dc.report,
      col: num(g.columnIndex), row: num(g.rowIndex), colSpan: num(g.colSpan), rowSpan: num(g.rowSpan),
    };
    const summary = dc.chartSummary;
    const metricOf = () => (summary?.column === "RowCount" || !summary ? result.rowCount : result.aggregates[`${summary.aggregate}:${summary.column}`] ?? null);
    if (dc.componentType === "Metric") comp.value = metricOf();
    else if (dc.componentType === "Bar" || dc.componentType === "Donut" || dc.componentType === "Column") comp.groups = result.groups;
    else if (dc.componentType === "Gauge") {
      comp.value = metricOf();
      comp.gauge = {
        min: num(dc.gaugeMin), max: num(dc.gaugeMax), break1: num(dc.indicatorBreakpoint1), break2: num(dc.indicatorBreakpoint2),
        low: dc.indicatorLowColor, mid: dc.indicatorMiddleColor, high: dc.indicatorHighColor, decimals: num(dc.decimalPrecision),
      };
    }
    components.push(comp);
  }
  return { name, title: d.title, description: d.description, columns: num(d.dashboardGridLayout.numberOfColumns), rowHeight: num(d.dashboardGridLayout.rowHeight), components, runAs };
}

/** List views (objects/Case/listViews): filter scope, filters and columns. */
const LISTVIEW_COLUMNS: Record<string, string> = {
  "CASES.CASE_NUMBER": "CaseNumber", "CASES.SUBJECT": "Subject", "CASES.PRIORITY": "Priority", "CASES.STATUS": "Status",
  "CORE.USERS.ALIAS": "OwnerId", "CASES.CREATED_DATE_DATE_ONLY": "CreatedDate", "CASES.CLOSED": "IsClosed", "CASES.ORIGIN": "Origin",
  "CASES.CLOSED_DATE": "ClosedDate",
};

export function listViewField(column: string): string {
  return LISTVIEW_COLUMNS[column] ?? column;
}

function lvMatches(c: Rec, f: any): boolean {
  const field = listViewField(f.field);
  const value = Array.isArray(f.value) ? f.value[0] : f.value;
  let have: any = c[field];
  if (typeof have === "boolean") have = have ? "1" : "0";
  have = have === null || have === undefined ? "" : String(have);
  const want = value === undefined ? "" : String(value);
  switch (f.operation) {
    case "equals":
      return have === want;
    case "notEqual":
      return have !== want;
    case "greaterThan":
      return have !== "" && Number(have) > Number(want);
    case "lessThan":
      return have !== "" && Number(have) < Number(want);
    default:
      throw new Error(`list view operation not supported: ${f.operation}`);
  }
}

export function runListView(name: string, userId: string = rt.userId) {
  const lv = rt.meta.listViews[name];
  if (!lv) throw new Error(`no such list view: ${name}`);
  let rows = rt.org.all("Case");
  if (lv.filterScope === "Mine") rows = rows.filter((c) => c.OwnerId === userId);
  if (lv.filterScope === "Queue") {
    const q = rt.org.one("Group", (g) => g.Type === "Queue" && g.DeveloperName === lv.queue);
    rows = rows.filter((c) => c.OwnerId === q?.Id);
  }
  for (const f of lv.filters ?? []) rows = rows.filter((c) => lvMatches(c, f));
  const columns = (Array.isArray(lv.columns) ? lv.columns : [lv.columns]).map((col: string) => listViewField(col));
  const closedFirst = lv.fullName === "Recently_Closed";
  rows.sort((a, b) => (closedFirst ? String(b.ClosedDate).localeCompare(String(a.ClosedDate)) : String(b.CreatedDate).localeCompare(String(a.CreatedDate))));
  return { name, label: lv.label, columns, rows: closedFirst ? rows.slice(0, 50) : rows };
}
