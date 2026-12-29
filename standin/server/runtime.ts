/**
 * The running stand-in org: the record store, the metadata and the user the current
 * request runs as (Apex's UserInfo). Requests are handled one at a time, like a
 * transaction, so a module-level "current user" is enough.
 */
import { Org } from "./org.ts";
import { Metadata, metadata } from "./metadata.ts";

export class ApexError extends Error {
  /** AuraHandledException: the message is meant for the user. */
  constructor(message: string, readonly handled = true) {
    super(message);
  }
}

export const rt = {
  org: null as unknown as Org,
  meta: null as unknown as Metadata,
  userId: "",
  /** Automated Process user, for scheduled jobs and async Apex. */
  automatedUserId: "",
  now(): Date {
    return rt.org.now();
  },
  nowIso(): string {
    return rt.org.now().toISOString();
  },
  user() {
    return rt.org.get(rt.userId);
  },
  /** Runs fn as another user (System.runAs / the Automated Process user). */
  as<T>(userId: string, fn: () => T): T {
    const before = rt.userId;
    rt.userId = userId;
    try {
      return fn();
    } finally {
      rt.userId = before;
    }
  },
};

export function boot(org: Org, meta: Metadata = metadata()) {
  rt.org = org;
  rt.meta = meta;
  const auto = org.one("User", (u) => u.Username === "autoproc@madoguchi.example");
  rt.automatedUserId = auto?.Id ?? "";
  rt.userId = rt.automatedUserId;
}
