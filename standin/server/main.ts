/**
 * The stand-in org's web server (127.0.0.1 only):
 *
 *   /login, /logout                     sign-in for agents (cookie session)
 *   /lightning/*                        the service console (Lightning shell + the project's LWCs)
 *   /s/*                                the customer support site (guest user)
 *   /aura/:Class.:method                @AuraEnabled Apex, as `@salesforce/apex/Class.method` calls it
 *   /ui/*                               UI API for the console shell (records, list views, dashboards…)
 *   /cometd                             server-sent events: Case_Update__e, notifications, presence
 *   /services/oauth2/token              OAuth 2.0 client credentials (the EC site's connected app)
 *   /services/apexrest/inquiries        InquiryRestResource
 *
 *   npm run org:start
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Org, type OrgEvent } from "./org.ts";
import { rt, boot, ApexError } from "./runtime.ts";
import { ROOT } from "./metadata.ts";
import { aura } from "./apex/registry.ts";
import * as C from "./apex/controllers.ts";
import * as ui from "./ui.ts";
import { runDashboard } from "./reports.ts";
import * as SlaMonitorJob from "./apex/SlaMonitorJob.ts";
import { queue as aiQueue, runJob } from "./apex/InquiryAiClassifier.ts";
import { flowLog } from "./flow.ts";

const PORT = Number(process.env.PORT ?? 8008);
const HOST = "127.0.0.1";
const WEB = join(ROOT, "standin/web");
const DIST = join(WEB, "dist");
const SLDS = join(ROOT, "node_modules/@salesforce-ux/design-system/assets");

const org = new Org(process.env.ORG_DB ?? join(ROOT, "var/org.db"));
boot(org);

const guestId = org.one("User", (u) => u.UserType === "Guest")?.Id ?? "";
const sessions = new Map<string, string>();
const tokens = new Map<string, { userId: string; issued: number }>();

// ------------------------------------------------------------------ helpers
const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".ico": "image/x-icon", ".map": "application/json",
};

function send(res: ServerResponse, status: number, body: any, headers: Record<string, string> = {}) {
  const json = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": typeof body === "string" ? "text/html; charset=utf-8" : "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(json);
}

function file(res: ServerResponse, base: string, rel: string, cache = false) {
  const path = normalize(join(base, rel));
  if (!path.startsWith(base) || !existsSync(path) || !statSync(path).isFile()) return send(res, 404, { message: "not found" });
  res.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Cache-Control": cache ? "max-age=3600" : "no-cache" });
  res.end(readFileSync(path));
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new ApexError("リクエストが大きすぎます。");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function json(req: IncomingMessage): Promise<any> {
  const text = await body(req);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApexError("JSON を解析できません。");
  }
}

const cookies = (req: IncomingMessage) =>
  Object.fromEntries((req.headers.cookie ?? "").split(";").map((c) => c.trim().split("=")).filter((p) => p.length === 2)) as Record<string, string>;

function sessionUser(req: IncomingMessage): string | null {
  const sid = cookies(req).sid;
  return sid ? sessions.get(sid) ?? null : null;
}

function checkPassword(user: any, password: string): boolean {
  if (!user?.PasswordHash) return false;
  const [salt, hash] = user.PasswordHash.split(":");
  const got = scryptSync(password, salt, 32);
  return timingSafeEqual(got, Buffer.from(hash, "hex"));
}

/** Runs one request as a user, as one transaction. */
function as<T>(userId: string, fn: () => T): T {
  return rt.as(userId, () => org.transaction(fn));
}

function classAccess(userId: string, cls: string): boolean {
  const assigned = org.where("PermissionSetAssignment", (a) => a.AssigneeId === userId).map((a) => a.PermissionSet);
  return assigned.some((ps) => (rt.meta.permissionSetClasses[ps] ?? []).includes(cls));
}

function fail(res: ServerResponse, e: any) {
  if (e instanceof ApexError) return send(res, 400, { message: e.message });
  console.error(e);
  return send(res, 500, { message: "サーバーでエラーが発生しました。" });
}

// ------------------------------------------------------------------ pages
const page = (title: string, entry: string, bodyClass = "") => `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/_slds/styles/salesforce-lightning-design-system.min.css">
<link rel="stylesheet" href="/assets/${entry}.css">
</head><body class="${bodyClass}"><div id="root"></div><script src="/assets/${entry}.js"></script></body></html>`;

function loginPage(error = "", username = "") {
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>ログイン | 窓口</title>
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/_slds/styles/salesforce-lightning-design-system.min.css">
<link rel="stylesheet" href="/assets/login.css"></head>
<body class="login">
<main class="login-card slds-card">
  <div class="login-brand"><img src="/assets/favicon.svg" alt=""><div><div class="login-name">窓口</div><div class="login-sub">サービスコンソール</div></div></div>
  ${error ? `<div class="slds-notify slds-notify_alert slds-alert_error login-error" role="alert">${error}</div>` : ""}
  <form method="post" action="/login" class="slds-form">
    <div class="slds-form-element slds-m-bottom_small"><label class="slds-form-element__label" for="username">ユーザー名</label>
      <div class="slds-form-element__control"><input class="slds-input" id="username" name="username" autocomplete="username" value="${username.replace(/"/g, "&quot;")}" required></div></div>
    <div class="slds-form-element slds-m-bottom_medium"><label class="slds-form-element__label" for="password">パスワード</label>
      <div class="slds-form-element__control"><input class="slds-input" id="password" name="password" type="password" autocomplete="current-password" required></div></div>
    <button class="slds-button slds-button_brand login-button" type="submit">ログイン</button>
  </form>
  <p class="login-note">サンプル家電株式会社 お客様サポート（デモ用の架空データ）</p>
</main></body></html>`;
}

// ------------------------------------------------------------------ events (SSE)
interface Client {
  res: ServerResponse;
  userId: string | null;
}
const clients = new Set<Client>();

org.subscribe((e: OrgEvent) => {
  for (const c of clients) {
    if (e.channel === "/notifications" && e.payload.UserId !== c.userId) continue;
    if (!c.userId && e.channel !== "/event/Case_Update__e") continue;
    c.res.write(`data: ${JSON.stringify(e)}\n\n`);
  }
});

setInterval(() => {
  for (const c of clients) c.res.write(": ping\n\n");
}, 20_000).unref();

// ------------------------------------------------------------------ jobs
setInterval(() => {
  try {
    rt.as(rt.automatedUserId, () => org.transaction(() => SlaMonitorJob.run(rt.now())));
  } catch (e) {
    console.error("SlaMonitorJob", e);
  }
}, 10_000);

let aiBusy = false;
setInterval(async () => {
  if (aiBusy || aiQueue.length === 0) return;
  aiBusy = true;
  try {
    const id = aiQueue.shift()!;
    await runJob(id);
  } catch (e) {
    console.error("AiClassificationJob", e);
  } finally {
    aiBusy = false;
  }
}, 1_000);

// ------------------------------------------------------------------ routes
async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  const path = url.pathname;
  const method = req.method ?? "GET";

  if (path.startsWith("/_slds/")) return file(res, SLDS, path.slice(7), true);
  if (path.startsWith("/assets/")) return file(res, DIST, path.slice(8));

  // ---- sign-in
  if (path === "/login" && method === "GET") return send(res, 200, loginPage());
  if (path === "/login" && method === "POST") {
    const form = new URLSearchParams(await body(req));
    const username = form.get("username") ?? "";
    const user = org.one("User", (u) => u.Username === username && u.IsActive);
    if (!user || !checkPassword(user, form.get("password") ?? "")) return send(res, 200, loginPage("ユーザー名またはパスワードが正しくありません。", username));
    const sid = randomBytes(24).toString("hex");
    sessions.set(sid, user.Id);
    res.writeHead(302, { Location: "/lightning/page/home", "Set-Cookie": `sid=${sid}; Path=/; HttpOnly; SameSite=Lax` });
    return res.end();
  }
  if (path === "/logout") {
    const sid = cookies(req).sid;
    if (sid) sessions.delete(sid);
    res.writeHead(302, { Location: "/login", "Set-Cookie": "sid=; Path=/; Max-Age=0" });
    return res.end();
  }

  // ---- REST API for the EC site
  if (path === "/services/oauth2/token" && method === "POST") {
    const form = new URLSearchParams(await body(req));
    const app = org.one("ConnectedApp", (a) => a.ClientId === form.get("client_id"));
    if (form.get("grant_type") !== "client_credentials") return send(res, 400, { error: "unsupported_grant_type", error_description: "grant type not supported" });
    const secret = form.get("client_secret") ?? "";
    if (!app || secret.length !== app.ClientSecret.length || !timingSafeEqual(Buffer.from(secret), Buffer.from(app.ClientSecret))) {
      return send(res, 400, { error: "invalid_client", error_description: "invalid client credentials" });
    }
    const token = `00D5g000000mado!${randomBytes(24).toString("base64url")}`;
    tokens.set(token, { userId: app.RunAsUserId, issued: Date.now() });
    return send(res, 200, { access_token: token, instance_url: `http://localhost:${PORT}`, token_type: "Bearer", issued_at: String(Date.now()), scope: "api" });
  }
  if (path.startsWith("/services/apexrest/inquiries")) {
    const auth = req.headers.authorization ?? "";
    const t = auth.startsWith("Bearer ") ? tokens.get(auth.slice(7)) : undefined;
    if (!t) return send(res, 401, [{ errorCode: "INVALID_SESSION_ID", message: "Session expired or invalid" }]);
    const rest = path.slice("/services/apexrest/inquiries".length).replace(/^\//, "");
    try {
      if (method === "POST" && !rest) {
        let payload: any;
        try {
          payload = JSON.parse((await body(req)) || "null");
        } catch {
          payload = null;
        }
        const out = as(t.userId, () => C.restCreate(payload));
        return send(res, out.status, out.body);
      }
      if (method === "GET" && rest) {
        const out = as(t.userId, () => C.restStatus(decodeURIComponent(rest)));
        return send(res, out.status, out.body);
      }
      return send(res, 405, [{ errorCode: "METHOD_NOT_ALLOWED", message: `${method} is not supported` }]);
    } catch (e) {
      return fail(res, e);
    }
  }

  // ---- @AuraEnabled Apex
  if (path.startsWith("/aura/") && method === "POST") {
    const name = decodeURIComponent(path.slice(6));
    const m = aura[name];
    if (!m) return send(res, 404, { message: `Apex メソッド ${name} はありません。` });
    const userId = sessionUser(req) ?? guestId;
    const cls = name.split(".")[0];
    if (!classAccess(userId, cls)) return send(res, 403, { message: `Apex クラス ${cls} へのアクセス権がありません。` });
    try {
      const params = await json(req);
      return send(res, 200, { returnValue: as(userId, () => m.fn(params)) ?? null });
    } catch (e) {
      return fail(res, e);
    }
  }

  // ---- support site
  if (path === "/s" || path.startsWith("/s/")) return send(res, 200, page("サンプル家電 お客様サポート", "site", "site"));

  // ---- events
  if (path === "/cometd") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(": connected\n\n");
    const client = { res, userId: sessionUser(req) };
    clients.add(client);
    req.on("close", () => clients.delete(client));
    return;
  }

  // ---- everything below needs a signed-in user
  const userId = sessionUser(req);
  if (path === "/" ) {
    res.writeHead(302, { Location: userId ? "/lightning/page/home" : "/login" });
    return res.end();
  }
  if (path.startsWith("/lightning")) {
    if (!userId) {
      res.writeHead(302, { Location: "/login" });
      return res.end();
    }
    return send(res, 200, page("窓口 | サービスコンソール", "console", "console"));
  }
  if (!path.startsWith("/ui/")) return send(res, 404, { message: "not found" });
  if (!userId) return send(res, 401, { message: "ログインしてください。" });

  try {
    const q = url.searchParams;
    const parts = path.split("/").filter(Boolean).slice(1);
    const r = (fn: () => any) => send(res, 200, as(userId, fn));
    switch (`${method} ${parts[0]}`) {
      case "GET me":
        return r(() => ui.me());
      case "GET omni":
        return r(() => ui.omni());
      case "POST presence": {
        const b = await json(req);
        return r(() => ui.setPresence(String(b.status)));
      }
      case "GET listviews":
        return r(() => ui.listViews());
      case "GET list":
        return r(() => ui.listView(parts[1]));
      case "GET record":
        return r(() => ui.recordView(parts[1]));
      case "PATCH record": {
        const b = await json(req);
        return r(() => ui.updateRecord(parts[1], b.fields ?? {}));
      }
      case "POST record": {
        const b = await json(req);
        return r(() => ui.createCase(b.fields ?? {}));
      }
      case "GET dashboard":
        return r(() => runDashboard(parts[1], userId));
      case "GET notifications":
        return r(() => ui.notifications());
      case "POST notifications": {
        const b = await json(req);
        return r(() => ui.markRead(b.ids ?? "all"));
      }
      case "GET search":
        return r(() => ui.search(q.get("q") ?? ""));
      case "GET knowledge":
        return r(() => (parts[1] ? ui.knowledgeArticle(parts[1]) : ui.knowledgeList(q.get("q") ?? "")));
      case "GET flowlog":
        return r(() => flowLog.slice(-30).reverse().map((f) => ({ ...f, caseNumber: org.get(f.recordId)?.CaseNumber ?? org.get(f.recordId)?.Name ?? null })));
      default:
        return send(res, 404, { message: "not found" });
    }
  } catch (e) {
    return fail(res, e);
  }
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => fail(res, e));
});
server.listen(PORT, HOST, () => {
  console.log(`窓口 stand-in org: http://localhost:${PORT}/login  (console)  http://localhost:${PORT}/s  (support site)`);
});

const stop = () => {
  server.close();
  for (const c of clients) c.res.end();
  org.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
