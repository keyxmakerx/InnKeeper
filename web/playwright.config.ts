import { defineConfig } from "@playwright/test";

/** Runs against the real server and the built pages, content policy included. */
export default defineConfig({
  testDir: "e2e",
  use: {
    baseURL: "http://localhost:8080",
    // Set CHROMIUM_PATH to use a browser that is already installed.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: "cargo run --locked -p innkeeper-server",
    cwd: "..",
    url: "http://localhost:8080/api/health",
    env: { INNKEEPER_DATA_DIR: "target/e2e-data", INNKEEPER_WEB_DIR: "web/dist" },
    timeout: 300_000,
  },
});
