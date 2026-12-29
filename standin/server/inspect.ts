/** Prints a summary of var/org.db: open cases, owners, SLA states (a developer aid). */
import { Org } from "./org.ts";
import { boot, rt } from "./runtime.ts";
import { ROOT } from "./metadata.ts";
import { join } from "node:path";

boot(new Org(join(ROOT, "var/org.db")));
const o = rt.org;
const name = (id: string) => o.get(id)?.Name ?? o.get(id)?.DeveloperName ?? id;
for (const c of o.where("Case", (c) => !c.IsClosed)) {
  console.log(c.CaseNumber, c.Status, c.Priority, c.Category__c, c.Classification_Confidence__c, c.SLA_Status__c, name(c.OwnerId), (c.Subject ?? "").slice(0, 28));
}
console.log("milestones", o.all("CaseMilestone").length, "surveys", o.all("Survey_Response__c").length, "emails", o.all("EmailMessage").length);
console.log("models", o.all("Classifier_Model__c").map((m) => [m.Name, m.Trained_Cases__c, m.Accuracy__c, m.Is_Active__c]));
console.log("presence", o.all("UserServicePresence").map((p) => [name(p.UserId), p.StatusDeveloperName]));
console.log("notifications", o.all("Notification").length);
