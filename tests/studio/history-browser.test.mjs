import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./browser.mjs";
import { sceneBrowser } from "./office-page.mjs";

function snapshot(taskId) {
  return {
    seq: 1,
    events: [{
      seq: 1,
      time: 1,
      eventId: taskId,
      taskId,
      runId: "r",
      type: "handoff",
      actor: "coder",
      recipient: "reviewer",
      confirmed: true,
    }],
  };
}

async function openStudio(t, initialPath = "/", { history, viewport } = {}) {
  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce", timezoneId: "Asia/Ho_Chi_Minh", ...(viewport ? { viewport } : {}) });
  await page.route("http://studio.test/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const path = new URL("../../tools/studio/public" +
      (["/", "/connections", "/history"].includes(pathname) ? "/index.html" : pathname), import.meta.url);
    return route.fulfill({ path: fileURLToPath(path) });
  });
  await page.addInitScript(({ live, observeWebGL, history }) => {
    window.pending = [];
    if (observeWebGL) {
      window.webglAttempts = 0;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
        if (kind.startsWith("webgl")) {
          window.webglAttempts++;
          return null;
        }
        return getContext.call(this, kind, ...options);
      };
    }
    window.EventSource = class {
      static CLOSED = 2;
      constructor() {
        window.studioConnected = true;
      }
      close() {
        this.readyState = 2;
      }
    };
    window.fetch = async (path) => {
      const url = new URL(path, location.href);
      let data = {};
      if (url.pathname === "/api/projects") {
        data = {
          sessionId: "live",
          fixture: true,
          projects: [{ id: "demo" }, { id: "other" }],
        };
      } else if (url.pathname === "/api/sessions") {
        data = history ? { sessions: history.sessions } : { sessions: [{ sessionId: "one" }, { sessionId: "two" }] };
      } else if (url.pathname === "/api/snapshot") {
        data = history && url.searchParams.has("sessionId") ? history.snapshot
          : url.searchParams.has("sessionId")
          ? await new Promise((resolve) => window.pending.push(resolve))
          : live;
      }
      return { ok: true, json: async () => data };
    };
  }, { live: snapshot("live-task"), observeWebGL: initialPath !== "/", history: history ?? null });
  await page.goto("http://studio.test" + initialPath);
  await page.waitForFunction(() => window.studioConnected);
  return page;
}

test("AC-STU-08 direct history defers WebGL until handoff replay", async (t) => {
  const page = await openStudio(t, "/history");
  await resolveSnapshot(page, 0, "replay-task");
  assert.match(await page.locator("#timeline").innerText(), /replay-task/);
  assert.equal(await page.evaluate(() => window.webglAttempts), 0);
  await page.getByRole("button", { name: "Xem bàn giao tại mốc này" }).click();
  await page.waitForFunction(() => window.webglAttempts > 0);
  assert.equal(await page.locator("main").isVisible(), true);
  assert.match(await page.locator("#report").textContent(), /replay-task/);
});

test("AC-STU-01 opening the office from connections initializes its scene or fallback", async (t) => {
  const page = await openStudio(t, "/connections");
  await page.getByRole("heading", { name: "Kết nối" }).waitFor();
  assert.equal(await page.evaluate(() => window.webglAttempts), 0);
  await page.locator("#home").click();
  await page.waitForFunction(() => window.webglAttempts > 0 && document.querySelector("#room").classList.contains("is-list"));
  assert.match(await page.locator("#room").getAttribute("class"), /is-list/);
});

async function resolveSnapshot(page, index, taskId) {
  await page.waitForFunction((i) => window.pending.length > i, index);
  await page.evaluate(async ({ index, result }) => {
    window.pending[index](result);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }, { index, result: snapshot(taskId) });
}

test("AC-STU-08 history browser keeps the newest snapshot when a session is reselected", async (t) => {
  const page = await openStudio(t);
  await page.locator("#history").click();
  const sessions = page.getByLabel("Phiên", { exact: true });
  await sessions.selectOption("two");
  await sessions.selectOption("one");
  await resolveSnapshot(page, 2, "newest");
  await resolveSnapshot(page, 1, "old-session");
  assert.match(await page.locator("#timeline").innerText(), /newest/);
  await resolveSnapshot(page, 0, "old-request");
  assert.match(await page.locator("#timeline").innerText(), /newest/);
});

test("AC-STU-08 history browser discards a snapshot after navigation to the office", async (t) => {
  const page = await openStudio(t);
  await page.locator("#history").click();
  await page.waitForFunction(() => window.pending.length === 1);
  await page.locator("#home").click();
  await page.waitForFunction(() => document.querySelector("#details").textContent.includes("live-task"));
  await resolveSnapshot(page, 0, "historical-task");
  assert.match(await page.locator("#details").textContent(), /live-task/);
  assert.equal(await page.locator("#secondary").isVisible(), false);
});

test("AC-STU-08 history browser discards a snapshot from the previous project", async (t) => {
  const page = await openStudio(t);
  await page.locator("#history").click();
  await page.waitForFunction(() => window.pending.length === 1);
  await page.locator("#project").click();
  await page.getByRole("button", { name: "other", exact: true }).click();
  await resolveSnapshot(page, 1, "current-project");
  await resolveSnapshot(page, 0, "previous-project");
  assert.match(await page.locator("#timeline").innerText(), /current-project/);
  assert.match(await page.locator("#details").textContent(), /current-project/);
});

test("AC-STU-02 history browser preserves the handoff report after the live snapshot", async (t) => {
  const page = await openStudio(t);
  assert.match(await page.locator("#report").textContent(), /live-task/);
});

// Times are noon in Vietnam so the shown dates do not depend on the host time zone.
const T0 = Date.UTC(2026, 11, 20, 5, 0, 0);
const sampleHistory = {
  sessions: [
    { sessionId: "11111111-1111-4111-8111-111111111111", current: true, startedAt: T0 },
    { sessionId: "22222222-2222-4222-8222-222222222222", current: false, seq: 3, startedAt: T0 - 86400000 },
  ],
  snapshot: {
    seq: 5,
    events: [
      { seq: 1, time: T0, type: "handoff", actor: "lead", recipient: "coder", taskId: "T-04", runId: "r0", confirmed: true },
      { seq: 2, time: T0 + 1000, type: "started", actor: "coder", taskId: "T-04", runId: "r1", runtime: "claude", requestedModel: "claude-opus" },
      { seq: 3, time: T0 + 754400, type: "completed", actor: "coder", taskId: "T-04", runId: "r1", runtime: "claude", requestedModel: "claude-opus", actualModel: "claude-opus", modelVerified: true, tokens: 6712 },
      { seq: 4, time: T0 + 760000, type: "revision", actor: "reviewer", recipient: "coder", taskId: "T-04", runId: "r2", runtime: "codex", reason: "review_changes", confirmed: true },
      { seq: 5, time: T0 + 1234567, type: "started", actor: "qa", taskId: "T-04", runId: "r3", runtime: "agy" },
    ],
  },
};
const style = (locator, prop) => locator.evaluate((node, p) => getComputedStyle(node)[p], prop);

test("AC-STU-08 3.3 history names sessions by number and date, never by UUID", async (t) => {
  const page = await openStudio(t, "/history", { history: sampleHistory });
  await page.locator("#timeline li").first().waitFor();
  assert.deepEqual(await page.getByLabel("Phiên", { exact: true }).locator("option").allInnerTexts(), ["#002, 20/12/2026, hiện tại", "#001, 19/12/2026"]);
  assert.doesNotMatch(await page.locator("#secondary").innerText(), /[0-9a-f]{8}-[0-9a-f]{4}/);
  assert.equal(await page.title(), "Lịch sử · Agent Studio");
});

const totals = (page) => page.getByRole("region", { name: /^Token của phiên/ });
const detail = (page) => page.getByRole("region", { name: "Chi tiết mục đang chọn" });

test("AC-STU-08 AC-BUD-02 3.3 session totals keep measured tokens per tool and task apart from unmeasured runs", async (t) => {
  const page = await openStudio(t, "/history", { history: sampleHistory });
  await page.locator("#timeline li").first().waitFor();
  const text = await totals(page).innerText();
  assert.doesNotMatch(text, /[{}]/);
  assert.match(text, /Token của phiên #002\s+6\.712 đã đo, chưa đo 1 lượt/);
  assert.match(text, /Công cụ\s+Đã đo\s+Chưa đo\s+Claude Code\s+6\.712\s+0\s+Antigravity\s+0\s+1 lượt/);
  assert.match(text, /Việc\s+Đã đo\s+Chưa đo\s+T-04\s+6\.712\s+1 lượt/);
  assert.match(text, /Thời gian\s+00:20:35/);
  assert.match(text, /Lượt trả sửa\s+1/);
  assert.match(text, /Gate\s+chưa chạy/);
});

test("AC-STU-08 3.3 the timeline names who did what and the detail shows tool and models", async (t) => {
  const page = await openStudio(t, "/history", { history: sampleHistory });
  const items = page.locator("#timeline li");
  await items.first().waitFor();
  assert.equal(await items.count(), 5);
  assert.match(await items.nth(0).innerText(), /^12:00\s+TP\s+Trưởng phòng giao cho Coder[\s\S]*Bàn giao\s+T-04$/);
  assert.match(await items.nth(3).innerText(), /Reviewer trả Coder sửa\s+Reviewer yêu cầu sửa[\s\S]*Trả sửa/);
  assert.doesNotMatch(await page.locator("#timeline").innerText(), /\b(lead|coder|reviewer|qa)\b/);
  // The newest item is selected first; its models were never reported.
  assert.match(await detail(page).innerText(), /QA bắt đầu[\s\S]*Công cụ\s+Antigravity[\s\S]*Model thực\s+Chưa có/);
  await items.nth(2).getByRole("button").click();
  assert.equal(await page.getByLabel("Tua theo mục").inputValue(), "2");
  assert.equal(await items.nth(2).getByRole("button").getAttribute("aria-pressed"), "true");
  assert.match(await detail(page).innerText(), /Coder xong bước[\s\S]*Công cụ\s+Claude Code[\s\S]*Model thực\s+claude-opus[\s\S]*Token đã đo\s+6\.712/);
  assert.equal(await page.locator("#secondary [aria-live]").count(), 1);
});

// Every kind of event the server writes today, plus a line of talk that must stay plain text.
const at = (s, extra) => ({ seq: s, time: T0 + s * 60000, taskId: "T-05", runId: "r" + s, ...extra });
const fullHistory = {
  sessions: sampleHistory.sessions,
  snapshot: { seq: 13, events: [
    at(1, { type: "started", actor: "lead", runtime: "agy", goal: "Thêm sắp xếp theo giá", step: "Lập đề xuất" }),
    at(2, { type: "completed", actor: "lead", runtime: "agy", runId: "r1", tokens: 1206, summary: "Chia một việc cho Coder." }),
    at(3, { type: "approval", actor: "lead", reason: "approval_required" }),
    at(4, { type: "handoff", actor: "lead", recipient: "coder", confirmed: true, runtime: "claude" }),
    at(5, { type: "talk", actor: "lead", recipient: "coder", text: "<img src=x onerror=window.hacked=1> @coder làm giúp nhé.", source: "agent" }),
    at(6, { type: "started", actor: "coder", runtime: "claude", step: "Viết code" }),
    at(7, { type: "wait", actor: "coder", runId: "r6", runtime: "claude", reason: "rate_limited", waitUntil: T0 + 7 * 60000 + 15000, attempt: 1 }),
    at(8, { type: "failover", actor: "coder", previousRuntime: "claude", runtime: "codex", reason: "quota_exhausted", requestedModel: "gpt" }),
    at(9, { type: "started", actor: "coder", runId: "r8", runtime: "codex" }),
    at(10, { type: "status", actor: "coder", runId: "r8", reason: "budget_unverifiable" }),
    at(11, { type: "talk", actor: "coder", recipient: "reviewer", text: "Xong phần lọc giá.", source: "agent" }),
    at(12, { type: "gate", actor: "lead", gate: "FAIL" }),
    at(13, { type: "blocked", runId: "r8", reason: "login_required" }),
  ] },
};

test("AC-UX-05 AC-FAIL-03 AC-STU-08 history shows every line of talk, wait, switch, warning, gate and stop", async (t) => {
  const page = await openStudio(t, "/history", { history: fullHistory });
  const items = page.locator("#timeline li");
  await items.first().waitFor();
  const lines = await items.allInnerTexts();
  const expected = [
    /Trưởng phòng bắt đầu lập đề xuất\s+Thêm sắp xếp theo giá\s+Bắt đầu/, /Trưởng phòng xong bước\s+Chia một việc cho Coder\.\s+Kết quả/, /Trưởng phòng trình Sếp duyệt[\s\S]*Trình duyệt/,
    /Trưởng phòng giao cho Coder/, /Trưởng phòng nói với Coder\s+<img src=x onerror=window\.hacked=1> @coder làm giúp nhé\.\s+Agent nói với nhau/, /Coder bắt đầu viết code/,
    /Coder chờ thử lại\s+Claude Code báo giới hạn tạm thời, chờ 15 giây rồi thử lại\.\s+Chờ 429/, /Coder chuyển công cụ\s+Claude Code hết hạn mức, chuyển sang Codex\.\s+Chuyển công cụ/, /Coder bắt đầu/,
    /Cảnh báo$|Cảnh báo\s+T-05/, /Coder nói với Reviewer\s+Xong phần lọc giá\./, /Gate chấm T-05\s+Không đạt/, /Coder báo lỗi\s+Cần đăng nhập\s+Lỗi/,
  ];
  assert.equal(lines.length, expected.length);
  expected.forEach((pattern, i) => assert.match(lines[i], pattern, "mục " + (i + 1)));
  assert.match(lines[9], /Trần không kiểm được đầy đủ/);
  assert.equal(await page.locator("#secondary img").count(), 0);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  // Colours carry the meaning too: amber for a switch, red for a stop.
  assert.equal(await style(items.nth(7).locator(".chip"), "backgroundColor"), "rgb(255, 241, 214)");
  assert.equal(await style(items.nth(12).locator(".chip"), "backgroundColor"), "rgb(253, 232, 232)");
  await items.nth(7).getByRole("button").click();
  assert.match(await detail(page).innerText(), /Từ\s+Claude Code[\s\S]*Sang\s+Codex[\s\S]*Lý do\s+Hết hạn mức/);
  await items.nth(6).getByRole("button").click();
  assert.match(await detail(page).innerText(), /Việc\s+T-05 Thêm sắp xếp theo giá[\s\S]*Lần thử\s+1\/3[\s\S]*Thời gian chờ\s+15 giây/);
});

test("AC-STU-08 AC-UX-05 filters narrow the list, work by keyboard and explain an empty result", async (t) => {
  const page = await openStudio(t, "/history", { history: fullHistory });
  const items = page.locator("#timeline li"), clear = page.getByRole("button", { name: "Bỏ lọc", exact: true });
  const who = page.getByLabel("Người", { exact: true }), kind = page.getByLabel("Loại", { exact: true });
  await items.first().waitFor();
  assert.equal(await clear.count(), 0);
  await kind.focus();
  await kind.selectOption({ label: "Agent nói với nhau" });
  assert.equal(await items.count(), 2);
  await who.selectOption({ label: "Reviewer" });
  assert.equal(await items.count(), 1);
  assert.match(await page.locator("#position").innerText(), /mục 1\/1$/);
  await kind.selectOption({ label: "Gate" });
  assert.match(await page.locator("#timeline").innerText(), /Không có mục nào khớp/);
  assert.equal(await page.getByLabel("Tua theo mục").isVisible(), false);
  await clear.first().press("Enter");
  assert.equal(await items.count(), 13);
  assert.equal(await who.evaluate((n) => n === document.activeElement), true);
  assert.match((await page.getByLabel("Việc", { exact: true }).locator("option").allInnerTexts())[1], /^T-05 Thêm sắp xếp theo giá$/);
  // Arrow keys walk the list.
  await items.nth(12).getByRole("button").focus();
  await page.keyboard.press("ArrowUp");
  assert.equal(await items.nth(11).getByRole("button").evaluate((n) => n === document.activeElement), true);
  assert.equal(await items.nth(11).getByRole("button").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Home");
  assert.equal(await page.getByLabel("Tua theo mục").inputValue(), "0");
});

test("AC-STU-08 3.3 replay runs from the first item to the last and can be paused", async (t) => {
  const page = await openStudio(t, "/history", { history: sampleHistory });
  await page.locator("#timeline li").first().waitFor();
  await page.clock.install();
  const play = page.getByRole("button", { name: "Tua lại", exact: true }), seek = page.getByLabel("Tua theo mục");
  assert.equal(await style(play, "borderTopStyle"), "solid");
  assert.equal(await style(seek, "accentColor"), "rgb(37, 99, 235)");
  assert.match(await page.locator("#position").innerText(), /^12:20, mục 5\/5$/);
  await play.click();
  assert.equal(await seek.inputValue(), "0");
  await page.clock.runFor(1500);
  assert.equal(await seek.inputValue(), "1");
  await page.getByRole("button", { name: "Tạm dừng", exact: true }).click();
  await page.clock.runFor(4500);
  assert.equal(await seek.inputValue(), "1");
  await play.click();
  await page.clock.runFor(9000);
  assert.equal(await seek.inputValue(), "4");
  assert.equal(await play.isVisible(), true);
});

const only = { sessionId: "11111111-1111-4111-8111-111111111111", current: true };
test("AC-STU-08 3.3 a project without history says so and leads to the office; an empty session keeps the choice of others", async (t) => {
  const page = await openStudio(t, "/history", { history: { sessions: [only], snapshot: { seq: 0, events: [] } } });
  await page.getByRole("heading", { name: "demo chưa có phiên nào", exact: true }).waitFor();
  assert.equal(await page.getByLabel("Phiên", { exact: true }).count(), 0);
  await page.locator("#secondary").getByRole("button", { name: "Mở Văn phòng", exact: true }).click();
  assert.equal(new URL(page.url()).pathname, "/");
  const more = await openStudio(t, "/history", { history: { sessions: sampleHistory.sessions, snapshot: { seq: 0, events: [] } } });
  await more.getByText("Phiên này chưa có mục nào", { exact: true }).waitFor();
  assert.equal(await more.getByLabel("Phiên", { exact: true }).isVisible(), true);
});

test("AC-STU-08 a history that cannot be read is an error with a retry, not an empty project", async (t) => {
  const page = await openStudio(t, "/", { history: sampleHistory });
  await page.evaluate(() => { window.realFetch = window.fetch; window.fetch = async (path) => (String(path).includes("/api/sessions") ? { ok: false, status: 500, json: async () => ({}) } : window.realFetch(path)); });
  await page.locator("#history").click();
  const alert = page.locator("#secondary").getByRole("alert");
  await alert.waitFor();
  assert.match(await alert.innerText(), /Không tải được lịch sử[\s\S]*500/);
  await page.evaluate(() => { window.fetch = window.realFetch; });
  await page.locator("#secondary").getByRole("button", { name: "Thử lại", exact: true }).click();
  await page.locator("#timeline li").first().waitFor();
});

test("AC-STU-09 3.3 3.4 history fits 600px, the narrowest window with this page, and the status line is not an empty strip", async (t) => {
  const page = await openStudio(t, "/history", { history: fullHistory, viewport: { width: 600, height: 844 } });
  await page.locator("#timeline li").first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator("#notice").evaluate((n) => n.closest("header") !== null), true);
  assert.equal(await page.locator("#notice").textContent(), "");
  assert.equal(await style(page.locator("#notice"), "display"), "none");
});

test("AC-STU-02 3.4 office title, quiet details panel and a primary send button with a hint", async (t) => {
  const page = await openStudio(t);
  assert.equal(await page.title(), "Văn phòng · Agent Studio");
  assert.equal(await page.locator("#details").getAttribute("aria-live"), null);
  assert.equal(await page.locator("#notice").evaluate((n) => n.closest("header") !== null), true);
  const send = page.getByRole("button", { name: "Gửi", exact: true });
  assert.equal(await style(send, "backgroundColor"), "rgb(37, 99, 235)");
  assert.match(await page.getByLabel("Tin nhắn cho nhóm").getAttribute("placeholder"), /để giao việc/);
  // A dialog always closes, whatever is in its fields.
  await page.locator("#project").click();
  await page.getByRole("dialog").getByRole("button", { name: "Đóng", exact: true }).click();
  assert.equal(await page.getByRole("dialog").isVisible(), false);
  await page.locator("#connect").click();
  assert.equal(await page.title(), "Kết nối · Agent Studio");
});

test("AC-STU-08 3.3 a self handoff reads as receiving work and the selected item stands out", async (t) => {
  const self = { seq: 6, time: T0 + 1300000, type: "handoff", actor: "lead", recipient: "lead", taskId: "T-04", runId: "r4", confirmed: true };
  const page = await openStudio(t, "/history", { history: { ...sampleHistory, snapshot: { seq: 6, events: [...sampleHistory.snapshot.events, self] } } });
  const items = page.locator("#timeline li");
  await items.first().waitFor();
  assert.match(await items.nth(5).innerText(), /Trưởng phòng nhận việc/);
  assert.doesNotMatch(await page.locator("#timeline").innerText(), /Trưởng phòng giao cho Trưởng phòng/);
  const selected = items.nth(5).getByRole("button");
  assert.equal(await selected.getAttribute("aria-pressed"), "true");
  assert.equal(await style(selected, "backgroundColor"), "rgb(234, 242, 255)");
  assert.equal(await style(items.nth(0).getByRole("button"), "backgroundColor"), "rgba(0, 0, 0, 0)");
});

// Two tasks of 23 events each, like the sample job run twice (46 items).
const longHistory = (() => {
  const steps = ["handoff", "started", "completed"];
  const events = Array.from({ length: 46 }, (_, k) => ({
    seq: k + 1, time: T0 + k * 1000, type: steps[k % 3], actor: ["lead", "coder", "reviewer", "qa"][k % 4],
    recipient: "coder", taskId: k < 23 ? "T-01" : "T-02", runId: "r" + k, runtime: "claude", confirmed: true,
  }));
  return { sessions: sampleHistory.sessions, snapshot: { seq: 46, events } };
})();

for (const viewport of [{ width: 1366, height: 768 }, { width: 768, height: 1024 }])
  test(`AC-STU-08 AC-STU-09 N4 a long session scrolls inside its own box at ${viewport.width}px`, async (t) => {
    const page = await openStudio(t, "/history", { history: longHistory, viewport });
    const list = page.locator("#timeline"), items = list.locator("li"), seek = page.getByLabel("Tua theo mục");
    await items.first().waitFor();
    assert.equal(await items.count(), 46);
    const box = await list.evaluate((n) => ({ overflow: getComputedStyle(n).overflowY, client: n.clientHeight, scroll: n.scrollHeight }));
    assert.equal(box.overflow, "auto");
    assert.ok(box.client <= viewport.height && box.scroll > box.client, JSON.stringify(box));
    // On a desktop the whole page fits one window: list, detail and totals scroll by themselves.
    const page_ = await page.evaluate(() => ({ w: document.documentElement.scrollWidth <= innerWidth, h: document.documentElement.scrollHeight }));
    assert.equal(page_.w, true);
    if (viewport.width >= 1024) assert.equal(page_.h, viewport.height);
    else assert.ok(page_.h < 2200, String(page_.h));
    const visible = (k) => items.nth(k).evaluate((li) => {
      const a = li.getBoundingClientRect(), b = li.parentElement.getBoundingClientRect();
      return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    });
    assert.equal(await items.nth(45).getByRole("button").getAttribute("aria-pressed"), "true");
    assert.equal(await visible(45), true);
    assert.equal(await visible(0), false);
    await seek.fill("0");
    assert.equal(await items.nth(0).getByRole("button").getAttribute("aria-pressed"), "true");
    assert.equal(await visible(0), true);
    const middle = items.nth(20).getByRole("button");
    await middle.focus();
    await page.keyboard.press("Enter");
    assert.equal(await middle.getAttribute("aria-pressed"), "true");
    assert.equal(await seek.inputValue(), "20");
    assert.equal(await visible(20), true);
  });
