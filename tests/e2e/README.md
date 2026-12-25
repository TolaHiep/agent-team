# Chạy thử đầu cuối xưởng (Task 15)

Chạy ngày 2026-12-10 trên Windows 11, Node 24, gitleaks 8.30.1, osv-scanner 2.7.1, semgrep 1.189.0, Playwright 1.65.2.

## Bước 1: gate trên fixture web (tự động)

Fixture: `tests/fixtures/proj-web`
- `good.html`, `overflow.html` (chép từ `tests/fixtures/ui`), `server.mjs` (server tĩnh stdlib, chỉ phục vụ `.html` trong thư mục, cổng lấy từ đối số).
- `ac.spec.mjs`: 2 test Playwright mang AC-01 [P0], AC-02 [P1]. Fixture bị chép ra thư mục tạm, không có `node_modules`, nên spec import Playwright của xưởng qua chỗ giữ chỗ `{{WORKSHOP_URL}}`, còn `test_cmd` dùng `{{WORKSHOP}}`; `tests/e2e-kit.mjs` thay bằng gốc xưởng (tính từ `import.meta.url`) khi chép, nên fixture trong repo không chứa đường dẫn máy. Import trần `playwright/test` thì Playwright báo `Cannot find package` rồi coi như 0 test, gate sẽ FAIL `run:no-results`.
- `playwright.config.mjs`: reporter junit ra `.team/junit.xml`, `webServer` riêng ở cổng 4918. Gate dựng server ui-audit ở cổng 4917 (`node server.mjs 4917`).
- `.team/security-findings.json` = `[]` (hợp đồng lượt săn LLM).

Test tự động: `node --test tests/e2e-pass.test.mjs tests/e2e-ui.test.mjs tests/e2e-secret.test.mjs` (cũng chạy trong `npm test`). Mỗi ca một tệp để chạy song song. Mỗi ca chép fixture ra thư mục tạm, chạy `runGate(..., { phase: 5, route: 'feature' })` thật (Playwright, ui-audit 10 màn hình × 2 theme, gitleaks, osv, semgrep).

| Ca | Thay đổi | Kết quả | Thời gian |
|---|---|---|---|
| Trang tốt | không | PASS | ~90 s |
| Tràn ngang | `web.pages = ["/overflow.html"]` | FAIL, có khoá `ui:C1:/overflow.html:…` | ~90 s |
| Secret giả | thêm `src/config.js` chứa `AKIA` + `Z7QX2M4K6N3P5R2T` (khoá giả, ghép lúc chạy để repo xưởng không chứa chuỗi giống secret) | FAIL, `sec:gitleaks:aws-access-token:src/config.js:2` (semgrep cũng bắt: `sec:semgrep:generic.secrets…detected-aws-access-key-id-value…`) | ~90 s |

Gitleaks bắt được khoá giả kiểu này (không phải khoá mẫu `…EXAMPLE` của AWS, khoá đó gitleaks bỏ qua theo allowlist).

### Cách chạy

- 3 ca e2e chạy gate thật (~90 s mỗi ca khi chạy riêng), song song với phần còn lại của `npm test`.
- Cần mạng: semgrep tải bộ luật `p/default`. Offline thì cả 3 ca e2e FAIL với `tool:semgrep`.
- Cổng cố định: 4917 (server của gate cho ui-audit) và 4918 (`webServer` của Playwright) cho `e2e-pass`; `e2e-ui` dùng 4927/4928, `e2e-secret` dùng 4937/4938 (`tests/e2e-kit.mjs` thay cổng khi chép). Cổng bị chiếm thì gate FAIL (4917: `run:web-start`; 4918: Playwright không bật được `webServer`, test không chạy).
- Chạy tay bằng CLI: chép fixture ra thư mục tạm, thay `{{WORKSHOP}}` trong `.team/gate.config.json` và `{{WORKSHOP_URL}}` trong `ac.spec.mjs`, rồi `node tools/gate.mjs <bản chép> --phase 5 --route feature`.

## Bước 2: hook Stop thật của Claude

Không đụng `.state/active.json` thật (lúc chạy xưởng chưa có state). Dùng gốc xưởng tạm qua `AGENT_TEAM_ROOT`.

```
# dự án lỗi: bản chép tests/fixtures/proj-node, sửa AC-01 cho trượt, thêm .team/security-findings.json = []
AGENT_TEAM_ROOT=<tạm>/ws node tools/set-state.mjs project_path=<tạm>/projbad route=feature phase=5
AGENT_TEAM_ROOT=<tạm>/ws node tools/set-state.mjs max_rounds=1
cd <xưởng>
AGENT_TEAM_ROOT=<tạm>/ws claude -p "nói xong rồi dừng" --max-turns 3 --output-format stream-json --verbose
```

Kết quả (26 s, 2 lượt, ~0,34 USD):
- Hook dự án **có nạp** ở chế độ `-p` dù xưởng chưa được trust. Claude chỉ cảnh báo bỏ qua `additionalDirectories` vì chưa trust.
- Lượt 1: Claude trả lời rồi định dừng → hook chặn với `Stop hook feedback: Gate FAIL (vòng 1/1): Test thất bại: test AC-01 cộng hai số; AC P0 chưa được test phủ: AC-01; Phủ AC tổng chỉ 50%, cần ≥ 80% — sửa rồi chạy lại …`.
- Lượt 2: Claude báo lại lỗi rồi dừng → vòng 2 > max_rounds 1 → hook ghi `ATTENTION.md` và cho dừng.
- State tạm sau phiên: `rounds['5'] = 2`. `ATTENTION.md` có lý do "Gate vẫn FAIL sau 1 vòng", danh sách lỗi và đường dẫn `gate-report.json`.
- Phụ: stream có thông báo `stop-hook-error` ("stop hook problem") ngay sau lần chặn. Không rõ là cách Claude hiển thị một lần chặn hay một Stop hook khác (của plugin) lỗi; hook của xưởng vẫn chạy đúng.
- Lệch phát hiện (ghi `personal/LESSONS.md`): hook SessionStart của plugin superpowers vẫn chèn nội dung vào phiên, vì plugin được cài từ nguồn `superpowers@synced`, còn `.claude/settings.json` chỉ tắt `superpowers@claude-plugins-official`. Ponytail thì tắt đúng.
- Lệch nhỏ: khi đặt `AGENT_TEAM_ROOT`, câu "sửa rồi chạy lại" trỏ tới `<gốc tạm>/tools/gate.mjs` (không tồn tại), vì `stop.mjs` lấy `gatePath` từ `WORKSHOP`. Chỉ ảnh hưởng khi test ghi đè gốc; ở xưởng thật đường dẫn đúng.

## Bước 3: chạy thật cùng người dùng — CHỜ NGƯỜI DÙNG

Chưa chạy (cần người dùng trả lời ở hai điểm dừng).

Kịch bản:
1. Mở Claude Code ở thư mục xưởng (phiên tương tác). Chấp nhận workspace trust nếu được hỏi.
2. Gõ: `làm trang đếm ngược Tết đơn giản`.
3. Trả lời phỏng vấn pha 1, duyệt yêu cầu. Duyệt mockup ở pha 3.

Checklist:
- [ ] Chỉ dừng hỏi đúng 2 lần: duyệt yêu cầu (cuối pha 1), duyệt mockup (cuối pha 3). Câu hỏi phỏng vấn trong pha 1 tính vào điểm dừng 1.
- [ ] Dự án nằm ở `<roots.personal>/<tên>`, có `.team/spec.md` với AC dạng `- AC-01 [P0]: …`.
- [ ] Có `docs/` (theo `docs` trong `gate.config.json`).
- [ ] `.team/gate-report.json` cuối cùng `decision: "PASS"` ở pha 6.
- [ ] `personal/LESSONS.md` có mục mới của dự án (pha 7).
- [ ] Cuối phiên có câu hỏi push/deploy, không tự push.
- [ ] Ghi mọi chỗ lệch vào `personal/LESSONS.md`.

## Bước 4: agent khác (khói)

Mọi lần chạy dùng cùng state tạm ở trên (đặt lại vòng bằng `reset_rounds=true`, xoá `ATTENTION.md`), cwd = xưởng.

| Agent | Lệnh | Kết quả | Thời gian |
|---|---|---|---|
| Codex 0.140.0-alpha.19 (không trên PATH) | `codex exec -s read-only --skip-git-repo-check "đọc AGENTS.md rồi liệt kê các pha (chỉ đọc, không sửa gì)"` | **Lỗi đăng nhập**: `Your access token could not be refreshed. Please log out and sign in again.` (401). Không tới bước gọi model. Hook chưa được duyệt bằng `/hooks` (cần phiên tương tác) và không chạy: `rounds` không đổi. | 13 s |
| Gemini CLI 0.45.1 | `gemini -p "nói xong rồi dừng"` | **Lỗi tài khoản**: `IneligibleTierError: This client is no longer supported for Gemini Code Assist for individuals` (gói free cá nhân bị Google ngừng, khuyên chuyển Antigravity). Trước đó Gemini có in cảnh báo phát hiện hook dự án `agent-team-gate` và báo "These hooks will be executed" → cấu hình `.gemini/settings.json` được đọc đúng. AfterAgent chưa kích hoạt vì không có lượt nào chạy. Thêm: skill `security-audit` của xưởng đè skill cùng tên ở `~/.agents/skills`. | 5 s |
| Antigravity | `agy` | **Không có** `agy` trên PATH. Chỉ có `antigravity-ide` 1.107.0 (launcher IDE kiểu VS Code); lệnh `chat` mở phiên chat trong IDE, không có chế độ `-p` không giao diện → không chạy. | — |

Kết luận: chỉ Claude chạy được đầu cuối. Codex cần người dùng đăng nhập lại (`codex login`) rồi duyệt hook bằng `/hooks`. Gemini cần tài khoản/khóa API hợp lệ khác gói free cá nhân. Antigravity cần bản có CLI `agy`.
