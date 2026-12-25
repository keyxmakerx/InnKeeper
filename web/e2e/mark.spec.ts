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

test("the app can be added to a home screen, and /admin cannot", async ({ page }) => {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") refused.push(message.text());
  });
  await page.goto("/");
  const browser = await page.context().newCDPSession(page);
  // The browser reads it by itself, content policy included.
  const read = await browser.send("Page.getAppManifest");
  expect(read.errors).toEqual([]);
  expect(new URL(read.url).pathname).toMatch(/^\/assets\/app-\w+\.webmanifest$/);
  const answer = await page.request.get(read.url);
  expect(answer.headers()["content-type"]).toBe("application/manifest+json");
  const manifest = JSON.parse(read.data ?? "");
  expect(manifest).toMatchObject({ name: "InnKeeper", start_url: "/", display: "standalone" });
  const sizes = await page.evaluate(
    (icons: { src: string }[]) =>
      Promise.all(
        icons.map(async ({ src }) => {
          const picture = new Image();
          picture.src = src;
          await picture.decode();
          return `${picture.naturalWidth}x${picture.naturalHeight}`;
        }),
      ),
    manifest.icons,
  );
  expect(sizes).toEqual(manifest.icons.map((icon: { sizes: string }) => icon.sizes));
  // Tests run in private windows, where Chromium adds nothing. Its small build for tests
  // does not say so.
  const { installabilityErrors } = await browser.send("Page.getInstallabilityErrors");
  const other = installabilityErrors.filter((one) => one.errorId !== "in-incognito");
  expect(other).toEqual([]);
  expect(refused.filter((text) => /policy|manifest/i.test(text))).toEqual([]);

  await page.goto("/admin");
  await expect(page.locator('link[rel="icon"]')).toHaveCount(1);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});
