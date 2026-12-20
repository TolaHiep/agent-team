---
name: quality-gate
description: Dùng khi chạy hoặc đọc cổng chất lượng tools/gate.mjs: luật PASS/FAIL theo pha, đọc gate-report.json, tạo baseline cho repo cũ, ghi triage báo nhầm bảo mật
---

# Cổng chất lượng

"Xong" chỉ khi gate PASS. Gate là code chấm, fail-closed: lệnh không chạy được, hết giờ, đầu ra rỗng hoặc hỏng đều là FAIL, không bao giờ PASS.

## Chạy

```
node tools/gate.mjs <thư-mục-dự-án> [--phase N --route R] [--baseline]
```

Bỏ `--phase/--route` thì lấy từ state của phiên (`.state/sessions/<mã phiên>.json`, chỉ khi công cụ không cấp mã phiên mới dùng `.state/active.json`; phải khớp dự án). Gate tự dừng sau 840s. Cấu hình dự án ở `.team/gate.config.json` (mẫu `templates/gate.config.json`: `profile`, `test_cmd`, `results` (một object hoặc mảng nhiều file), `timeout_sec`, `web`, `docs`). Test treo quá `timeout_sec` thì bị giết và FAIL.

Trưởng nhóm chạy gate nghiệm thu trong phiên giữ dự án. Agent con Codex có thể có mã luồng riêng nên chỉ bàn giao kết quả test. Nếu state cũ ở pha 4–6 thiếu `phaseId`, trưởng nhóm chạy `node tools/set-state.mjs phase=<pha hiện tại>` rồi chạy lại gate trước khi chuyển pha.

## Luật theo pha

| Pha | Chấm |
|---|---|
| 4 | Khi có `phase4`, dùng `test_cmd` và `results` trong đó cho unit. Từ pha 5 luôn dùng cấu hình gốc đầy đủ. Lệnh test pass. **Test skip = FAIL.** Test hỏng = FAIL |
| 5 | Thêm: phủ AC, ui-audit (web), quét bảo mật |
| 6 | Thêm: mọi file trong `docs` của config phải là file có nội dung; tuyến có test (trừ `docs`) còn cần `.team/report.md` |

- **Phủ AC** (từ `.team/spec.md`, dòng `- AC-01 [P0]: KHI … THÌ hệ thống …`; mã trong tên test phải khớp đầy đủ, `AC-01` và `AC-SEO-01` tính riêng, khai báo trùng mã bị chặn): P0 = 100%, P1 ≥ 80%, tổng ≥ 80%. Tuyến `feature` không có AC nào cũng FAIL. Tuyến khác không có AC thì bỏ qua phần phủ.
- **ui-audit** (chỉ `profile: web`): lỗi C1–C7, C9–C11 là FAIL. C8, C12 chỉ ghi chú. Tuyến giao diện mà thiếu kết quả cũng FAIL.
- **Bảo mật**: chặn khi `severity` critical/high **và** `confidence` high/medium. Công cụ lỗi, thiếu hay đầu ra hỏng là FAIL.
- Tuyến `explore` và `review` luôn PASS. Tư vấn SEO pha 0 được miễn.
- Hồ sơ SEO dùng cổng riêng pha 6. Trước khi làm, khai `node tools/set-state.mjs phase=6 seo_mode=A` trên tuyến `seo` (A/B/C/D theo yêu cầu). CLI và Stop cùng kiểm `.team/seo/` theo mục 8 của skill `seo-geo`, bỏ qua baseline và gate.config. Chạy `node tools/gate.mjs "<dự án>"` trong phiên giữ dự án. Chỉ PASS đúng `phaseId` và `seo_mode` mới được chuyển pha. Mỗi lần khai lại mode hoặc reset vòng sẽ đổi mã lượt.
- Với lỗi `seo:`, giao `seo` sửa đúng tệp, `reviewer` kiểm lại nguồn, `qa` xác minh phần kỹ thuật. PASS xác nhận cấu trúc hồ sơ. Phần “chưa đo” trong notes vẫn là giới hạn khi báo người dùng.
- Stack lạ (MQL5, WinForms…): `test_cmd` chạy script nghiệm thu, script ghi `.team/acceptance.json` dạng `[{ac, pass, skipped}]`; config `results: {"format": "acceptance", "path": ".team/acceptance.json"}`. Gate **xoá `results.path` trước khi chạy `test_cmd`**, nên file viết tay sẽ bị xoá.

## Đọc gate-report.json

`.team/gate-report.json`: `{decision, issues:[{key,msg}], notes, phase, route, at}`.

- Sửa theo `issues`, mỗi `key` là một việc. Lỗi dự án: `test-fail:` `test-skip:` `ac:<id>` `ac-missing` `ac-duplicate` `ac-p1` `ac-total` `ui:` `sec:` `docs:`.
- Key của gate (`run:` `tool:` `route:`), đọc `msg` trước rồi xử lý:

| Key | Thường là | Làm gì |
|---|---|---|
| `run:test-cmd` | Lệnh test không chạy được, hoặc thoát mã ≠ 0 mà không có test hỏng nào | Thường là lỗi build/compile: đọc phần đuôi trong `msg`, sửa code hoặc `test_cmd` |
| `run:test-timeout` / `run:gate-timeout` | Test treo quá `timeout_sec` / hết ngân sách 840s | Tìm test treo, giảm việc, hoặc chỉnh `timeout_sec` |
| `run:no-config` | Thiếu hoặc hỏng `.team/gate.config.json` | Tạo từ `templates/gate.config.json` |
| `run:no-results` / `run:bad-results` | Không có kết quả test, hoặc `results.path`/reporter sai | Sửa `results` trong config, hoặc test thật sự không chạy |
| `run:web-start` | Server web không lên | Sửa `web.start_cmd`/`web.url`, kiểm cổng bị chiếm |
| `run:ui-audit` | ui-audit bị lỗi khi chạy | Đọc `msg`, chạy tay `ui-audit` để thấy lỗi |
| `run:bad-phase` / `route:unknown` | Pha hoặc tuyến sai | Sửa tham số `--phase/--route` hoặc state |
| `tool:<scanner>` | Công cụ quét thiếu, chết, hoặc hết ngân sách thời gian | Sửa môi trường (cài/chạy lại công cụ) |
| `tool:llm` | Chưa có hoặc hỏng `.team/security-findings.json` (lượt săn chưa chạy) | Gọi `security` lượt săn; sạch thì ghi `[]` |
| `run:bad-input` | Lỗi nội bộ của gate (đầu vào chấm sai kiểu) | Không tự sửa: báo người bảo trì xưởng |
| `run:web-pages` | `web.pages` không phải mảng trang không rỗng | Sửa `web.pages` trong config |
| `tool:bad-finding` | `.team/security-findings.json` sai định dạng | Sửa file đó |
| `tool:ui-missing` | Tuyến giao diện chưa có kết quả ui-audit | Chạy ui-audit, kiểm `profile: web` |
| `tool:security-missing` / `tool:docs-missing` | Chưa quét bảo mật / chưa kiểm docs | Chạy gate đúng pha, kiểm `docs` trong config |

- `notes` chỉ để biết, không chặn.
- Hook Stop chặn kết thúc khi FAIL, tối đa `max_rounds` vòng mỗi pha (mặc định 5). Hết vòng vẫn FAIL thì ghi `ATTENTION.md` trong dự án và cho dừng: báo người dùng, đừng tự hạ luật.

## Baseline cho repo cũ (pha 0)

Cần có `.team/gate.config.json` trước (baseline cũng chạy `test_cmd`). Chạy một lần trước khi sửa: `node tools/gate.mjs <dự-án> --phase 5 --route <tuyến> --baseline`. Đã có `baseline.json` thì gate từ chối (mã 2): chỉ xoá tay khi người dùng đồng ý. Ghi `.team/baseline.json` (mảng key) và trả PASS trong `baseline-report.json`. Chỉ `gate-report.json` có `phaseId` khớp lượt vào pha hiện tại mới cho phép lên pha. Từ đó gate bỏ qua đúng các key đó (nợ cũ), chỉ FAIL với lỗi mới. Nợ cũ vẫn liệt kê trong báo cáo cuối. Baseline **không bao giờ che** key `run:` `tool:` `route:` và key phủ AC (`ac:`, `ac-missing`, `ac-p1`, `ac-total`).

## Triage báo nhầm bảo mật

Ghi `.team/security-triage.json`:

```json
[{"key": "sec:semgrep:rule:src/a.js:12", "verdict": "false_positive", "reason": "đầu vào đã qua allowlist ở validate()"}]
```

- `verdict`: `confirmed` hoặc `false_positive`. `false_positive` **thiếu `reason` thì bị bỏ qua**, gate vẫn chặn.
- Người kiểm khác người tìm, và chỉ được gỡ chặn, không thêm. Phán quyết thiếu thì vẫn chặn.
- Quy trình tìm, xác nhận, bác bỏ và mô hình đe doạ: skill `security-audit`.
- Còn `(giả định)` cuối dòng trong mục `## Mô hình đe doạ` ở `plan.md` thì chỉ phát hiện do LLM bị hạ xuống ghi chú; phát hiện của công cụ quét vẫn chặn.
