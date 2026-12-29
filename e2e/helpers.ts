import type { Browser, Page } from "@playwright/test";

export const PASSWORD = "madoguchi-demo";

export async function login(page: Page, user: string): Promise<void> {
  await page.goto("/login");
  await page.fill("#username", `${user}@madoguchi.example`);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL("**/lightning/page/home");
}

export async function phone(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 400, height: 860 },
    isMobile: true,
    hasTouch: true,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
  });
  return ctx.newPage();
}
