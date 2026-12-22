import { defineConfig } from "@playwright/test";

const server = {
  command: "cargo run --locked -p innkeeper-server",
  cwd: "..",
  timeout: 300_000,
};

/** Runs against the real server and the built pages, content policy included. */
export default defineConfig({
  testDir: "e2e",
  // GitHub's machines can take three times as long, above all for the accessibility checks.
  timeout: process.env.CI ? 90_000 : 30_000,
  use: {
    baseURL: "http://localhost:8080",
    // Set CHROMIUM_PATH to use a browser that is already installed.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: [
    {
      ...server,
      url: "http://localhost:8080/api/health",
      env: { INNKEEPER_DATA_DIR: "target/e2e-data", INNKEEPER_WEB_DIR: "web/dist" },
    },
    {
      // The app once more: an inn has one mail server, and the admin test sets up the other's.
      ...server,
      url: "http://localhost:8097/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8097",
        INNKEEPER_ORIGIN: "http://localhost:8097",
        INNKEEPER_DATA_DIR: "target/e2e-email-data",
        INNKEEPER_WEB_DIR: "web/dist",
      },
    },
    {
      // The same server with the vault test page in place of the app.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/vault/vite.config.ts && ${server.command}`,
      url: "http://localhost:8090/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8090",
        INNKEEPER_ORIGIN: "http://localhost:8090",
        INNKEEPER_DATA_DIR: "target/e2e-vault-data",
        INNKEEPER_WEB_DIR: "target/e2e-vault-web",
      },
    },
    {
      // The same server with the parts gallery in place of the app.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/gallery/vite.config.ts && ${server.command}`,
      url: "http://localhost:8091/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8091",
        INNKEEPER_ORIGIN: "http://localhost:8091",
        INNKEEPER_DATA_DIR: "target/e2e-gallery-data",
        INNKEEPER_WEB_DIR: "target/e2e-gallery-web",
      },
    },
    {
      // The same server with the AI test page in place of the app.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/ai/vite.config.ts && ${server.command}`,
      url: "http://localhost:8092/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8092",
        INNKEEPER_ORIGIN: "http://localhost:8092",
        INNKEEPER_DATA_DIR: "target/e2e-ai-data",
        INNKEEPER_WEB_DIR: "target/e2e-ai-web",
      },
    },
    {
      // The same server with the records test page in place of the app.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/data/vite.config.ts && ${server.command}`,
      url: "http://localhost:8093/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8093",
        INNKEEPER_ORIGIN: "http://localhost:8093",
        INNKEEPER_DATA_DIR: "target/e2e-records-data",
        INNKEEPER_WEB_DIR: "target/e2e-data-web",
      },
    },
    {
      // The same server with the app and a way to make a story.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/story/vite.config.ts && ${server.command}`,
      url: "http://localhost:8094/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8094",
        INNKEEPER_ORIGIN: "http://localhost:8094",
        INNKEEPER_DATA_DIR: "target/e2e-story-data",
        INNKEEPER_WEB_DIR: "target/e2e-story-web",
      },
    },
    {
      // The same server, with the page of the chat tests.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/chat/vite.config.ts && ${server.command}`,
      url: "http://localhost:8095/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8095",
        INNKEEPER_ORIGIN: "http://localhost:8095",
        INNKEEPER_DATA_DIR: "target/e2e-chat-data",
        INNKEEPER_WEB_DIR: "target/e2e-chat-web",
      },
    },
    {
      // The same server, with a page that opens a story to others.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/together/vite.config.ts && ${server.command}`,
      url: "http://localhost:8098/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8098",
        INNKEEPER_ORIGIN: "http://localhost:8098",
        INNKEEPER_DATA_DIR: "target/e2e-together-data",
        INNKEEPER_WEB_DIR: "target/e2e-together-web",
      },
    },
  ],
});
