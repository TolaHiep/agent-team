import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkConfig } from "../tools/check-config.mjs";
import { spawnSync } from "node:child_process";

test("AC-COMPAT-01 check công bố khả năng từng adapter và bước kiểm thay thế", () => {
  const run = spawnSync(process.execPath, ["tools/check-config.mjs", "."], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  for (const [name, hook] of [["Codex","SubagentStop"], ["Claude","SubagentStop"], ["Gemini","AfterAgent"], ["Antigravity","Stop"]]) {
    const line = run.stdout.split(/\r?\n/).find(l => l.startsWith(name));
    assert.match(line ?? "", name === "Codex" ? /list_agent_models.*finish/ : /kế thừa.*chưa đo/);
    assert.ok(line.includes(hook) && line.includes("gate.mjs"));
  }
});

const w = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const hookCmd = (p) => `node "${p}" --agent claude`;

function sample({ skillRef = "my-skill", hookPath, settings, agentFm = "name: a\ndescription: d", skillFm = "name: my-skill\ndescription: d" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "cfg ")); // space on purpose
  const home = mkdtempSync(join(tmpdir(), "home-"));
  const hook = hookPath ?? join(root, "hook.mjs").replaceAll("\\", "/");
  if (!hookPath) w(join(root, "hook.mjs"), "");
  w(join(root, ".claude/settings.json"), settings ?? JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: hookCmd(hook), timeout: 900 }] }] } }));
  w(join(root, "team/agents/a.md"), `---\n${agentFm}\n---\nĐọc skill: ${skillRef} trước khi làm.\n`);
  w(join(root, ".agents/skills/my-skill/SKILL.md"), `---\n${skillFm}\n---\nbody\n`);
  return { root, home };
}

test("valid sample -> no errors", () => {
  const { root, home } = sample();
  assert.deepEqual(checkConfig(root, { homeDir: home }), []);
});
test("missing skill ref -> 1 error naming the skill", () => {
  const { root, home } = sample({ skillRef: "khong-ton-tai" });
  const e = checkConfig(root, { homeDir: home });
  assert.equal(e.length, 1);
  assert.match(e[0], /khong-ton-tai/);
});
test("skill found in home dir", () => {
  const { root, home } = sample({ skillRef: "my-skill, ngoai" });
  w(join(home, ".claude/skills/ngoai/SKILL.md"), "x");
  assert.deepEqual(checkConfig(root, { homeDir: home }), []);
});
test("bad hook path -> 1 error", () => {
  const { root, home } = sample({ hookPath: "C:/khong/co/hook.mjs" });
  assert.equal(checkConfig(root, { homeDir: home }).length, 1);
});
test("missing frontmatter fields", () => {
  const { root, home } = sample({ agentFm: "name: a", skillFm: "description: d" });
  assert.equal(checkConfig(root, { homeDir: home }).length, 2);
});
test("invalid settings JSON -> 1 error", () => {
  const { root, home } = sample({ settings: "{ bad" });
  assert.equal(checkConfig(root, { homeDir: home }).length, 1);
});
test("missing dirs are fine", () => {
  const root = mkdtempSync(join(tmpdir(), "empty-"));
  assert.deepEqual(checkConfig(root, { homeDir: root }), []);
});
test("real repo root is valid", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  assert.deepEqual(checkConfig(root), []);
});

const withHooks = (hooks) => sample({ settings: JSON.stringify({ hooks }) });
const cmd = (command) => ({ Stop: [{ hooks: [{ type: "command", command }] }] });

test("unquoted missing script -> error; unquoted existing -> ok", () => {
  let { root, home } = withHooks(cmd("node C:/khong/co/stop.mjs --agent claude"));
  assert.equal(checkConfig(root, { homeDir: home }).length, 1);
  const r2 = mkdtempSync(join(tmpdir(), "nospace-"));
  w(join(r2, "ok.mjs"), "");
  w(join(r2, ".claude/settings.json"), JSON.stringify({ hooks: cmd(`node ${join(r2, "ok.mjs").replaceAll("\\", "/")}`) }));
  assert.deepEqual(checkConfig(r2, { homeDir: home }), []);
});
test("command without script path -> error", () => {
  const { root, home } = withHooks(cmd("echo hi"));
  const e = checkConfig(root, { homeDir: home });
  assert.equal(e.length, 1);
  assert.match(e[0], /không có đường dẫn script/);
});
test("malformed hooks do not crash", () => {
  for (const hooks of [{ Stop: "x" }, { Stop: [null] }, { Stop: [{ hooks: [null] }] }, { Stop: [{ hooks: "x" }] }]) {
    const { root, home } = withHooks(hooks);
    assert.equal(checkConfig(root, { homeDir: home }).length, 1);
  }
});
test("skill dir without SKILL.md, and name != dir", () => {
  const { root, home } = sample();
  mkdirSync(join(root, ".agents/skills/rong"), { recursive: true });
  w(join(root, ".agents/skills/lech/SKILL.md"), "---\nname: khac\ndescription: d\n---\n");
  const e = checkConfig(root, { homeDir: home });
  assert.equal(e.length, 2);
});
