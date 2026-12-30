import test from "node:test";
import assert from "node:assert/strict";
import { roles } from "../../tools/studio/public/roster.mjs";
import { roleChains } from "../../tools/studio/runner.mjs";
const agents = await import("../../tools/studio/public/agents.mjs").catch(() => ({}));

const T = 1_800_000_000_000;
let seq = 0;
const ev = (at, type, actor, extra = {}) => ({ seq: ++seq, time: T + at * 1000, type, ...(actor ? { actor } : {}), taskId: "T-04", runId: "r1", ...extra });
const live = { status: "running", taskId: "T-04" };
const details = (role, events, job = live, at = 0) => agents.agentDetails(role, { events, job, now: T + at * 1000 });
const begin = (extra = {}) => [
  ev(0, "handoff", "lead", { recipient: "coder", confirmed: true, runtime: "claude", requestedModel: "opus" }),
  ev(1, "started", "coder", { runtime: "claude", requestedModel: "opus", goal: "Thêm bộ lọc giá", step: "Viết code", files: ["src/a.ts"], ...extra }),
];

test("AC-UX-06 a working agent shows state, task, step, goal, files, runtime, model, time and last words", () => {
  const events = [...begin(), ev(5, "talk", "coder", { recipient: "lead", text: "Rõ, em bắt đầu.", source: "agent" })];
  const now = details("coder", events, live, 61);
  assert.equal(now.state, "working");
  assert.deepEqual([now.task, now.step, now.goal, now.files, now.runtime], ["T-04", "Viết code", "Thêm bộ lọc giá", ["src/a.ts"], "claude"]);
  assert.equal(now.model, null, "a model that was never verified is not shown as the real one");
  assert.equal(now.requestedModel, "opus");
  assert.equal(now.ran, 60_000);
  assert.deepEqual(now.tokens, { measured: 0, unmeasured: 0 }, "the run in progress is not unmeasured yet");
  assert.deepEqual([now.said.text, now.said.recipient], ["Rõ, em bắt đầu.", "lead"]);
  assert.equal(now.result, null);
});

test("AC-UX-06 AC-BUD-02 a finished run stops the clock and shows measured tokens, verified model and summary", () => {
  const events = [...begin(), ev(31, "completed", "coder", { runtime: "claude", requestedModel: "opus", actualModel: "opus-4", modelVerified: true, tokens: 8098, files: ["src/b.ts"], summary: "12/14 test đạt." })];
  const done = details("coder", events, live, 500);
  assert.deepEqual([done.state, done.outcome], ["idle", "done"], "the step is finished, so the agent is free while the task goes on");
  assert.equal(done.ran, 30_000, "the time stays at the end of the run");
  assert.equal(done.model, "opus-4");
  assert.deepEqual(done.tokens, { measured: 8098, unmeasured: 0 });
  assert.deepEqual(done.files, ["src/b.ts"]);
  assert.equal(done.result, "12/14 test đạt.");
});

test("AC-UX-06 an agent whose task is over is idle with its last work, whatever ended the task", () => {
  const events = [...begin(), ev(31, "completed", "coder", { runtime: "claude", tokens: 5, summary: "Xong" })];
  const idle = [
    details("coder", events, { status: "idle", at: T + 60_000 }),
    details("coder", events, { status: "running", taskId: "T-05" }),
    details("coder", [...events, ev(40, "started", "lead", { taskId: "T-05", runId: "r9" })], {}),
    details("coder", [...events, ev(40, "gate", "lead", { gate: "PASS" })], {}),
  ];
  for (const now of idle) {
    assert.equal(now.state, "idle");
    assert.deepEqual([now.task, now.outcome, now.result, now.finished], ["T-04", "done", "Xong", T + 31_000]);
  }
  // A status read before the event arrived says nothing about it.
  assert.equal(details("coder", begin(), { status: "idle", at: T - 1000 }, 5).state, "working");
  const never = details("explorer", events);
  assert.deepEqual([never.state, never.task, never.said], ["idle", undefined, undefined]);
});

test("AC-UX-06 AC-FAIL-03 waiting for a rate limit and switching runtime are visible for the agent and its task", () => {
  const wait = ev(11, "wait", "coder", { runtime: "claude", reason: "rate_limited", waitUntil: T + 26_000, attempt: 1 });
  const waiting = details("coder", [...begin(), wait], live, 12);
  assert.deepEqual([waiting.state, waiting.waitUntil, waiting.attempt, waiting.ran], ["waiting", T + 26_000, 1, 10_000]);
  const [open] = agents.taskSwitches([...begin(), wait], "T-04", T + 12_000);
  assert.deepEqual([open.kind, open.title, open.text], ["wait", "Coder chờ Claude Code", "Giới hạn tạm thời, lần thử 1/3, còn 00:14"]);
  const events = [...begin(), wait,
    ev(27, "started", "coder", { runId: "r2", runtime: "claude" }),
    ev(40, "status", "coder", { runId: "r2", runtime: "claude", tokens: 40, reason: "quota_exhausted" }),
    ev(41, "failover", "coder", { runId: "r3", previousRuntime: "claude", runtime: "codex", reason: "quota_exhausted", requestedModel: "gpt" }),
    ev(42, "started", "coder", { runId: "r3", runtime: "codex", requestedModel: "gpt", goal: "Thêm bộ lọc giá", step: "Viết code" })];
  const now = details("coder", events, live, 50);
  assert.deepEqual([now.state, now.runtime, now.switched, now.ran], ["working", "codex", true, 8_000]);
  assert.deepEqual(now.tokens, { measured: 40, unmeasured: 1 }, "the first run ended without a measurement");
  const list = agents.taskSwitches(events, "T-04", T + 50_000);
  assert.deepEqual(list.map((s) => s.title), ["Coder chờ Claude Code", "Coder chuyển từ Claude Code sang Codex"]);
  assert.equal(list[0].text, "Giới hạn tạm thời, lần thử 1/3, chờ 15 giây");
  assert.match(list[1].text, /hết hạn mức/);
  assert.doesNotMatch(list[1].text, /model thực/);
  const verified = [...events, ev(60, "completed", "coder", { runId: "r3", runtime: "codex", tokens: 1, actualModel: "gpt-5", modelVerified: true })];
  assert.match(agents.taskSwitches(verified, "T-04", T)[1].text, /model thực gpt-5/);
});

test("AC-UX-06 a stopped agent shows the reason, also when only the job status knows about the stop", () => {
  const blocked = details("coder", [...begin(), ev(9, "blocked", undefined, { reason: "login_required" })], { status: "blocked", taskId: "T-04" }, 99);
  assert.deepEqual([blocked.state, blocked.ran, blocked.result], ["failed", 8_000, "Cần đăng nhập"]);
  const crashed = details("coder", begin(), { status: "blocked", taskId: "T-04", error: "interrupted" }, 99);
  assert.deepEqual([crashed.state, crashed.ran, crashed.result], ["failed", null, "Đã ngắt"]);
  // A gate that fails after QA finished is not a failure of QA.
  const events = [ev(0, "started", "qa", { runId: "q" }), ev(5, "completed", "qa", { runId: "q", tokens: 1 }), ev(9, "blocked", undefined, { runId: "q", reason: "gate_failed" })];
  assert.deepEqual([details("qa", events, { status: "blocked", taskId: "T-04" }).state, details("qa", events).outcome], ["idle", "done"]);
  assert.deepEqual([details("lead", events, { status: "blocked", taskId: "T-04" }).state, details("lead", events).result], ["failed", "Gate chưa đạt"]);
});

test("AC-UX-06 Trưởng phòng waits for approval and a returned agent waits for work", () => {
  const lead = details("lead", [], { status: "approval_required", stage: "spec", taskId: "T-07" });
  assert.deepEqual([lead.state, lead.task, lead.step], ["review", "T-07", "Điều phối, chờ Sếp duyệt yêu cầu"]);
  assert.equal(details("lead", [], { status: "running", stage: "intake" }).state, "working");
  const intake = { status: "running", stage: "intake", taskId: "T-04" };
  assert.equal(details("lead", [ev(0, "completed", "lead", { taskId: "T-03" })], intake).step, "Lập đề xuất");
  assert.equal(details("lead", [ev(0, "started", "lead"), ev(1, "wait", "lead", { runtime: "agy", waitUntil: T + 9_000, attempt: 1 })], intake).state, "waiting");
  const events = [...begin(), ev(5, "completed", "coder", { tokens: 1 }),
    ev(6, "started", "reviewer", { runId: "r2" }), ev(8, "completed", "reviewer", { runId: "r2", tokens: 1 }),
    ev(8, "revision", "reviewer", { runId: "r2", recipient: "coder", confirmed: true, reason: "review_changes" })];
  assert.equal(details("coder", events).state, "queued");
  assert.deepEqual([details("reviewer", events).state, details("reviewer", events).outcome, details("reviewer", events).result], ["idle", "done", "Reviewer yêu cầu sửa"]);
  // The workflow already numbers the turns in its label.
  assert.equal(details("coder", [...events, ev(9, "started", "coder", { runId: "r3", step: "Viết code, lượt 2" })]).step, "Viết code, lượt 2");
});

test("AC-UX-06 events written before the new fields existed still give a usable answer", () => {
  const old = [ev(0, "handoff", "lead", { recipient: "coder", confirmed: true }), ev(1, "started", "coder"), ev(4, "completed", "coder")];
  const now = details("coder", old, {}, 9);
  assert.deepEqual([now.state, now.step, now.goal, now.files, now.runtime, now.model, now.ran], ["idle", undefined, undefined, [], undefined, null, 3_000]);
  assert.deepEqual(now.tokens, { measured: 0, unmeasured: 1 });
});

// An answer to a chat message runs beside the job, under the id of that message.
const chat = (at, type, actor, extra = {}) => ev(at, type, actor, { taskId: "M-1", runId: "c1", ...(type === "started" ? { step: "Trả lời", runtime: "agy", goal: "qa ơi xong chưa" } : {}), source: "chat", ...extra });

test("AC-UX-06 a chat answer and a running job do not end each other", () => {
  const events = [...begin(), chat(5, "started", "qa")];
  for (const job of [live, { ...live, at: T + 9_000 }, {}]) {
    assert.deepEqual([details("coder", events, job, 10).state, details("coder", events, job, 10).ran], ["working", 9_000]);
    assert.deepEqual([details("qa", events, job, 10).state, details("qa", events, job, 10).task], ["working", "M-1"]);
  }
  // Without a job the answer is still being written.
  assert.equal(details("qa", [chat(5, "started", "qa")], { status: "idle", at: T + 9_000 }, 10).state, "working");
  const answered = [...events, chat(8, "completed", "qa", { runtime: "agy", tokens: 3 })];
  assert.deepEqual([details("qa", answered, live, 20).state, details("qa", answered, live, 20).outcome, details("coder", answered, live, 20).state], ["idle", "done", "working"]);
  // The same agent answers while its own step goes on: the step is what is still open.
  const own = [...begin(), chat(5, "started", "coder"), chat(8, "completed", "coder", { runtime: "claude", tokens: 3 })];
  assert.deepEqual([details("coder", own.slice(0, 3), live, 6).task, details("coder", own, live, 20).state, details("coder", own, live, 20).task], ["M-1", "working", "T-04"]);
  const failed = details("qa", [...events, chat(8, "blocked", "qa", { reason: "timeout" })], live, 20);
  assert.deepEqual([failed.state, failed.outcome, failed.result], ["idle", "failed", "Quá thời gian"]);
});

test("AC-UX-06 work that ended without a result is never shown as a result", () => {
  const gone = { status: "idle", at: T + 60_000 };
  // A crash writes no event; the job was cancelled afterwards.
  const crashed = details("coder", begin(), gone, 99);
  assert.deepEqual([crashed.state, crashed.outcome, crashed.result, crashed.ran, crashed.since], ["idle", "stopped", "Việc đã dừng giữa chừng, không có kết quả.", null, undefined]);
  assert.equal(details("coder", begin().slice(0, 1), gone).outcome, "stopped", "handed over, never started");
  assert.equal(details("coder", [...begin(), ev(9, "started", "lead", { taskId: "T-05", runId: "n" })], {}).outcome, "stopped", "a newer job proves the old one is over");
  assert.equal(details("lead", [ev(0, "approval", "lead")], gone).outcome, "stopped");
  assert.equal(details("coder", [...begin(), ev(9, "interrupted", "coder")], gone).outcome, "failed");
  assert.equal(details("lead", [ev(0, "gate", "lead", { gate: "FAIL" })], gone).outcome, "failed");
  // Only a completed step or a passed gate counts.
  assert.equal(details("coder", [...begin(), ev(9, "completed", "coder")], gone).outcome, "done");
  assert.equal(details("lead", [ev(0, "gate", "lead", { gate: "PASS" })], gone).outcome, "done");
  assert.equal(details("lead", begin().slice(0, 1), gone).outcome, "passed");
  // Losing the connection says nothing about the work.
  assert.equal(details("coder", begin(), { status: "unknown", taskId: "T-04", at: T + 60_000 }, 99).state, "working");
});

test("AC-BUD-02 tokens are never added up into a false total", () => {
  assert.equal(agents.tokensText({ measured: 48210, unmeasured: 1 }), "đã đo 48.210, chưa đo 1 lượt");
  assert.equal(agents.tokensText({ measured: 9430, unmeasured: 0 }), "đã đo 9.430");
  assert.equal(agents.tokensText({ measured: 0, unmeasured: 2 }), "chưa đo 2 lượt");
  assert.equal(agents.tokensText({ measured: 0, unmeasured: 0 }), "chưa có lượt nào");
});

const row = (role) => roleChains.find((item) => item.role === role);
const ready = { agy: {}, claude: {}, codex: {} };
const chain = (item, options = {}) => agents.chainView(item, { checks: ready, events: [], job: { status: "idle" }, now: T, ...options });

test("AC-FAIL-01 a chain follows the server table, also when it changes", () => {
  assert.deepEqual(chain(row("coder")).steps.map((s) => s.runtime), ["claude", "codex", "agy"]);
  assert.deepEqual(chain(row("coder"), { low: true }).steps.map((s) => s.runtime), ["agy", "claude", "codex"]);
  assert.deepEqual(chain({ role: "qa", runtime: "codex", chain: ["codex", "agy"] }).steps.map((s) => s.runtime), ["codex", "agy"]);
  assert.match(chain(row("qa")).text, /Rảnh, việc mới bắt đầu bằng Antigravity/);
});

test("AC-FAIL-01 AC-FAIL-02 a chain tells which tool is skipped and which problem stops the work", () => {
  const checks = { claude: {}, agy: { error: "login_required" }, codex: { error: "tool_isolation_unavailable" } };
  const coder = chain(row("coder"), { checks });
  assert.deepEqual(coder.steps.map((s) => [s.state, s.why]), [["idle", ""], ["skip", "sandbox không đạt"], ["skip", "chưa đăng nhập"]]);
  const lead = chain(row("lead"), { checks });
  assert.deepEqual([lead.steps[0].state, lead.tone], ["stop", "stop"]);
  assert.match(lead.text, /Việc mới sẽ dừng vì Antigravity chưa đăng nhập. Lỗi này không tự chuyển công cụ/);
  assert.match(chain(row("lead"), { checks: {} }).text, /Chưa rõ, cần kiểm tra công cụ trước/);
});

test("AC-FAIL-03 a chain shows the live run, the wait and the runtime given up in this task", () => {
  const wait = [...begin(), ev(11, "wait", "coder", { runtime: "claude", reason: "rate_limited", waitUntil: T + 26_000, attempt: 2 })];
  const waiting = chain(row("coder"), { events: wait, job: live });
  assert.equal(waiting.steps[0].state, "wait");
  assert.match(waiting.text, /T-04 chờ thử lại lần 2\/3 \(429\)\. Hết 3 lần mới chuyển sang Codex\./);
  const switched = [...wait, ev(41, "failover", "coder", { runId: "r3", previousRuntime: "claude", runtime: "codex", reason: "quota_exhausted" }), ev(42, "started", "coder", { runId: "r3", runtime: "codex" })];
  const running = chain(row("coder"), { events: switched, job: live });
  assert.deepEqual(running.steps.map((s) => s.state), ["skip", "run", "idle"]);
  assert.match(running.text, /T-04 bỏ qua Claude Code từ \d\d:\d\d tới khi xong/);
  assert.deepEqual(chain(row("coder"), { events: switched, job: live, low: true }).steps.map((s) => s.state), ["idle", "skip", "idle"], "the easy row is not the one running");
  assert.equal(chain(row("reviewer"), { events: switched, job: live }).steps[0].state, "skip", "the whole task skips it");
  assert.equal(chain(row("reviewer"), { events: switched }).steps[0].state, "idle", "the next task tries it again");
});

test("AC-FAIL-03 a chain also shows the tool that answers a chat message", () => {
  const view = chain(row("qa"), { events: [...begin(), chat(5, "started", "qa")], job: live });
  assert.deepEqual([view.steps[0].state, view.text], ["run", "M-1 đang chạy bằng Antigravity."]);
  assert.equal(chain(row("coder"), { events: [...begin(), chat(5, "started", "qa")], job: live }).steps[0].state, "run");
});

test("AC-OFF-05 AC-UX-03 names come from the roster and unknown codes never reach the screen", () => {
  for (const { id, label } of roles) assert.equal(agents.roleName(id), label);
  assert.equal(agents.reasonText("made_up_code"), agents.reasonText("operation_failed"));
  assert.equal(agents.reasonText(undefined), "");
  assert.equal(agents.shortId("0f8fad5b-d9cb-469f-a165-70867728950e"), "0f8fad5b");
});

test("AC-REM-04 AC-CHAT-06 a job that is still being checked after a restart says to wait, not that something failed", () => {
  assert.match(agents.reasonText("reconciling"), /đang đối chiếu.*thử lại sau vài giây/);
});

test("AC-STU-04 AC-UX-06 an API that cannot be reached is told with the name of the tool that uses it", () => {
  assert.match(agents.reasonText("api_unreachable", "codex"), /^Không gọi được địa chỉ API mà Codex đang dùng/);
  assert.match(agents.reasonText("api_unreachable"), /^Không gọi được địa chỉ API mà công cụ đang dùng/);
  const attempts = [{ runtime: "claude", reason: "quota_exhausted" }, { runtime: "codex", reason: "api_unreachable" }];
  assert.equal(agents.failedTool({ error: "api_unreachable", attempts }), "codex");
  assert.equal(agents.failedTool({ reason: "fallback_unavailable", attempts }), undefined);
  assert.equal(agents.failedTool({ error: "timeout" }), undefined);
  const events = [...begin(), ev(9, "blocked", "coder", { reason: "api_unreachable" })];
  assert.match(details("coder", events, { status: "blocked", taskId: "T-04", error: "api_unreachable" }).result, /Claude Code/);
});

test("AC-DESK-02 the words about the configuration say that a check is enough, only a variable of Windows needs Studio opened again", () => {
  for (const code of ["cli_config_invalid", "config_unavailable"]) assert.match(agents.reasonText(code), /Kiểm tra lại/, code);
  assert.doesNotMatch(agents.reasonText("config_unavailable"), /[Mm]ở lại Agent Studio/);
  assert.match(agents.reasonText("cli_config_invalid"), /biến môi trường của Windows/);
});

test("AC-UX-06 AC-UX-07 Chi tiết and Kết nối give the help of a stopped job along with its reason, only at the agent it is about", () => {
  const help = "Tệp có thể chứa khoá: .env.", job = { status: "blocked", taskId: "T-04", error: "permission_denied", help };
  const events = [...begin(), ev(9, "blocked", "coder", { reason: "permission_denied" })];
  assert.equal(details("coder", events, job).result, "Chưa đủ quyền hoặc cấu hình. " + help);
  assert.equal(details("coder", begin(), { ...job, error: "project_changed" }).result, help, "a whole sentence is not said twice");
  assert.match(agents.chainView({ role: "coder", chain: ["claude"] }, { checks: {}, events, job }).text, /đã dừng: Chưa đủ quyền hoặc cấu hình\. Tệp có thể chứa khoá: \.env\./);
  const gate = [ev(0, "gate", "lead", { gate: "FAIL" }), ...events];
  assert.equal(details("lead", gate.slice(0, 1), { ...job, error: "gate_failed" }).result, "Gate chưa đạt. " + help);
  assert.equal(details("lead", gate, job).result, "Gate chưa đạt", "the help is about another failure");
  assert.equal(details("coder", events, { ...job, taskId: "T-05" }).result, "Chưa đủ quyền hoặc cấu hình");
});

test("AC-AUTO-01 Trưởng phòng is shown at the gate also when nobody was asked for it", () => {
  const events = [{ seq: 1, time: T, type: "started", actor: "lead", taskId: "t", runId: "a", runtime: "agy" }, { seq: 2, time: T + 1, type: "completed", actor: "lead", taskId: "t", runId: "a", runtime: "agy", tokens: 1 }];
  const at = (stage) => agents.agentDetails("lead", { events, job: { status: "running", taskId: "t", stage }, now: T + 5 });
  assert.deepEqual([at("gate").state, at("gate").step], ["working", "Chạy gate"]);
  assert.equal(at(undefined).state, "idle");
});
