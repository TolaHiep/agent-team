// Sinh file riêng của Claude Code / Codex / Gemini CLI / Antigravity từ bản gốc trung lập:
// AGENTS.md, .agents/skills/**, team/agents/*.md, team/settings.claude.json, team/tool-map.json.
// File JSON không có chỗ ghi chú, nên danh sách file sinh ra nằm ở team/.generated.json
// (dùng để xoá bản sinh cũ và để check-config phát hiện sửa tay).
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, rmdirSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

export const MARKER = "SINH TỰ ĐỘNG — sửa ở team/ hoặc .agents/ rồi chạy npm run sync";
export const MANIFEST = "team/.generated.json";
const TARGETS = ["claude", "codex", "gemini", "antigravity"];
const hookCmd = (script, agent) =>
  `node "${fileURLToPath(new URL(`./hooks/${script}`, import.meta.url)).replaceAll("\\", "/")}" --agent ${agent}`;
const TIMEOUT_S = 900; // gate tối đa 840 s
const WORKSHOP = fileURLToPath(new URL("..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "");

// Bản settings của máy này: {{WORKSHOP}} -> đường dẫn xưởng, additionalDirectories <- workshop.local.json "dirs" (mặc định thư mục home).
function claudeSettings(root) {
  const s = JSON.parse(readFileSync(join(root, "team", "settings.claude.json"), "utf8").replaceAll("{{WORKSHOP}}", WORKSHOP));
  if (s.permissions?.additionalDirectories) {
    const local = join(root, "workshop.local.json");
    const dirs = existsSync(local) ? JSON.parse(readFileSync(local, "utf8")).dirs : null;
    s.permissions.additionalDirectories = (dirs ?? ["~"]).map(d => d.replace(/^~(?=$|[\\/])/, homedir()).replaceAll("\\", "/"));
  }
  return json(s);
}

// ponytail: line-based front-matter parser, `key: value` only (no nested YAML)
export function frontmatter(text) {
  const m = text.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = line.match(/^([\w-]+):\s*(.*)$/);
    if (!k) continue;
    const v = k[2].trim();
    out[k[1]] = /^".*"$/.test(v) ? v.slice(1, -1).replaceAll('\\"', '"') : v.replace(/^'(.*)'$/, "$1");
  }
  return out;
}

const lf = (s) => s.replace(/\r\n/g, "\n");
const ls = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);
// ponytail: CRLF -> LF theo byte; file nhị phân (có byte 0) giữ nguyên. Chưa có file nhị phân nào trong skill.
const norm = (b) => (b.includes(0) ? b : Buffer.from(b.toString("latin1").replace(/\r\n/g, "\n"), "latin1"));
const json = (o) => JSON.stringify(o, null, 2) + "\n";

function walk(dir, base = dir, out = []) {
  for (const e of ls(dir)) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(relative(base, p).replaceAll("\\", "/"));
  }
  return out;
}

function readAgents(root) {
  return ls(join(root, "team", "agents"))
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => {
      const text = lf(readFileSync(join(root, "team", "agents", e.name), "utf8").replace(/^﻿/, "")).replaceAll("{{WORKSHOP}}", WORKSHOP);
      const fm = frontmatter(text);
      const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/^\n+/, "");
      const caps = (fm.capabilities ?? "").replace(/^\[|\]$/g, "").split(",").map((x) => x.trim()).filter(Boolean);
      return { name: fm.name || e.name.slice(0, -3), description: fm.description ?? "", caps, body };
    });
}

function tools(map, caps, agent, name) {
  return caps.flatMap((c) => {
    if (!map[c]?.[agent]) throw new Error(`Agent ${name}: capability "${c}" không có trong team/tool-map.json`);
    return map[c][agent];
  });
}

// TOML chuỗi nhiều dòng: escape \\, """, và ký tự điều khiển (trừ \n, \t) thành \uXXXX.
const tomlBasic = (s) => s.replaceAll("\\", "\\\\").replaceAll('"""', '""\\"')
  .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0"));
const mdAgent = (a, extra) =>
  `---\nname: ${a.name}\ndescription: ${JSON.stringify(a.description)}\n${extra}---\n<!-- ${MARKER} -->\n\n${a.body}`;
const yamlList = (key, xs) => `${key}:\n${xs.map((x) => `  - ${x}\n`).join("")}`;

// Pure: path (posix, tương đối root) -> nội dung (string, hoặc Buffer cho file skill phụ trợ).
export function render(root) {
  const out = new Map();
  const map = JSON.parse(readFileSync(join(root, "team", "tool-map.json"), "utf8"));
  const agents = readAgents(root);

  // Claude
  const claude = join(root, "CLAUDE.md");
  const current = existsSync(claude) ? readFileSync(claude, "utf8") : "";
  const status = current.match(/^## TRẠNG THÁI\r?\n(?:[^\r\n]*\r?\n)*?- Hồ sơ:[^\r\n]*(?:\r?\n)+/u)?.[0] ?? "";
  out.set("CLAUDE.md", `${status}<!-- ${MARKER} -->\n@AGENTS.md\n`);
  out.set(".claude/settings.json", claudeSettings(root));
  // Skill trong personal/skills (cá nhân hoá, không commit) đè skill cùng tên của xưởng.
  const personal = join(root, "personal", "skills");
  const own = new Set(existsSync(personal) ? ls(personal).filter(e => e.isDirectory()).map(e => e.name) : []);
  const files = [...walk(join(root, ".agents", "skills")).filter(f => !own.has(f.split("/")[0])).map(f => [join(root, ".agents", "skills", f), f]),
    ...(own.size ? walk(personal).map(f => [join(personal, f), f]) : [])];
  for (const [src, f] of files) {
    const buf = readFileSync(src);
    // SKILL.md và script (scripts/) luôn LF để bash chạy được dù cây làm việc nguồn là CRLF; file khác giữ nguyên byte.
    out.set(`.claude/skills/${f}`, f.endsWith("/SKILL.md") ? lf(buf.toString("utf8")) : /(^|\/)scripts\//.test(f) ? norm(buf) : buf);
  }
  for (const a of agents) out.set(`.claude/agents/${a.name}.md`, mdAgent(a, `tools: ${tools(map, a.caps, "claude", a.name).join(", ")}\n`));

  // Codex: không có danh sách tool.
  for (const a of agents)
    out.set(`.codex/agents/${a.name}.toml`,
      `# ${MARKER}\nname = ${JSON.stringify(a.name)}\ndescription = ${JSON.stringify(a.description)}\n` +
      `developer_instructions = """\n${tomlBasic(a.body)}"""\n`);
  const group = (script, agent) => [{ hooks: [{ type: "command", command: hookCmd(script, agent), timeout: TIMEOUT_S }] }];
  out.set(".codex/hooks.json", json({ hooks: { Stop: group("stop.mjs", "codex"), SubagentStop: group("subagent-stop.mjs", "codex") } }));

  // Gemini: timeout tính bằng ms, không có SubagentStop.
  out.set(".gemini/settings.json", json({
    context: { fileName: ["AGENTS.md"] },
    hooks: { AfterAgent: [{ hooks: [{ name: "agent-team-gate", type: "command", command: hookCmd("stop.mjs", "gemini"), timeout: TIMEOUT_S * 1000 }] }] },
  }));
  for (const a of agents) out.set(`.gemini/agents/${a.name}.md`, mdAgent(a, yamlList("tools", tools(map, a.caps, "gemini", a.name))));

  // Antigravity: Stop là danh sách handler trực tiếp, timeout tính bằng giây, không có SubagentStop.
  out.set(".agents/hooks.json", json({ "agent-team-gate": { Stop: [{ type: "command", command: hookCmd("stop.mjs", "antigravity"), timeout: TIMEOUT_S }] } }));
  for (const a of agents)
    out.set(`.agents/agents/${a.name}.md`, mdAgent(a, yamlList("tools", tools(map, a.caps, "antigravity", a.name)) + "mainAgent: false\nsubagent: true\n"));

  out.set(MANIFEST, json({ _note: MARKER, files: [...out.keys()].sort() }));
  return out;
}

// Chỉ xoá đường dẫn đúng vùng sinh ra; manifest có thể bị sửa tay. Không bao giờ .agents/skills/.
const OWNED = ["CLAUDE.md", ".claude/settings.json", ".claude/skills/", ".claude/agents/", ".codex/agents/", ".codex/hooks.json",
  ".gemini/settings.json", ".gemini/agents/", ".agents/agents/", ".agents/hooks.json", MANIFEST];
const removable = (p) => typeof p === "string" && !p.includes("\\") && !/^[a-z]:|^\//i.test(p) &&
  !p.split("/").includes("..") && OWNED.some((o) => (o.endsWith("/") ? p.startsWith(o) && p.length > o.length : p === o));

const targetOf = (p) =>
  p === "CLAUDE.md" || p.startsWith(".claude/") ? "claude"
  : p.startsWith(".codex/") ? "codex"
  : p.startsWith(".gemini/") ? "gemini"
  : p.startsWith(".agents/") ? "antigravity" : null;


export function drift(root) {
  if (!existsSync(join(root, "team", "tool-map.json"))) return []; // không phải xưởng dùng sync
  const errors = [];
  const files = render(root);
  for (const [p, c] of files) {
    const f = join(root, p);
    if (!existsSync(f)) errors.push(`File sinh tự động bị thiếu: ${p} (chạy npm run sync)`);
    else if (!norm(readFileSync(f)).equals(norm(Buffer.from(c)))) errors.push(`File sinh tự động bị sửa tay hoặc chưa sync: ${p} (chạy npm run sync)`);
  }
  for (const dir of [".claude/agents", ".codex/agents", ".gemini/agents", ".agents/agents"]) {
    for (const e of ls(join(root, dir))) {
      const p = dir + "/" + e.name;
      if (e.isFile() && /\.(md|toml)$/.test(e.name) && !files.has(p)) errors.push(`Vai trò ngoài nguồn: ${p}`);
    }
  }
  return errors;
}

export function sync({ root, targets = TARGETS }) {
  root = resolve(root);
  const files = render(root);
  const mf = join(root, MANIFEST);
  const old = existsSync(mf) ? JSON.parse(readFileSync(mf, "utf8")).files ?? [] : [];
  for (const p of old) {
    if (files.has(p)) continue;
    if (!removable(p)) { console.error(`Cảnh báo: bỏ qua đường dẫn lạ trong ${MANIFEST}: ${p}`); continue; }
    if (!targets.includes(targetOf(p))) continue;
    rmSync(join(root, p), { force: true });
    // dọn thư mục rỗng do bản sinh cũ để lại
    for (let d = dirname(join(root, p)); d !== resolve(root); d = dirname(d)) {
      try { rmdirSync(d); } catch { break; }
    }
  }
  const written = [];
  for (const [p, c] of files) {
    if (p !== MANIFEST && !targets.includes(targetOf(p))) continue;
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
    written.push(p);
  }
  return { written };
}

const same = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && same(resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  const { written } = sync({ root: resolve(process.argv[2] ?? ".") });
  console.log(`Đã sinh ${written.length} file`);
}
