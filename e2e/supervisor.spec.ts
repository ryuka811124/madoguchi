import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

test("the supervisor sees team dashboards and can retrain the classifier", async ({ page }) => {
  await login(page, "hayashi");
  await expect(page.locator("[data-id=metric]").first()).toBeVisible();

  await page.goto("/lightning/n/Classifier_Admin");
  const before = (await page.locator("[data-id=active-name]").textContent())!.trim();
  await page.click("[data-id=retrain]");
  await expect(page.locator("[data-id=active-name]")).not.toHaveText(before, { timeout: 40_000 });
});

test("agents cannot open the classifier settings", async ({ page }) => {
  await login(page, "sato");
  await page.goto("/lightning/n/Classifier_Admin");
  await expect(page.locator("[data-id=retrain]")).toHaveCount(0);
});

test("a complaint can be escalated by hand from the record page", async ({ page }) => {
  await login(page, "hayashi");
  await page.fill("[data-id=search]", "田中 一郎");
  await page.locator(".gh-result").first().click();
  await page.waitForURL("**/lightning/r/Case/**");
  await page.click("[data-id=escalate]");
  await page.fill("[data-id=reason]", "お客様から強いご不満");
  await page.click("[data-id=confirm-escalate]");
  await expect(page.locator("[data-id=escalation]")).toContainText("レベル");
});
