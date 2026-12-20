# Chọn model và vận hành SEO/GEO

## Chọn model khi giao việc

1. Trên Codex, gọi `list_agent_models` trước mỗi lượt giao. Dùng kết quả nguyên văn trong `catalog` hoặc chuyển sang mảng có `id`, `description`, `efforts`. Nếu runtime công bố danh sách quyền hẹp hơn, truyền các ID vào `allowedModels`.
2. Từ thư mục xưởng, gửi JSON qua stdin cho `node tools/select-model.mjs`. Ví dụ PowerShell dưới đây minh họa lượt thiếu danh mục. Đặt `capabilities.catalog`, `capabilities.model`, `capabilities.reasoning_effort` hoặc `capabilities.fork_turns` thành `false` khi runtime thiếu khả năng tương ứng.

   ```powershell
   '{"adapter":"codex","task":{"id":"T1-review","role":"reviewer","difficulty":"medium","risk":"low","context":"short"},"catalog":null}' | node tools/select-model.mjs
   ```

3. Gọi `spawn_agent` với đúng vai trò và các tham số trong `spawn`. `{}` dùng mặc định của adapter. `null` dừng lượt giao lại. Khi dùng `fork_turns: "none"`, gửi đường dẫn tuyệt đối, mục tiêu, AC, phạm vi sửa, quyết định liên quan và lệnh kiểm.
4. Sau lượt giao, gửi lại đầu vào qua `node tools/select-model.mjs --log`. Nếu có số sử dụng thực tế, thêm các số nguyên có sẵn vào `usage` với khoá `input_tokens`, `output_tokens`, `cached_tokens`, `reasoning_tokens`, `total_tokens`. Nhật ký `.state/model-routing/<mã-phiên>.jsonl` hoặc `active.jsonl` ghi mã việc, vai trò, lựa chọn, lý do, lần thử và số sử dụng được cung cấp. Giữ prompt, kết quả chi tiết và bí mật ngoài nhật ký.

CLI chọn theo tín hiệu trong mô tả runtime, quyền và mức suy luận được công bố. `difficulty` và `risk` nhận `low`, `medium`, `high`. `context` nhận `short`, `normal`, `long`. Với `long`, CLI giữ nguyên ngưỡng năng lực và thứ tự ưu tiên mức suy luận, rồi ưu tiên model hỗ trợ ngữ cảnh dài trong nhóm đủ điều kiện. Mô tả mơ hồ có thể dẫn đến kế thừa. Các tín hiệu này chỉ phục vụ phân việc. Chi phí thực tế và chất lượng đầu ra cần bằng chứng riêng. Claude Code, Gemini CLI và Antigravity hiện kế thừa cấu hình agent.

Khi xác nhận agent thiếu năng lực, kiểm phần đã làm và tác dụng phụ, tra lại danh mục rồi giữ nguyên `task.id`. Thêm `retry: {"attempt":2,"capabilityGap":true,"sideEffectsReviewed":true,"remainingOnly":true,"previous":{"model":"ID đã dùng"}}`. Model giao lại phải đạt ngưỡng năng lực của lượt giao lại và có điểm năng lực cao hơn model trước. CLI giữ chỗ tối đa một lượt trước khi trả `spawn`. Chỉ giao phần còn thiếu rồi ghi `--log` với đầu vào giao lại. `retry-logged` xác nhận đã ghi nhật ký.

## Hồ sơ SEO/GEO chính thức

Tư vấn nhanh ở pha 0. Với báo cáo, kế hoạch, brief hoặc bài viết, trưởng nhóm `attach` repo với `--route seo` hoặc tạo dự án SEO nếu chỉ có URL. Chạy các lệnh từ gốc xưởng trong cùng phiên trưởng nhóm.

```powershell
node tools/new-project.mjs attach 'D:/du-an/shop' --route seo
node tools/set-state.mjs phase=6 seo_mode=A
```

Giao `phaseId` vừa in cùng chế độ và URL cho `seo`. Khai lại `seo_mode` tạo lượt mới. Khi sửa hồ sơ trong cùng lượt, giữ state hiện tại. Tuyến SEO dùng hồ sơ riêng, bỏ các bước baseline, GitNexus, cấu hình gate phát triển và writer.

Đặt các tệp dưới `.team/seo/`. Dòng đầu mỗi tệp Markdown là `<!-- seo:A:ma-luot -->`, thay A và `ma-luot` bằng chế độ và `phaseId` của lượt hiện tại. `context.md` ghi loại site, mục tiêu, thị trường và giới hạn. Các đề mục bắt buộc dùng `##`, mỗi giá trị ở dòng sau. Dùng `###` cho mục con.

| Chế độ | Tệp và nội dung gate kiểm |
|---|---|
| A. Audit kỹ thuật | `audit-YYYY-MM-DD.md` có `URL` HTTP(S), `Bằng chứng`, `Ưu tiên`, `Cách xử lý`. |
| B. GEO | `audit-YYYY-MM-DD.md` có `Nguồn`, `Mẫu`, `Nhắc`, `Trích`, `Đề xuất`. Ví dụ giả: mẫu `4` và ba tỷ lệ `2/4`, `1/4`, `0/4`. Thiếu dữ liệu thì điền `Chưa đo vì …` với lý do thực tế vào từng mục thiếu. Khi thiếu cả mẫu lẫn nguồn, ghi lý do ở cả hai mục. |
| C. Chiến lược | `keywords.md` có bảng `Cụm từ khoá`, `Ý định`, `Trang đích` và hàng phân cách Markdown. Ví dụ `\| trà xanh \| mua \| /tra \|`. `briefs/<slug>.md` có `Brief`. |
| D. Bài viết | `content/<slug>.md` có `Title`, `Description`, `Slug`, `Liên kết` (URL HTTP(S) hoặc đường dẫn như `/tra`), `Bài viết`. |

Slug tệp dùng chữ thường ASCII, số, gạch ngang hoặc gạch dưới. Giữ mỗi tệp dưới 4 MiB. Thêm `## Nguồn` cho số liệu với URL hoặc tên tệp bằng chứng, kèm kỳ và ngày. Với audit hoặc brief, chọn checklist theo loại site. Chẳng hạn, trang chi nhánh kiểm địa chỉ, giờ mở cửa và `LocalBusiness`. Trang sản phẩm kiểm canonical của biến thể và `Product`/`Offer`. Brief bài hướng dẫn nối đến danh mục, trang chủ đề và bài liên quan. Xem [checklist và mẫu chính thức](../.agents/skills/seo-geo/SKILL.md).

Sau khi reviewer xác minh nội dung và QA tái hiện phần kỹ thuật, ghi `handoff.json` với kết quả thật. Ví dụ minh họa cho A:

```json
{
  "mode": "A",
  "phaseId": "ma-luot",
  "outputs": ["audit-2026-12-19.md"],
  "technical": true,
  "reviewer": {"status": "PASS", "evidence": "Đối chiếu canonical với crawl.json."},
  "qa": {"status": "PASS", "evidence": "Tái hiện lỗi canonical trên mẫu HTML cục bộ."}
}
```

Liệt kê mọi đầu ra trong `outputs`. Gate tự kiểm `context.md`. Chế độ A luôn cần QA. Các chế độ khác chỉ dùng `technical: false` và bỏ `qa` khi hồ sơ không có phần kỹ thuật. Với việc cần sửa ứng dụng, ghi “Việc cho coder” kèm URL, tệp, thay đổi, cách kiểm và ưu tiên. Chỉ mở tuyến sửa sau khi người dùng đồng ý.

```powershell
node tools/gate.mjs 'D:/du-an/shop'
```

CLI và hook Stop kiểm cấu trúc, bằng chứng khai báo và mã lượt. Trưởng nhóm đọc `.team/gate-report.json`, xử lý khóa `seo:*` nếu FAIL và đọc `notes` để báo các mục chưa đo. Chỉ lên pha 7 khi PASS đúng lượt và chế độ. Reviewer chịu trách nhiệm đối chiếu nguồn với nhận định.

## Lệnh thu thập và đo

```powershell
node .agents/skills/seo-geo/scripts/crawl.mjs https://shop.example/
node .agents/skills/seo-geo/scripts/page-signals.mjs https://shop.example/ --raw
node .agents/skills/seo-geo/scripts/metrics.mjs mau.json
node .agents/skills/seo-geo/scripts/metrics.mjs gsc gsc.csv 2026-10 gsc.csv
node .agents/skills/seo-geo/scripts/metrics.mjs ga4 ga4.csv 2026-10 ga4.csv
```

Thay URL minh họa bằng URL công khai được yêu cầu khảo sát. Crawl dùng Chromium đọc HTML tĩnh, theo robots và cùng origin. Mặc định dừng ở 50 trang hoặc 100 yêu cầu tổng, tối đa một yêu cầu mỗi giây và 15 giây mỗi yêu cầu. Đọc các mục URL lỗi, canonical, metadata trùng, liên kết hỏng, độ sâu, URL chỉ thấy trong sitemap và phần chưa khảo sát.

Trường `indexable` xét chỉ thị robots chung và chỉ thị dành cho Googlebot trong thẻ meta và header `X-Robots-Tag`. Chỉ thị dành riêng cho bot khác được bỏ qua khi tính trường này. Crawl xuất `indexed: null` vì chưa đo trạng thái lập chỉ mục thực tế. Dùng `page-signals.mjs --raw` để so sánh HTML gốc và trang sau khi chạy JavaScript từ cùng phản hồi. Kết quả có riêng `robotsMeta` và `googlebotMeta`.

`--probe` của `check-ai-crawlers.mjs` mô phỏng User-Agent. URL probe và các bước chuyển hướng khi tải robots hoặc probe phải cùng origin với URL đích. Công cụ kiểm IP công khai trước mỗi kết nối. Mỗi yêu cầu mặc định có 8 giây từ tra DNS đến đọc xong và giới hạn 2 MiB nội dung. Xác minh IP và log CDN khi cần kết luận về bot thật. Lỗi mạng ghi “chưa đo”.

Ví dụ JSON GEO với dữ liệu giả:

```json
{
  "brands": ["Cửa hàng A", "Cửa hàng B"],
  "geo": [{
    "source": "mau.json", "id": "r1", "at": "2026-10-01T08:00:00Z",
    "platform": "ChatGPT", "market": "VN", "group": "tra",
    "prompt": "Mua trà xanh ở đâu?", "period": "2026-10",
    "mentions": ["Cửa hàng A"], "citations": [], "recommendations": []
  }]
}
```

Đọc ba tỷ lệ trên cùng mẫu hợp lệ cho mỗi thương hiệu. Công cụ loại trùng theo nguồn và ID, ghi nguồn, thời điểm, tử số và mẫu số. So sánh giữa các kỳ khi cùng nền tảng, thị trường, nhóm, bộ prompt và tỷ trọng lượt theo từng prompt. Khi tỷ trọng đổi, kết quả giữ số liệu từng kỳ và ghi lý do bỏ qua chênh lệch KPI thô trong `comparisonSkipped`. Ghi chênh lệch cỡ mẫu. Mẫu rỗng là chưa đo.

CSV dùng tên cột tiếng Anh và một dòng cho mỗi bản ghi. GSC cần `Clicks,Impressions`. GA4 cần `Session source / medium` (hoặc `Session source`), `Sessions` và `Key events` (hoặc `Conversions`). Tham số cuối là tên nguồn dùng trong kết quả. Công cụ đọc tệp cục bộ tối đa 16 MiB và tổng hợp theo nguồn, kỳ. Referral và chuyển đổi chỉ mô tả những gì có trong export.

## Phạm vi bổ sung

Crawl thu HTML tĩnh trước; khi render JavaScript, Chromium chạy trong context cách ly và các kênh mạng trực tiếp bị chặn. Nếu không bảo đảm cách ly, công cụ trả kết quả tĩnh kèm giới hạn. GEO phụ thuộc mẫu, kỳ, nền tảng và nguồn; referral hoặc chuyển đổi trong GA4 không chứng minh quan hệ nhân quả.

Đo token và chi phí dùng [hướng dẫn đo](measurement-guide.md). Sổ đo kiểm cấu trúc và liên kết nhưng không chống được tiến trình khác cùng tài khoản Windows ghi số liệu giả.

## Bàn giao GEO định kỳ và tương thích

Trưởng nhóm chuyển cùng nguồn, nhóm, kỳ và `phaseId` cho SEO, reviewer và QA. Mỗi bên tự kiểm nội dung và tính digest trên đúng tệp: `node tools/lib/seo-gate.mjs digest "<tệp audit>" "<phaseId>" "<kỳ>"`. SEO ghi bằng chứng và kết quả thật của từng bên vào `handoff.json`; nội dung thay đổi sau xác nhận cần kiểm lại. QA luôn tham gia A, B định kỳ và mọi phần kỹ thuật.

Codex có danh mục động và truyền lựa chọn theo khả năng runtime. Claude Code, Gemini CLI và Antigravity kế thừa cấu hình agent khi chưa có danh sách động tích hợp; ghi lý do và bước kiểm thay thế. Kiểm đồng bộ vai trò và nhánh PATH Windows/POSIX theo test; nhánh POSIX trong đợt này chỉ mô phỏng trên Windows.

Báo cáo baseline phân biệt số lượt, khóa duy nhất, trùng, còn thấy, mới, không còn thấy và chưa xác định khi thiếu dữ liệu quét. Không sửa baseline hay thay quyết định gate để xử lý nợ. Tuyến SEO không dùng baseline.
