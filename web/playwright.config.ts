import { defineConfig } from "@playwright/test";

const server = {
  // GitHub builds it once, for all parts of the tests.
  command: process.env.INNKEEPER_BUILT ? "target/debug/innkeeper" : "cargo run --locked -p innkeeper-server",
  cwd: "..",
  timeout: 300_000,
};

/** The code that `e2e/servers.ts` sets each server up with. */
const known = { INNKEEPER_SETUP_CODE: "seven brass kettles" };

/** New servers at each run, for the tests that set one up. */
const newServer = (port: number, data: string) => ({
  ...server,
  command: `rm -rf ${data} && ${server.command}`,
  url: `http://localhost:${port}/api/health`,
  env: {
    INNKEEPER_BIND: `127.0.0.1:${port}`,
    INNKEEPER_DATA_DIR: data,
    ...known,
    INNKEEPER_WEB_DIR: "web/dist",
  },
});

/** Runs against the real server and the built pages, content policy included. */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/servers.ts",
  // GitHub's machines can take three times as long, above all for the accessibility checks.
  timeout: process.env.CI ? 90_000 : 30_000,
  use: {
    baseURL: "http://localhost:8080",
    // Nothing waits for a movement to end. A test about movement asks for it.
    contextOptions: { reducedMotion: "reduce" },
    // Set CHROMIUM_PATH to use a browser that is already installed.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: [
    {
      ...server,
      url: "http://localhost:8080/api/health",
      env: { INNKEEPER_DATA_DIR: "target/e2e-data", ...known, INNKEEPER_WEB_DIR: "web/dist" },
    },
    {
      // The app once more: an inn has one mail server, and the admin test sets up the other's.
      ...server,
      url: "http://localhost:8097/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8097",
        INNKEEPER_ORIGIN: "http://localhost:8097",
        INNKEEPER_DATA_DIR: "target/e2e-email-data",
        ...known,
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
        ...known,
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
        ...known,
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
        ...known,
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
        ...known,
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
        ...known,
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
        ...known,
        INNKEEPER_WEB_DIR: "target/e2e-chat-web",
      },
    },
    {
      // The same server, with a page that opens a story to others.
      ...server,
      command: `npm --prefix web exec -- vite build --config web/e2e/together/vite.config.ts && ${server.command}`,
      url: "http://localhost:8096/api/health",
      env: {
        INNKEEPER_BIND: "127.0.0.1:8096",
        INNKEEPER_ORIGIN: "http://localhost:8096",
        INNKEEPER_DATA_DIR: "target/e2e-together-data",
        ...known,
        INNKEEPER_WEB_DIR: "target/e2e-together-web",
      },
    },
    newServer(8098, "target/e2e-new-data"),
    newServer(8099, "target/e2e-restored-data"),
    {
      // What it logs goes into a file, which the test through the whole app reads.
      ...newServer(8100, "target/e2e-whole-data"),
      command: `rm -rf target/e2e-whole-data && ${server.command} > target/e2e-whole.log 2>&1`,
    },
  ],
});
