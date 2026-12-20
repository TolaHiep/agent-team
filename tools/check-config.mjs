import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { frontmatter, drift } from "./sync-adapters.mjs";

const ls = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

export function checkConfig(root, { homeDir = homedir() } = {}) {
  const errors = [];

  // settings + hook scripts
  const sp = join(root, ".claude", "settings.json");
  if (existsSync(sp)) {
    let s;
    try { s = JSON.parse(readFileSync(sp, "utf8")); }
    catch (e) { errors.push(`.claude/settings.json không phải JSON hợp lệ: ${e.message}`); }
    for (const [ev, groups] of Object.entries(s?.hooks ?? {})) {
      if (!Array.isArray(groups)) { errors.push(`Hook ${ev} phải là mảng`); continue; }
      for (const g of groups) {
        if (!g || typeof g !== "object" || !Array.isArray(g.hooks)) { errors.push(`Hook ${ev} có nhóm không hợp lệ`); continue; }
        for (const h of g.hooks) {
          if (!h || typeof h !== "object") { errors.push(`Hook ${ev} có mục không hợp lệ`); continue; }
          if (h.type !== "command") continue;
          const m = String(h.command ?? "").match(/"([^"]+\.(?:mjs|cjs|js|py|ps1|sh))"|(\S+\.(?:mjs|cjs|js|py|ps1|sh))(?=\s|$)/i);
          const p = m?.[1] ?? m?.[2];
          if (!p) errors.push(`Hook không có đường dẫn script: ${h.command}`);
          else if (!existsSync(p)) errors.push(`Hook trỏ tới file không tồn tại: ${p}`);
        }
      }
    }
  }

  // skills
  const skillsDir = join(root, ".agents", "skills");
  for (const d of ls(skillsDir)) {
    const f = join(skillsDir, d, "SKILL.md");
    if (!existsSync(f)) { errors.push(`Skill ${d} thiếu SKILL.md`); continue; }
    const fm = frontmatter(readFileSync(f, "utf8"));
    if (fm.name && fm.name !== d) errors.push(`Skill ${d}: name "${fm.name}" không khớp tên thư mục`);
    for (const k of ["name", "description"]) if (!fm[k]) errors.push(`Skill ${d} thiếu frontmatter "${k}"`);
  }

  // agents
  const agentsDir = join(root, "team", "agents");
  if (existsSync(join(root, "team", "tool-map.json"))) {
    for (const name of ["explorer","ba","architect","ui-designer","coder","reviewer","security","qa","writer","seo"]) {
      if (!existsSync(join(agentsDir, name + ".md"))) errors.push(`Thiếu nguồn vai trò team/agents/${name}.md`);
    }
  }
  for (const f of ls(agentsDir).filter((x) => x.endsWith(".md"))) {
    const text = readFileSync(join(agentsDir, f), "utf8");
    const fm = frontmatter(text);
    if (fm.name && fm.name + ".md" !== f) errors.push(`Agent ${f} có tên không khớp: ${fm.name}`);
    for (const k of ["name", "description"]) if (!fm[k]) errors.push(`Agent ${f} thiếu frontmatter "${k}"`);
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^Đọc skill:?\s+(.+?)(?:\s+trước khi làm)?\.?\s*$/);
      if (!m) continue;
      for (const name of m[1].split(",").map((x) => x.trim()).filter(Boolean)) {
        const ok = [join(root, ".agents", "skills"), join(root, "personal", "skills"), join(homeDir, ".claude", "skills")]
          .some((b) => existsSync(join(b, name, "SKILL.md")));
        if (!ok) errors.push(`Agent ${f} tham chiếu skill không tồn tại: ${name}`);
      }
    }
  }
  // file sinh bởi sync-adapters phải khớp bản gốc
  try { errors.push(...drift(root)); }
  catch (e) { errors.push(`Không sinh lại được cấu hình agent: ${e.message}`); }
  return errors;
}

const same = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && same(resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  const errs = checkConfig(process.argv[2] ?? ".");
  console.log("Khả năng theo cấu hình xưởng. Chạy node tools/gate.mjs <dự-án> nếu hook không hoạt động.");
  console.log("Codex | list_agent_models khi runtime hỗ trợ | đo qua start/finish nếu xác minh được phiên con | Stop + SubagentStop khi đã duyệt | gate.mjs");
  console.log("Claude Code | kế thừa model | chưa đo token con | Stop + SubagentStop | gate.mjs");
  console.log("Gemini CLI | kế thừa model | chưa đo token con | AfterAgent, thiếu SubagentStop | gate.mjs sau từng task");
  console.log("Antigravity | kế thừa model | chưa đo token con | Stop trên CLI hoặc IDE ≥ 2.5.5, thiếu SubagentStop | gate.mjs sau từng task");
  if (errs.length) { console.error(errs.join("\n")); process.exit(1); }
  console.log("Cấu hình hợp lệ");
}
