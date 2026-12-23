import { expect, test } from "@playwright/test";

for (const [path, files] of [["/", "/assets/"], ["/admin", "/admin/assets/"]] as const) {
  test(`${path} has an icon for the tab and one for a phone's home screen`, async ({ page }) => {
    await page.goto(path);
    for (const [rel, type] of [["icon", "image/svg+xml"], ["apple-touch-icon", "image/png"]] as const) {
      const address = await page.locator(`link[rel="${rel}"]`).evaluate((link: HTMLLinkElement) => link.href);
      // An unknown address gets the page itself, so the type is what tells.
      const answer = await page.request.get(address);
      expect(answer.status()).toBe(200);
      expect(answer.headers()["content-type"]).toBe(type);
      expect(new URL(address).pathname.startsWith(files)).toBe(true);
    }
  });
}
