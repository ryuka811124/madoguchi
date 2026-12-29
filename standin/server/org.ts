/**
 * The stand-in org's record store: every record lives in memory and is written through to
 * a SQLite file (var/org.db) with node:sqlite. Ids look like Salesforce's 18-character ids
 * (key prefix + counter + case-safe checksum).
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Rec = { Id: string; [field: string]: any };

export const KEY_PREFIX: Record<string, string> = {
  Account: "001", Contact: "003", User: "005", Group: "00G", GroupMember: "011", Task: "00T", CaseComment: "00a",
  EmailMessage: "02s", CaseHistory: "017", Case: "500", Entitlement: "550", MilestoneType: "557", CaseMilestone: "5lc",
  Knowledge__kav: "ka0", KnowledgeArticle: "kA0", CaseArticle: "4a0", PermissionSetAssignment: "0Pa", Session: "0Ak", Skill: "0C5", ServiceResource: "0Hn", ServiceResourceSkill: "0Sm",
  UserServicePresence: "0Hm", CustomNotificationType: "0ML", Notification: "0Nn", Survey_Response__c: "a01",
  Classifier_Model__c: "a02", ConnectedApp: "0H4", AsyncApexJob: "707", Inquiry_Ai_Settings__c: "a03",
};

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SUFFIX = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";

/** The 3-character suffix that makes a 15-character id case-insensitive (Salesforce's algorithm). */
export function idSuffix(id15: string): string {
  let out = "";
  for (let chunk = 0; chunk < 3; chunk++) {
    let bits = 0;
    for (let i = 0; i < 5; i++) {
      const c = id15.charAt(chunk * 5 + i);
      if (c >= "A" && c <= "Z") bits |= 1 << i;
    }
    out += SUFFIX.charAt(bits);
  }
  return out;
}

export function makeId(sobject: string, n: number): string {
  const prefix = KEY_PREFIX[sobject] ?? "a0Z";
  let body = "";
  let v = n;
  for (let i = 0; i < 7; i++) {
    body = CHARS[v % 62] + body;
    v = Math.floor(v / 62);
  }
  const id15 = `${prefix}5g000${body}`.slice(0, 15);
  return id15 + idSuffix(id15);
}

export const typeOfId = (id: string | null | undefined): string | null => {
  if (!id) return null;
  const p = id.slice(0, 3);
  return Object.keys(KEY_PREFIX).find((k) => KEY_PREFIX[k] === p) ?? null;
};

export interface OrgEvent {
  channel: string;
  payload: Record<string, any>;
}

export class Org {
  private tables = new Map<string, Map<string, Rec>>();
  private counters = new Map<string, number>();
  private db: DatabaseSync | null;
  private listeners = new Set<(e: OrgEvent) => void>();
  private pending: OrgEvent[] | null = null;
  private depth = 0;
  /** Lets tests and the demo seed pin the clock; null = real time. */
  clock: (() => Date) | null = null;

  constructor(path: string | null) {
    if (path) {
      mkdirSync(dirname(path), { recursive: true });
      this.db = new DatabaseSync(path);
      this.db.exec("CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, sobject TEXT NOT NULL, data TEXT NOT NULL)");
      this.db.exec("CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, n INTEGER NOT NULL)");
      for (const row of this.db.prepare("SELECT sobject, data FROM records").all() as { sobject: string; data: string }[]) {
        this.table(row.sobject).set(JSON.parse(row.data).Id, JSON.parse(row.data));
      }
      for (const row of this.db.prepare("SELECT name, n FROM counters").all() as { name: string; n: number }[]) this.counters.set(row.name, row.n);
    } else {
      this.db = null;
    }
  }

  now(): Date {
    return this.clock ? this.clock() : new Date();
  }

  table(sobject: string): Map<string, Rec> {
    let t = this.tables.get(sobject);
    if (!t) {
      t = new Map();
      this.tables.set(sobject, t);
    }
    return t;
  }

  next(name: string): number {
    const n = (this.counters.get(name) ?? 0) + 1;
    this.counters.set(name, n);
    this.db?.prepare("INSERT INTO counters (name, n) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET n = excluded.n").run(name, n);
    return n;
  }

  newId(sobject: string): string {
    return makeId(sobject, this.next(`id:${sobject}`) + 1000);
  }

  get(id: string | null | undefined): Rec | undefined {
    if (!id) return undefined;
    const t = typeOfId(id);
    return t ? this.tables.get(t)?.get(id) : undefined;
  }

  all(sobject: string): Rec[] {
    return [...this.table(sobject).values()];
  }

  where(sobject: string, pred: (r: Rec) => boolean): Rec[] {
    return this.all(sobject).filter(pred);
  }

  one(sobject: string, pred: (r: Rec) => boolean): Rec | undefined {
    for (const r of this.table(sobject).values()) if (pred(r)) return r;
    return undefined;
  }

  /** Raw write (no triggers): used by the DML layer and the seed. */
  put(sobject: string, rec: Rec) {
    this.table(sobject).set(rec.Id, rec);
    this.db?.prepare("INSERT INTO records (id, sobject, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(rec.Id, sobject, JSON.stringify(rec));
  }

  remove(sobject: string, id: string) {
    this.table(sobject).delete(id);
    this.db?.prepare("DELETE FROM records WHERE id = ?").run(id);
  }

  /** Runs fn as one transaction: events published inside are delivered after it ends (PublishAfterCommit). */
  transaction<T>(fn: () => T): T {
    const outer = this.depth === 0;
    if (outer) {
      this.pending = [];
      this.db?.exec("BEGIN");
    }
    this.depth++;
    try {
      const result = fn();
      this.depth--;
      if (outer) {
        this.db?.exec("COMMIT");
        const events = this.pending ?? [];
        this.pending = null;
        for (const e of events) for (const l of this.listeners) l(e);
      }
      return result;
    } catch (err) {
      this.depth--;
      if (outer) {
        this.db?.exec("ROLLBACK");
        this.pending = null;
        this.reload();
      }
      throw err;
    }
  }

  /** After a rollback, the in-memory copy is rebuilt from the database. */
  private reload() {
    if (!this.db) return;
    this.tables.clear();
    for (const row of this.db.prepare("SELECT sobject, data FROM records").all() as { sobject: string; data: string }[]) {
      this.table(row.sobject).set(JSON.parse(row.data).Id, JSON.parse(row.data));
    }
  }

  publish(channel: string, payload: Record<string, any>) {
    const e = { channel, payload };
    if (this.pending) this.pending.push(e);
    else for (const l of this.listeners) l(e);
  }

  subscribe(fn: (e: OrgEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Writes the whole in-memory org to a new SQLite file in one transaction (used by the seed). */
  persist(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, sobject TEXT NOT NULL, data TEXT NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, n INTEGER NOT NULL)");
    db.exec("BEGIN");
    const rec = db.prepare("INSERT INTO records (id, sobject, data) VALUES (?, ?, ?)");
    for (const [sobject, t] of this.tables) for (const r of t.values()) rec.run(r.Id, sobject, JSON.stringify(r));
    const ctr = db.prepare("INSERT INTO counters (name, n) VALUES (?, ?)");
    for (const [name, n] of this.counters) ctr.run(name, n);
    db.exec("COMMIT");
    db.close();
  }

  close() {
    this.db?.close();
  }
}
