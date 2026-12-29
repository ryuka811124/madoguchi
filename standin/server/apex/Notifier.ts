/**
 * Mirror of Notifier.cls / the customNotificationAction: the stand-in keeps notifications as
 * records and pushes them to the bell of every recipient's open console. A queue or group
 * recipient means each of its members.
 */
import { rt } from "../runtime.ts";

export function recipientsOf(ids: Set<string>): string[] {
  const users = new Set<string>();
  for (const id of ids) {
    if (id.startsWith("005")) users.add(id);
    else if (id.startsWith("00G")) for (const m of rt.org.where("GroupMember", (gm) => gm.GroupId === id)) users.add(m.UserOrGroupId);
  }
  return [...users];
}

export function send(typeName: string, recipientIds: Set<string>, title: string, body: string, targetId: string | null) {
  const type = rt.org.one("CustomNotificationType", (t) => t.DeveloperName === typeName);
  if (!type || recipientIds.size === 0) return;
  for (const userId of recipientsOf(recipientIds)) {
    const n = { Id: rt.org.newId("Notification"), TypeId: type.Id, TypeName: typeName, UserId: userId, Title: title, Body: body, TargetId: targetId, IsRead: false, CreatedDate: rt.nowIso() };
    rt.org.put("Notification", n);
    rt.org.publish("/notifications", n);
  }
}
