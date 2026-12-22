import { expect, test } from "@playwright/test";

for (const [path, heading] of [
  ["/", "Sign in"],
  ["/admin", "Admin sign-in"],
] as const) {
  test(`${path} loads without breaking the content policy`, async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      // Nobody is signed in, which the browser reports as a refused request.
      const refused = message.text().includes("status of 401");
      if (message.type() === "error" && !refused) problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));

    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    // The licence asks for it, also before anybody has signed in.
    await expect(page.getByRole("link", { name: "Source code" })).toHaveAttribute("href", /^https:/);
    expect(problems).toEqual([]);
  });
}
