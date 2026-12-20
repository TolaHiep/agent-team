import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sync, render, frontmatter } from "../tools/sync-adapters.mjs";
import { checkConfig } from "../tools/check-config.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const stopHook = resolve(here, "../tools/hooks/stop.mjs").replaceAll("\\", "/");
const w = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const r = (root, p) => readFileSync(join(root, p), "utf8");
const BODY = 'Đọc skill: s trước khi làm.\n\nThân prompt có """ba nháy""" và \\ gạch ngược.\n';

function sample() {
  const root = mkdtempSync(join(tmpdir(), "sync "));
  w(join(root, "AGENTS.md"), "# Sổ tay\n");
  for (const role of ["explorer","ba","architect","ui-designer","coder","reviewer","security","qa","writer","seo"]) {
    w(join(root,"team/agents",role + ".md"), "---\nname: " + role + "\ndescription: test\ncapabilities: [read]\n---\nVai trò\n");
  }
  w(join(root, "team/agents/x.md"), `---\nname: x\ndescription: Gọi khi cần: đọc code\ncapabilities: [read, shell]\n---\n${BODY}`);
  w(join(root, ".agents/skills/s/SKILL.md"), "---\nname: s\ndescription: d\n---\nbody\n");
  w(join(root, ".agents/skills/s/scripts/run.sh"), "#!/bin/sh\necho hi\n");
  w(join(root, "team/tool-map.json"), readFileSync(resolve(here, "../team/tool-map.json")));
  w(join(root, "team/settings.claude.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: `node "${stopHook}" --agent claude`, timeout: 900 }] }] } }, null, 2));
  return root;
}

test("AC-COMPAT-01 bốn adapter phát hiện drift và khôi phục vai trò từ nguồn", () => {
  const root = sample();
  sync({root});
  const files = [".codex/agents/seo.toml",".claude/agents/seo.md",".gemini/agents/seo.md",".agents/agents/seo.md"];
  for (const p of files) w(join(root,p),"drift");
  const errors = checkConfig(root);
  for (const p of files) assert.ok(errors.some(e => e.includes(p)));
  sync({root});
  assert.deepEqual(checkConfig(root), []);
  for (const p of files) assert.match(r(root,p), /Vai trò/);
  rmSync(join(root,"team/agents/seo.md"));
  sync({root});
  assert.ok(checkConfig(root).some(e => e.includes("seo")));
});

test("AC-01 sync giữ trạng thái và phát hiện drift phần sinh", () => {
  const root = sample();
  sync({root});
  const status = "## TRẠNG THÁI\n- Pha: 4\n\n- Hồ sơ: .team/\n\n";
  const expected = status + r(root, "CLAUDE.md");
  w(join(root,"CLAUDE.md"), expected + "drift");
  assert.ok(checkConfig(root).some(e => e.includes("CLAUDE.md")));
  sync({root});
  assert.equal(r(root, "CLAUDE.md"), expected);
});

test("sync sinh đủ file cho 4 agent", () => {
  const root = sample();
  sync({ root });
  assert.match(r(root, ".claude/agents/x.md"), /^tools: Read, Grep, Glob, Bash$/m);
  assert.match(r(root, "CLAUDE.md"), /^@AGENTS\.md$/m);
  assert.equal(r(root, ".claude/skills/s/scripts/run.sh"), "#!/bin/sh\necho hi\n");
  assert.match(r(root, ".claude/skills/s/SKILL.md"), /^---\nname: s\n/);
  assert.deepEqual(JSON.parse(r(root, ".claude/settings.json")), JSON.parse(r(root, "team/settings.claude.json")));

  const toml = r(root, ".codex/agents/x.toml");
  assert.match(toml, /^developer_instructions = """$/m);
  assert.match(toml, /Thân prompt có ""\\"ba nháy""\\" và \\\\ gạch ngược\./);
  assert.match(toml, /^name = "x"$/m);
  const codexHooks = JSON.parse(r(root, ".codex/hooks.json")).hooks;
  assert.match(codexHooks.Stop[0].hooks[0].command, /stop\.mjs" --agent codex$/);
  assert.match(codexHooks.SubagentStop[0].hooks[0].command, /subagent-stop\.mjs" --agent codex$/);

  const gem = JSON.parse(r(root, ".gemini/settings.json"));
  assert.ok(gem.context.fileName.includes("AGENTS.md"));
  const ah = gem.hooks.AfterAgent[0].hooks[0];
  assert.match(ah.command, /--agent gemini$/);
  assert.ok(ah.timeout >= 900000, "Gemini tính timeout bằng ms");
  assert.match(r(root, ".gemini/agents/x.md"), /^tools:\n  - read_file\n/m);

  const ag = JSON.parse(r(root, ".agents/hooks.json"));
  const stop = Object.values(ag)[0].Stop[0];
  assert.match(stop.command, /--agent antigravity$/);
  assert.equal(stop.timeout, 900);
  assert.match(r(root, ".agents/agents/x.md"), /^  - run_command$/m);
});

test("chạy 2 lần cho cùng kết quả, không lệch", () => {
  const root = sample();
  sync({ root });
  const first = render(root);
  const { written } = sync({ root });
  assert.ok(written.length > 0);
  for (const [p, c] of render(root)) assert.equal(String(c), String(first.get(p)), p);
  assert.deepEqual(checkConfig(root, { homeDir: root }), []);
});

test("sửa tay file sinh ra thì checkConfig báo lệch; CRLF không tính là lệch", () => {
  const root = sample();
  sync({ root });
  const p = join(root, ".claude/agents/x.md");
  writeFileSync(p, readFileSync(p, "utf8").replaceAll("\n", "\r\n"));
  assert.deepEqual(checkConfig(root, { homeDir: root }), []);
  writeFileSync(p, readFileSync(p, "utf8") + "sửa tay\n");
  const e = checkConfig(root, { homeDir: root });
  assert.equal(e.length, 1);
  assert.match(e[0], /\.claude\/agents\/x\.md/);
  rmSync(join(root, ".codex/agents/x.toml"));
  assert.equal(checkConfig(root, { homeDir: root }).length, 2);
});

test("xoá agent/skill gốc thì xoá bản sinh cũ, không đụng file không do sync sinh", () => {
  const root = sample();
  w(join(root, ".claude/skills/rieng/SKILL.md"), "tay\n");
  sync({ root });
  rmSync(join(root, "team/agents/x.md"));
  rmSync(join(root, ".agents/skills/s"), { recursive: true });
  sync({ root });
  for (const p of [".claude/agents/x.md", ".codex/agents/x.toml", ".gemini/agents/x.md", ".agents/agents/x.md", ".claude/skills/s/scripts/run.sh"])
    assert.equal(existsSync(join(root, p)), false, p);
  assert.equal(r(root, ".claude/skills/rieng/SKILL.md"), "tay\n");
});

test("capability lạ thì báo lỗi tiếng Việt", () => {
  const root = sample();
  w(join(root, "team/agents/x.md"), "---\nname: x\ndescription: d\ncapabilities: [read, bay]\n---\nb\n");
  assert.throws(() => render(root), /capability.*bay/);
});

test("I1: manifest chứa đường dẫn lạ thì không xoá, chỉ cảnh báo", () => {
  const root = sample();
  sync({ root });
  w(join(root, "victim.txt"), "v\n");
  const mf = join(root, "team/.generated.json");
  const m = JSON.parse(readFileSync(mf, "utf8"));
  m.files.push(".claude/../victim.txt", ".agents/skills/s/SKILL.md", ".claude\\agents\\y.md", "C:/abs.txt");
  writeFileSync(mf, JSON.stringify(m));
  sync({ root });
  assert.equal(r(root, "victim.txt"), "v\n");
  assert.ok(existsSync(join(root, ".agents/skills/s/SKILL.md")));
});

test("I2: thiếu manifest vẫn kiểm lệch khi có team/tool-map.json", () => {
  const root = sample();
  sync({ root });
  rmSync(join(root, "team/.generated.json"));
  const e = checkConfig(root, { homeDir: root });
  assert.equal(e.length, 1);
  assert.match(e[0], /team\/\.generated\.json/);
});

test("I3: script trong scripts/ sao sang dạng LF", () => {
  const root = sample();
  w(join(root, ".agents/skills/s/scripts/run.sh"), "#!/bin/sh\r\necho hi\r\n");
  sync({ root });
  assert.equal(r(root, ".claude/skills/s/scripts/run.sh"), "#!/bin/sh\necho hi\n");
});

test("TOML: ký tự điều khiển được escape; Codex không có sandbox_mode", () => {
  const root = sample();
  w(join(root, "team/agents/x.md"), "---\nname: x\ndescription: d\ncapabilities: [read]\n---\na\u0001b\u007fc\rd\te\n");
  sync({ root });
  const toml = r(root, ".codex/agents/x.toml");
  assert.match(toml, /a\\u0001b\\u007Fc\\u000Dd\te\n"""/);
  assert.doesNotMatch(toml, /sandbox_mode/);
  assert.equal(JSON.parse(r(root, ".gemini/settings.json")).hooks.AfterAgent[0].matcher, undefined);
});

test("frontmatter bỏ escape \\\" trong chuỗi nháy kép", () => {
  assert.equal(frontmatter('---\ndescription: "nói \\"chào\\" nhé"\n---\n').description, 'nói "chào" nhé');
});

test("settings và agent dùng đường dẫn xưởng + dirs từ workshop.local.json", () => {
  const root = sample();
  const s = JSON.parse(r(root, "team/settings.claude.json"));
  s.permissions = { additionalDirectories: ["x"] };
  s.hooks.Stop[0].hooks[0].command = 'node "{{WORKSHOP}}/tools/hooks/stop.mjs" --agent claude';
  w(join(root, "team/settings.claude.json"), JSON.stringify(s));
  w(join(root, "team/agents/x.md"), r(root, "team/agents/x.md") + 'node "{{WORKSHOP}}/tools/gate.mjs"\n');
  const workshop = resolve(here, "..").replaceAll("\\", "/");
  let out = render(root);
  let st = JSON.parse(out.get(".claude/settings.json"));
  assert.equal(st.hooks.Stop[0].hooks[0].command, `node "${workshop}/tools/hooks/stop.mjs" --agent claude`);
  assert.equal(st.permissions.additionalDirectories.length, 1);
  assert.doesNotMatch(st.permissions.additionalDirectories[0], /^~/);
  assert.match(out.get(".claude/agents/x.md"), new RegExp(`node "${workshop}/tools/gate.mjs"`));
  w(join(root, "workshop.local.json"), JSON.stringify({ dirs: ["D:/", "~/a"] }));
  st = JSON.parse(render(root).get(".claude/settings.json"));
  assert.equal(st.permissions.additionalDirectories[0], "D:/");
  assert.match(st.permissions.additionalDirectories[1], /\/a$/);
  assert.doesNotMatch(st.permissions.additionalDirectories[1], /^~/);
});

test("skill trong personal/skills đè skill cùng tên, skill khác giữ nguyên", () => {
  const root = sample();
  w(join(root, ".agents/skills/s/extra.md"), "chung\n");
  w(join(root, ".agents/skills/t/SKILL.md"), "---\nname: t\ndescription: d\n---\nchung\n");
  w(join(root, "personal/skills/s/SKILL.md"), "---\nname: s\ndescription: d\n---\nriêng\n");
  const out = render(root);
  assert.match(out.get(".claude/skills/s/SKILL.md"), /riêng/);
  assert.equal(out.has(".claude/skills/s/extra.md"), false);
  assert.match(out.get(".claude/skills/t/SKILL.md"), /chung/);
});
