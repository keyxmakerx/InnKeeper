import { expect, test } from "@playwright/test";

for (const [path, heading] of [
  ["/", "InnKeeper"],
  ["/admin", "InnKeeper admin"],
] as const) {
  test(`${path} loads without breaking the content policy`, async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));

    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    if (path === "/") await expect(page.getByText(/^Server .+, core .+$/)).toBeVisible();
    expect(problems).toEqual([]);
  });
}
