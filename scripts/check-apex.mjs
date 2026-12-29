// Semantic check of every Apex class and trigger, offline, with apex-ls (Apex Dev Tools).
// It knows the standard objects and reads this project's custom objects and fields, so it
// reports unknown fields, types and methods — what a deploy would reject — without an org.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const java = process.env.JAVA ?? join(homedir(), ".local/opt/jdk21/bin/java");
const cpFile = process.env.APEX_LS_CLASSPATH ?? join(homedir(), ".local/opt/apex-ls.classpath");
if (!existsSync(java) || !existsSync(cpFile)) {
  console.error("apex-ls needs Java 21 and its classpath (see README › Checking the Apex code).");
  process.exit(2);
}
const args = ["-cp", readFileSync(cpFile, "utf8").trim(), "io.github.apexdevtools.apexls.CheckForIssues", "-n", "-w", ".", "-d", "warnings"];
let out = "";
try {
  out = execFileSync(java, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} catch (e) {
  out = (e.stdout ?? "") + (e.stderr ?? "");
}
const lines = out.split("\n").filter((l) => l.trim());
const issues = lines.filter((l) => !l.startsWith("/"));
if (issues.length) {
  console.log(lines.join("\n"));
  console.log(`\napex-ls: ${issues.length} issue(s)`);
  process.exit(1);
}
const classes = execFileSync("sh", ["-c", "ls force-app/main/default/classes/*.cls force-app/main/default/triggers/*.trigger | wc -l"], { encoding: "utf8" }).trim();
console.log(`apex-ls: ${classes} Apex files checked, no issues`);
