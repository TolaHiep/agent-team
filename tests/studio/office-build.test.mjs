import test from "node:test";
import assert from "node:assert/strict";
import { openOffice } from "./office-page.mjs";

const loading = (page) => page.locator("#loading");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const ready = (page) => page.locator('#room:not([aria-busy="true"])').waitFor({ timeout: 60000 });
// How many pieces of the scene have been built.
const steps = (page) => page.evaluate(() => window.officeProbe.steps());

test("AC-STU-01 the build pauses on another page, continues on return and says so until the office is ready", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce", built: false });
  await page.waitForFunction(() => window.officeProbe?.steps() > 5);
  assert.equal(await page.locator("#room").getAttribute("aria-busy"), "true");
  assert.equal(await loading(page).isVisible(), true);
  await page.locator("#connect").click();
  const left = await steps(page);
  await page.waitForTimeout(700);
  assert.equal(await steps(page), left, "no work for a page that is not shown");
  await page.locator("#home").click();
  assert.equal(await loading(page).isVisible(), true);
  await ready(page);
  assert.equal(await loading(page).isVisible(), false);
  assert.ok(await steps(page) > left);
  assert.equal(await page.evaluate(() => window.officeProbe.signs().length), 6);
  // Built once: changing pages and projects afterwards costs nothing.
  const all = await steps(page);
  await page.locator("#project").click();
  await button(page, "other").click();
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  assert.equal(await steps(page), all);
  assert.deepEqual(page.errors, []);
});

test("AC-STU-01 changing project during the build does not lose the office", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce", built: false });
  await page.waitForFunction(() => window.officeProbe?.steps() > 5);
  await page.locator("#project").click();
  await button(page, "other").click();
  assert.equal(await loading(page).isVisible(), true);
  await page.locator("#project").filter({ hasText: "other" }).waitFor();
  await ready(page);
  assert.equal(await page.evaluate(() => window.officeProbe.signs().length), 6);
  assert.deepEqual(page.errors, []);
});

test("AC-STU-10 losing WebGL during the build ends it and leaves the list", async (t) => {
  const page = await openOffice(t, { built: false });
  await page.waitForFunction(() => window.officeProbe?.steps() > 5);
  await page.locator("#scene").dispatchEvent("webglcontextlost");
  const stopped = await steps(page);
  await ready(page);
  assert.equal(await page.locator("#fallback").isVisible(), true);
  assert.equal(await loading(page).isVisible(), false);
  await page.waitForTimeout(500);
  assert.equal(await steps(page), stopped);
  assert.equal(await page.locator("#list").isVisible(), false);
  assert.deepEqual(page.errors, []);
});

test("AC-UX-05 the list can be opened while the office is being built, and closed again", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce", built: false });
  await page.waitForFunction(() => window.officeProbe?.steps() > 5);
  await page.locator("#list").click();
  await page.locator("#zone-list").getByRole("button", { name: "QA", exact: true }).click(); // Not covered by the notice.
  await ready(page);
  await page.locator("#list").click();
  assert.equal(await page.locator("#scene").isVisible(), true);
  assert.equal(await page.evaluate(() => window.officeProbe.view().zoom), 1);
  assert.equal(await page.locator(".seat-sign:visible").innerText(), "QA");
});

test("AC-UX-08 a zone chosen with the keyboard during the build is in view when the office is ready", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce", built: false });
  await page.waitForFunction(() => window.officeProbe?.steps() > 5);
  await page.locator('.zone-sign[data-zone="quality"]').press("Enter");
  await ready(page);
  assert.ok(await page.evaluate(() => window.officeProbe.view().zoom) > 1.5);
  assert.equal(await page.locator('.zone-sign[data-zone="quality"]').getAttribute("aria-pressed"), "true");
  assert.deepEqual(page.errors, []);
});
