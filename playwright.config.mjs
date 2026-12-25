import { defineConfig } from "playwright/test";
import { noWindows } from "./tests/uat/no-windows.mjs";

// Also for a case that does not use support.mjs. The program that starts the workers and the server is not limited.
if (process.env.TEST_WORKER_INDEX) noWindows();

export default defineConfig({
  testDir: "./tests/uat",
  // A whole job is a dozen runs of a tool, each checked first; next to other work on the machine that takes up to a minute.
  timeout: 90000,
  expect: { timeout: 15000 },
  // Every case has its own Studio, state folder and repository, so the cases run side by side.
  fullyParallel: true,
  workers: 5,
  use: {
    baseURL: "http://127.0.0.1:4174",
    viewport: { width: 1366, height: 900 },
    trace: "retain-on-failure",
  },
  outputDir: ".team/uat-results",
  reporter: [["line"], ["junit", { outputFile: ".team/uat.xml" }]],
  webServer: {
    command: "node tools/studio/server.mjs --fixture --port 4174",
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
  },
});
