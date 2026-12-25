// Shared by the test files that start with the same name.
import assert from "node:assert/strict";
import { AxeBuilder } from "@axe-core/playwright";
import { button, TASK } from "./chat-page.mjs";
import { pair, studio } from "./phone-page.mjs";

export const draftOf = (page) => page.getByLabel("Tin nhắn cho nhóm");
export const words = (page) => page.locator("#log .text").allInnerTexts();
export const times = async (page, text) => (await words(page)).filter((word) => word === text).length;
export const flat = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const axe = async (page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target).join());
export const origin = { messageId: "00000000-0000-4000-8000-0000000000aa", text: "Thêm sắp xếp theo giá tăng dần nữa", goal: "Thêm sắp xếp theo giá tăng dần và giảm dần", by: "lead", firstRole: "coder", label: "Trưởng phòng đề xuất" };
export const waiting = (fields = {}) => ({ status: "approval_required", taskId: TASK, runId: TASK, approvalId: "a1", revision: 1, decisions: ["approve", "revise", "reject"], origin, stage: "spec", risk: "medium",
  proposal: { title: "Sắp xếp", summary: "Sắp xếp theo giá", files: ["ProductList.tsx"], risk: "medium" }, documents: { ".team/spec.md": "# Sắp xếp" }, ...fields });
export const noOffice = (page) => assert.deepEqual(page.files.filter((path) => /kit|office|app\.mjs|history\.mjs|access|qr|three/.test(path)), []);
// A paired phone of a Studio whose coordinator answers what the test wants; the server around it is the real one.
export async function deciding(t, { job = waiting(), messages = [], ...options } = {}) {
  const commands = [];
  const s = await studio(t, { onCommand: async (body, context) => {
    if (body.action === "status") return s.job;
    commands.push({ ...body, scope: context.scope });
    return { status: "ok" };
  } });
  s.job = job;
  const page = await s.phone(options);
  await page.route("**/api/chat?*", (route) => route.fulfill({ json: { messages, hasMore: false, seq: 0 } }));
  await pair(s, page);
  return Object.assign(s, { page, commands, dialog: page.getByRole("dialog"), look: button(page.locator("#log"), "Xem và duyệt"),
    // Work went on somewhere else, and Studio says that something changed.
    change(next) { s.job = next; s.app.stores.get("demo").appendEvent({ type: "started", actor: "coder", taskId: TASK, runId: "r" }); } });
}
// ---- The screen of a phone ------------------------------------------------------------------------------------------
export const keyboard = () => {
  const vv = Object.assign(new EventTarget(), { offsetTop: 0, scale: 1 });
  Object.defineProperty(vv, "height", { get: () => innerHeight, configurable: true });
  Object.defineProperty(window, "visualViewport", { get: () => vv });
  window.keyboard = (height, offsetTop = 0) => { Object.defineProperty(vv, "height", { value: height, configurable: true }); vv.offsetTop = offsetTop; vv.dispatchEvent(new Event("resize")); };
};
