/**
 * Reads the project's Salesforce metadata (force-app/main/default) so the stand-in org
 * behaves the way the files say: field labels and picklists, custom metadata records,
 * queues, skills, notification types, the entitlement process, flows, reports,
 * dashboards and list views. Nothing here is copied by hand from the metadata.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { XMLParser } from "fast-xml-parser";

export const ROOT = join(import.meta.dirname, "../..");
export const META = join(ROOT, "force-app/main/default");

const ALWAYS_ARRAY = new Set([
  "customValue", "standardValue", "values", "milestones", "milestoneCriteriaFilterItems", "actionCalls", "assignments",
  "assignmentItems", "decisions", "rules", "conditions", "inputParameters", "inputAssignments", "recordLookups", "recordUpdates",
  "filters", "queriedFields", "textTemplates", "variables", "columns", "criteriaItems", "groupingsDown", "dashboardGridComponents",
  "labels", "fieldPermissions", "classAccesses", "customPermissions", "objectPermissions",
  "flexiPageRegions", "itemInstances", "componentInstanceProperties", "fields", "layoutSections", "layoutColumns", "layoutItems", "channels",
]);

export const xml = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name, jpath) => ALWAYS_ARRAY.has(name) || String(jpath).endsWith("valueSetDefinition.value"),
});

export function readXml(path: string): any {
  const doc = xml.parse(readFileSync(path, "utf8"));
  const key = Object.keys(doc).find((k) => k !== "?xml")!;
  return doc[key];
}

const files = (dir: string, suffix: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(suffix)).sort().map((f) => join(dir, f)) : [];

export interface PicklistValue {
  value: string;
  label: string;
}

export interface FieldMeta {
  name: string;
  label: string;
  type: string;
  picklist?: PicklistValue[];
  formula?: string;
  referenceTo?: string;
  trackHistory?: boolean;
}

/** Standard Case fields the stand-in knows about (their metadata is part of the platform, not the project). */
const STANDARD_CASE_FIELDS: FieldMeta[] = [
  { name: "CaseNumber", label: "ケース番号", type: "AutoNumber" },
  { name: "Subject", label: "件名", type: "Text" },
  { name: "Description", label: "説明", type: "LongTextArea" },
  { name: "Status", label: "状況", type: "Picklist", trackHistory: true },
  { name: "Priority", label: "優先度", type: "Picklist", trackHistory: true },
  { name: "Origin", label: "受付チャネル", type: "Picklist" },
  { name: "OwnerId", label: "所有者", type: "Lookup", referenceTo: "User", trackHistory: true },
  { name: "ContactId", label: "取引先責任者", type: "Lookup", referenceTo: "Contact" },
  { name: "AccountId", label: "取引先", type: "Lookup", referenceTo: "Account" },
  { name: "SuppliedName", label: "お名前（Web）", type: "Text" },
  { name: "SuppliedEmail", label: "メール（Web）", type: "Email" },
  { name: "SuppliedPhone", label: "電話（Web）", type: "Phone" },
  { name: "IsEscalated", label: "エスカレーション済み", type: "Checkbox" },
  { name: "IsClosed", label: "完了", type: "Checkbox" },
  { name: "ClosedDate", label: "完了日時", type: "DateTime" },
  { name: "CreatedDate", label: "作成日時", type: "DateTime" },
  { name: "EntitlementId", label: "サポート契約", type: "Lookup", referenceTo: "Entitlement" },
];

const STANDARD_VALUE_SET: Record<string, string> = { Status: "CaseStatus", Priority: "CasePriority", Origin: "CaseOrigin" };

export class Metadata {
  globalValueSets: Record<string, PicklistValue[]> = {};
  standardValueSets: Record<string, (PicklistValue & { closed?: boolean })[]> = {};
  fields: Record<string, Record<string, FieldMeta>> = {};
  objects: Record<string, { label: string; plural: string }> = {};
  customMetadata: Record<string, Record<string, Record<string, any>>> = {};
  queues: { developerName: string; name: string }[] = [];
  skills: { developerName: string; label: string }[] = [];
  notificationTypes: { developerName: string; label: string }[] = [];
  milestoneTypes: { name: string; description: string }[] = [];
  entitlementProcess: any;
  flows: Record<string, any> = {};
  reports: Record<string, any> = {};
  dashboards: Record<string, any> = {};
  listViews: Record<string, any> = {};
  labels: Record<string, string> = {};
  apexClasses: string[] = [];
  /** Permission set → enabled custom permissions / Apex classes it grants. */
  permissionSetCustomPermissions: Record<string, string[]> = {};
  permissionSetClasses: Record<string, string[]> = {};
  permissionSetLabels: Record<string, string> = {};
  /** Lightning record pages by sObject: regions → components (name, properties). */
  recordPages: Record<string, { label: string; regions: Record<string, { name: string; properties: Record<string, string> }[]> }> = {};
  compactLayouts: Record<string, string[]> = {};
  /** Page layouts by sObject: sections of two columns of fields. */
  layouts: Record<string, { label: string; columns: { field: string; behavior: string }[][] }[]> = {};
  presenceStatuses: { developerName: string; label: string }[] = [];

  constructor(root = META) {
    for (const f of files(join(root, "globalValueSets"), ".globalValueSet-meta.xml")) {
      const gv = readXml(f);
      this.globalValueSets[basename(f).split(".")[0]] = gv.customValue.map((v: any) => ({ value: v.fullName, label: v.label }));
    }
    for (const f of files(join(root, "standardValueSets"), ".standardValueSet-meta.xml")) {
      const sv = readXml(f);
      this.standardValueSets[basename(f).split(".")[0]] = sv.standardValue.map((v: any) => ({ value: v.fullName, label: v.label, closed: v.closed === "true" }));
    }
    this.fields.Case = {};
    for (const fm of STANDARD_CASE_FIELDS) {
      const vs = STANDARD_VALUE_SET[fm.name];
      this.fields.Case[fm.name] = vs ? { ...fm, picklist: this.standardValueSets[vs] } : fm;
    }
    const objDir = join(root, "objects");
    for (const obj of existsSync(objDir) ? readdirSync(objDir) : []) {
      const objFile = join(objDir, obj, `${obj}.object-meta.xml`);
      if (existsSync(objFile)) {
        const o = readXml(objFile);
        this.objects[obj] = { label: o.label, plural: o.pluralLabel };
      }
      this.fields[obj] ??= {};
      for (const f of files(join(objDir, obj, "fields"), ".field-meta.xml")) {
        const d = readXml(f);
        const fm: FieldMeta = { name: d.fullName, label: d.label, type: d.type, formula: d.formula, referenceTo: d.referenceTo, trackHistory: d.trackHistory === "true" };
        if (d.valueSet?.valueSetName) fm.picklist = this.globalValueSets[d.valueSet.valueSetName];
        else if (d.valueSet?.valueSetDefinition) fm.picklist = d.valueSet.valueSetDefinition.value.map((v: any) => ({ value: v.fullName, label: v.label }));
        this.fields[obj][fm.name] = fm;
      }
      for (const f of files(join(objDir, obj, "listViews"), ".listView-meta.xml")) this.listViews[basename(f).split(".")[0]] = readXml(f);
      const compact = files(join(objDir, obj, "compactLayouts"), ".compactLayout-meta.xml")[0];
      if (compact) this.compactLayouts[obj] = readXml(compact).fields;
    }
    for (const f of files(join(root, "customMetadata"), ".md-meta.xml")) {
      const [type, dev] = basename(f).replace(".md-meta.xml", "").split(".");
      const d = readXml(f);
      const rec: Record<string, any> = { DeveloperName: dev, MasterLabel: d.label };
      for (const v of d.values ?? []) {
        const raw = typeof v.value === "object" ? "" : (v.value ?? "");
        rec[v.field] = /^-?\d+(\.\d+)?$/.test(raw) && !v.field.startsWith("Keyword") ? Number(raw) : raw;
      }
      (this.customMetadata[`${type}__mdt`] ??= {})[dev] = rec;
    }
    for (const f of files(join(root, "queues"), ".queue-meta.xml")) this.queues.push({ developerName: basename(f).split(".")[0], name: readXml(f).name });
    for (const f of files(join(root, "skills"), ".skill-meta.xml")) this.skills.push({ developerName: basename(f).split(".")[0], label: readXml(f).label });
    for (const f of files(join(root, "notificationtypes"), ".notiftype-meta.xml")) {
      const n = readXml(f);
      this.notificationTypes.push({ developerName: n.customNotifTypeName, label: n.masterLabel });
    }
    for (const f of files(join(root, "milestoneTypes"), ".milestoneType-meta.xml")) this.milestoneTypes.push({ name: basename(f).split(".")[0], description: readXml(f).description });
    const ep = files(join(root, "entitlementProcesses"), ".entitlementProcess-meta.xml")[0];
    this.entitlementProcess = ep ? readXml(ep) : null;
    for (const f of files(join(root, "flows"), ".flow-meta.xml")) this.flows[basename(f).split(".")[0]] = readXml(f);
    const reportDir = join(root, "reports");
    for (const folder of existsSync(reportDir) ? readdirSync(reportDir).filter((d) => !d.includes(".")) : []) {
      for (const f of files(join(reportDir, folder), ".report-meta.xml")) this.reports[`${folder}/${basename(f).split(".")[0]}`] = readXml(f);
    }
    const dashDir = join(root, "dashboards");
    for (const folder of existsSync(dashDir) ? readdirSync(dashDir).filter((d) => !d.includes(".")) : []) {
      for (const f of files(join(dashDir, folder), ".dashboard-meta.xml")) this.dashboards[basename(f).split(".")[0]] = readXml(f);
    }
    for (const f of files(join(root, "flexipages"), ".flexipage-meta.xml")) {
      const fp = readXml(f);
      if (fp.type !== "RecordPage") continue;
      const regions: Record<string, { name: string; properties: Record<string, string> }[]> = {};
      for (const r of fp.flexiPageRegions) {
        regions[r.name] = (r.itemInstances ?? []).map((i: any) => ({
          name: i.componentInstance.componentName,
          properties: Object.fromEntries((i.componentInstance.componentInstanceProperties ?? []).map((p: any) => [p.name, p.value])),
        }));
      }
      this.recordPages[fp.sobjectType] = { label: fp.masterLabel, regions };
    }
    for (const f of files(join(root, "layouts"), ".layout-meta.xml")) {
      const obj = basename(f).split("-")[0];
      this.layouts[obj] = readXml(f).layoutSections.map((s: any) => ({
        label: s.label,
        columns: s.layoutColumns.map((c: any) => (c.layoutItems ?? []).map((i: any) => ({ field: i.field, behavior: i.behavior }))),
      }));
    }
    for (const f of files(join(root, "servicePresenceStatuses"), ".servicePresenceStatus-meta.xml")) {
      this.presenceStatuses.push({ developerName: basename(f).split(".")[0], label: readXml(f).label });
    }
    const labels = join(root, "labels/CustomLabels.labels-meta.xml");
    if (existsSync(labels)) for (const l of readXml(labels).labels) this.labels[l.fullName] = l.value;
    this.apexClasses = files(join(root, "classes"), ".cls").map((f) => basename(f, ".cls"));
    for (const f of files(join(root, "permissionsets"), ".permissionset-meta.xml")) {
      const ps = readXml(f);
      const name = basename(f).split(".")[0];
      this.permissionSetLabels[name] = ps.label;
      this.permissionSetCustomPermissions[name] = (ps.customPermissions ?? []).filter((c: any) => c.enabled === "true").map((c: any) => c.name);
      this.permissionSetClasses[name] = (ps.classAccesses ?? []).filter((c: any) => c.enabled === "true").map((c: any) => c.apexClass);
    }
  }

  picklist(obj: string, field: string): PicklistValue[] {
    return this.fields[obj]?.[field]?.picklist ?? [];
  }

  label(obj: string, field: string, value: unknown): string {
    if (value === null || value === undefined || value === "") return "";
    const p = this.picklist(obj, field).find((v) => v.value === value);
    return p ? p.label : String(value);
  }

  fieldLabel(obj: string, field: string): string {
    return this.fields[obj]?.[field]?.label ?? field;
  }

  /** Category API names in picklist order (what Case.Category__c.getDescribe() returns). */
  categories(): string[] {
    return this.picklist("Case", "Category__c").map((v) => v.value);
  }
}

let cached: Metadata | null = null;
export const metadata = () => (cached ??= new Metadata());
