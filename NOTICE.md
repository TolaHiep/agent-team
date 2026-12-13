# NOTICE

## Nguồn chuyển thể

- spec-kit (MIT, Copyright GitHub, Inc.): github/spec-kit commit 27e16416ee39fe55ab38310044b47a137490c47b. Chuyển thể clarify, checklist, analyze thành `.agents/skills/spec-clarify`.
- BMAD-METHOD review prompts (MIT, Copyright (c) 2025 BMad Code, LLC): bmad-code-org/BMAD-METHOD commit 5b9138e610fb5f9d16e302b4be3f5f031f440864. Chuyển thể edge-case-hunter, verification-gap, claims-check, deletion-check, triage thành `.agents/skills/code-review-passes`.
- cloudflare/security-audit-skill (MIT, Copyright (c) 2025-2026 Cloudflare, Inc.): commit b76cf16b6b6b9d386f37ca15dbc8b4d292c9a7f6. Chuyển thể SKILL, THREAT-MODEL, DIFF-REVIEW, prompt-parts thành `.agents/skills/security-audit`.
- superpowers 7.0.2 (MIT, Copyright (c) 2025 Jesse Vincent): bản cài cục bộ, chép test-driven-development (thành `tdd`), subagent-driven-development, verification-before-completion, requesting-code-review vào `.agents/skills/`, sửa chỗ "human partner" theo luật xưởng.
- ponytail 4.8.4 (MIT, Copyright (c) 2026 DietrichGebert): bản cài cục bộ, chuyển thể thành `.agents/skills/lean-code`.
- claude-plugins-official pr-review-toolkit (Apache-2.0): anthropics/claude-plugins-official commit 4e594c24ccc40b701c7e2966896132f353cb8503. Chuyển thể silent-failure-hunter vào `.agents/skills/code-review-passes`.
- humanizer 3.1.0 (MIT, Copyright (c) 2025 Siqi Chen): bản cài cục bộ, chép SKILL.md vào `.agents/skills/humanizer`; đã sửa frontmatter (chỉ giữ name, description).
- frontend-design 1.1.1 (Apache-2.0, Anthropic, claude-plugins-official): bản cài cục bộ, chép SKILL.md vào `.agents/skills/frontend-design`; đã sửa frontmatter (bỏ license).
- Playwright Test Agents (Apache-2.0, Microsoft): planner/generator/healer từ gói `playwright` 1.65.2 cài trong `node_modules` (`lib/agents/`), chuyển thể thành `.agents/skills/playwright-uat`. Healer đã đổi: cấm `test.fixme`/`test.skip`.
- marketingskills (MIT, Copyright (c) 2025 Corey Haines): coreyhaines31/marketingskills commit 64d38bd2457a813a7c8db1f2f7d0a0cd87bdecb1. Chép nguyên văn `seo-audit` và `ai-seo` (kèm `references/`, `scripts/check-ai-crawlers.mjs`, bỏ `evals/`) vào `.agents/skills/seo-geo/upstream/`; đổi tên SKILL.md thành GUIDE.md để không bị nhận là skill riêng.
- web-quality-skills (MIT, Copyright (c) 2026 Addy Osmani): addyosmani/web-quality-skills commit afa8da942115f2961fdbfa80807ea0b232ff6c00. Chép `seo` (kèm `references/`) vào `.agents/skills/seo-geo/upstream/web-seo/`, SKILL.md đổi thành GUIDE.md.
- semrush-antigravity-plugin (Apache-2.0, Copyright 2026 Semrush Inc.): semrush/semrush-antigravity-plugin commit 394ed49eeb0d65fabe3905763e5efceb0162614a. Chép nguyên văn `content-brief`, `serp-analysis`, `competitor-gap`, `internal-link-audit`, `schema-markup` vào `.agents/skills/seo-geo/upstream/semrush/`, SKILL.md đổi thành GUIDE.md; không lấy MCP server. Cách dùng khi không có gói Semrush ghi ở `seo-geo/SKILL.md`.

## Công cụ

Kiểm bằng `node tools/doctor.mjs`. Cách đã cài (2026-12-10, Windows 11):

- playwright, @axe-core/playwright: `npm install`, rồi `npx playwright install chromium`.
- gitleaks 8.30.1: `winget install --id Gitleaks.Gitleaks -e` (alias nằm ở `%LOCALAPPDATA%\Microsoft\WinGet\Links`).
- osv-scanner 2.7.1: `winget install --id Google.OSVScanner -e` (cùng thư mục Links).
- semgrep 1.189.0: `pip install semgrep` (chạy được trên Windows, không cần wrapper Docker).
  Nếu sau này lỗi: tạo wrapper `semgrep.cmd` chứa `docker run --rm -v "%cd%:/src" semgrep/semgrep semgrep %*` và đặt vào một thư mục trong PATH.

## Giấy phép

Toàn văn giấy phép và dòng bản quyền của từng nguồn nằm trong thư mục `LICENSES/` (MIT: superpowers, ponytail, BMAD-METHOD, spec-kit, cloudflare-security-audit-skill; MIT: humanizer; MIT: marketingskills, web-quality-skills; Apache-2.0: frontend-design, pr-review-toolkit, Playwright, kèm `playwright-NOTICE.txt`; Apache-2.0: semrush-antigravity-plugin, kèm `semrush-antigravity-plugin-NOTICE.txt`). pr-review-toolkit (anthropics/claude-plugins-official) chỉ có bản Apache-2.0 chuẩn, không có dòng bản quyền riêng; ghi công: Anthropic, claude-plugins-official, commit 4e594c24.
