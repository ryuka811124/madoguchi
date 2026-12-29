import { Org } from "../server/org.ts";
import { seed } from "../server/seed.ts";
import { rt } from "../server/runtime.ts";
import * as ui from "../server/ui.ts";

export const T0 = new Date("2026-12-30T01:00:00.000Z"); // 10:00 in Tokyo
const MIN = 60_000;

/** A freshly seeded in-memory org with the clock pinned at T0 (move it with `at`). */
export function freshOrg() {
  const org = new Org(null);
  const out = seed(org, { now: T0, escalateInMin: 14 });
  let t = T0.getTime();
  org.clock = () => new Date(t);
  const events: { channel: string; payload: any }[] = [];
  org.subscribe((e) => events.push(e));
  return {
    org,
    users: out.users,
    complaint: out.complaint,
    events,
    at(minutes: number) {
      t = T0.getTime() + minutes * MIN;
    },
    as<T>(key: string, fn: () => T): T {
      return rt.as(out.users[key].Id, fn);
    },
    guest<T>(fn: () => T): T {
      return rt.as(org.one("User", (u) => u.UserType === "Guest")!.Id, fn);
    },
    online(key: string) {
      rt.as(out.users[key].Id, () => ui.setPresence("Available"));
    },
    notificationsOf(key: string) {
      return org.where("Notification", (n) => n.UserId === out.users[key].Id);
    },
  };
}
