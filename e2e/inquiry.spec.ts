import { expect, test } from "@playwright/test";
import { login, phone } from "./helpers.ts";

test("an inquiry from the support site is routed, answered and visible to the customer", async ({ page, browser }) => {
  await login(page, "sato");

  // 佐藤 goes online in Omni-Channel.
  await page.click("[data-id=omni]");
  await page.click("[data-status=Available]");
  await expect(page.locator("[data-id=omni]")).toContainText("対応可能");

  // The customer writes in from a phone; articles are suggested while typing.
  const site = await phone(browser);
  await site.goto("/s");
  await site.fill("[data-field=subject]", "ロボット掃除機の電源が入らない");
  await site.fill("[data-field=description]", "昨日まで使えていたロボット掃除機 RV-20 の電源が入らなくなりました。充電台に置いてもランプが点きません。");
  await expect(site.locator("[data-id=hints]")).toBeVisible();
  await site.fill("[data-field=product]", "RV-20");
  await site.fill("[data-field=name]", "山本 さくら");
  await site.fill("[data-field=email]", "sakura@mail.example");
  await site.click("[data-id=submit]");
  const caseNumber = (await site.locator("[data-id=case-number]").textContent())!.trim();
  expect(caseNumber).toMatch(/^\d{8}$/);

  // It is classified and assigned to 佐藤, who is notified.
  await expect(page.locator("[data-id=unread]")).toBeVisible();
  await page.click("[data-id=bell]");
  await page.locator("[data-id=notifications] button.nt-item, [data-id=notifications] li button").filter({ hasText: caseNumber }).first().click();
  await page.waitForURL("**/lightning/r/Case/**");
  await expect(page.locator("[data-id=category]")).toContainText("製品の不具合");
  await expect(page.locator("[data-id=owner]")).toContainText("佐藤");
  await expect(page.locator("[data-milestone=First_Response]")).toContainText("残り");

  // A knowledge article goes into the reply, which completes the first-response milestone.
  await page.locator(".kn-item button.slds-button_brand").first().click();
  await expect(page.locator("[data-id=body]")).not.toHaveValue("");
  await page.click("[data-id=send]");
  await expect(page.locator("[data-milestone=First_Response]")).toContainText("期限内に完了");

  // The customer sees the reply on the status page.
  await site.click("[data-id=status-link]");
  await expect(site.locator("[data-id=status]")).toBeVisible();
  await expect(site.locator(".st-thread")).toContainText("充電台と本体の金属端子");
});

test("the REST API takes inquiries with an OAuth token", async ({ request }) => {
  const { readFileSync } = await import("node:fs");
  const app = JSON.parse(readFileSync("var/e2e/connected-app.json", "utf8"));
  const token = await request.post("/services/oauth2/token", {
    form: { grant_type: "client_credentials", client_id: app.client_id, client_secret: app.client_secret },
  });
  expect(token.ok()).toBeTruthy();
  const { access_token } = await token.json();

  const created = await request.post("/services/apexrest/inquiries", {
    headers: { Authorization: `Bearer ${access_token}` },
    data: {
      name: "高橋 誠",
      email: "makoto@mail.example",
      orderNumber: "A-51172",
      subject: "同じ注文で二重に請求されています",
      description: "クレジットカードの請求が2回計上されています。返金をお願いします。",
    },
  });
  expect(created.status()).toBe(201);
  const body = await created.json();
  expect(body.category).toBe("Billing");

  const bad = await request.post("/services/apexrest/inquiries", { headers: { Authorization: "Bearer nope" }, data: {} });
  expect(bad.status()).toBe(401);
});
