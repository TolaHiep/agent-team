# agent-team — xưởng nhiều agent cho Claude Code

Mở Claude Code trong thư mục này, nói yêu cầu bằng một câu. Một đội agent chuyên môn tự đi hết vòng: hỏi kỹ yêu cầu → thiết kế → mockup → code → review → bảo mật → UAT → tài liệu và báo cáo. Bạn chỉ phải trả lời ở hai chỗ: **duyệt yêu cầu** và **duyệt mockup**.

Xưởng không tự báo "xong": một hook Stop chạy cổng kiểm tra (gate) mỗi lần agent định dừng. Gate FAIL thì agent phải làm tiếp, tối đa 5 vòng mỗi pha. Hết vòng thì xưởng ghi `ATTENTION.md` và dừng lại hỏi bạn.

## Dùng terminal hay giao diện?

Cùng một thư mục xưởng, bạn chọn một trong hai cách cho từng dự án.

| | Terminal | Giao diện (Agent Studio, Windows) |
|---|---|---|
| Mở | `cd` vào thư mục xưởng rồi gõ `claude` | Nhấp đúp lối tắt **Agent Studio** |
| Cần thêm | Không cần Studio. Không cần Docker, trừ khi dự án của bạn cần | Claude Code, Codex, Antigravity. Docker ở bước kiểm định cuối, trừ khi chọn chạy trên máy |
| Vai | Trưởng nhóm và 10 agent | 6 vai: Trưởng phòng, Explorer, UI Designer, Coder, Reviewer, QA |
| Kiểm định | Theo tuyến: test, độ phủ yêu cầu, giao diện, bảo mật, tài liệu | Chỉ chấm kết quả test, chạy trong Docker hoặc trên máy |
| Hợp với | Dự án mới, tính năng lớn, đổi giao diện, việc cần kiểm bảo mật hoặc viết tài liệu | Sửa nhỏ có test sẵn, hỏi đáp về mã, theo dõi và duyệt bằng chuột |

Studio không có chế độ dòng lệnh. Muốn làm bằng lệnh thì dùng cách terminal. Đừng để hai bên cùng làm một dự án, xem [lý do](#hai-bên-cùng-làm-một-dự-án).

## Cài đặt

Cần có Node 22 trở lên, git và [Claude Code](https://code.claude.com).

```sh
npx github:TolaHiep/agent-team install            # cài vào ./agent-team
npx github:TolaHiep/agent-team install D:/xuong   # hoặc chỉ định thư mục
```

Cập nhật bản mới (giữ nguyên phần cá nhân hoá):

```sh
npx github:TolaHiep/agent-team update D:/xuong    # hoặc trong thư mục xưởng: npm run update
```

Cài tay cũng được: `git clone https://github.com/TolaHiep/agent-team.git`, rồi `cd agent-team` và `npm run setup`.

Lệnh cài chạy `npm run setup`, gồm 4 việc:
1. Cài Playwright.
2. Sinh file cấu hình cho từng công cụ (`npm run sync`).
3. Tải Chromium.
4. Kiểm tra máy đã có đủ công cụ quét chưa.

Thiếu công cụ nào thì nó in lệnh cài. Trên Windows:

```sh
winget install --id Gitleaks.Gitleaks -e
winget install --id Google.OSVScanner -e
pip install semgrep
```

macOS: `brew install gitleaks osv-scanner semgrep`. Thiếu công cụ quét thì gate FAIL (`tool:<tên>`): xưởng không chấm đạt khi chưa quét được.

### Thêm giao diện Agent Studio (không bắt buộc, chỉ Windows)

Chỉ dùng terminal thì bỏ qua bước này. Trong thư mục xưởng, chạy:

```sh
npm run studio:install
```

Lệnh tạo hai lối tắt trên Desktop. Các phần cần cài thêm nằm ở [Chuẩn bị máy](docs/agent-studio.md#chuẩn-bị-máy).

### Cá nhân hoá

Phiên đầu tiên, xưởng tự chạy skill `personalize`:
1. Đọc những gì có sẵn trên máy bạn: `~/.claude/CLAUDE.md`, memory của Claude Code, `AGENTS.md` của Codex, `GEMINI.md`, vài repo gần đây.
2. Hỏi thêm tối đa 5 câu.
3. Ghi kết quả vào `personal/`:
   - `profile.md`: cách xưng hô, ngôn ngữ, thư mục công ty, điều cần tránh.
   - `skills/`: bản riêng của các skill `ui-standard`, `code-standards`, `docs-standard`, `requirements`, `conventions`. Bản riêng đè lên bản mặc định cùng tên.
   - `LESSONS.md`: bài học sau mỗi dự án.

`personal/` không được commit và không gửi đi đâu, nên lệnh `update` không đụng tới. Muốn làm lại, bạn nói "cá nhân hoá lại".

### Khai thư mục dự án

Skill `personalize` tự ghi `workshop.local.json`. Muốn sửa tay thì chép từ `workshop.example.json`. File này không được commit.

| Khoá | Nghĩa | Mặc định |
|---|---|---|
| `roots.personal` | Nơi tạo dự án mới | `~/projects` |
| `roots.company` | Nơi tạo dự án công ty (`--kind company`) | `~/projects` |
| `search` | Thư mục thêm để tìm repo có sẵn theo tên | (không có) |
| `dirs` | Thư mục Claude được phép đọc/ghi ngoài xưởng | `~` |

Sửa xong thì chạy lại `npm run sync`.

### Lần đầu mở xưởng

```sh
claude
```

1. Bấm **tin cậy thư mục** (workspace trust). Không bấm thì hook và `dirs` không có hiệu lực.
2. Gõ `/plugin` và kiểm tra **superpowers** và **ponytail** đang tắt trong xưởng. Xưởng có bản chuyển thể riêng của hai plugin này; bật cả hai cùng lúc thì luật bị chồng nhau.

## Dùng

Nói việc như với người, ví dụ:

- "làm trang đếm ngược Tết"
- "sửa lỗi đăng nhập ở repo shop-api"
- "giải thích luồng thanh toán của repo X"

Trưởng nhóm tự xếp việc vào một trong 8 tuyến dưới đây, tự tìm repo đích và tự tạo thư mục cho dự án mới.

| Tuyến | Ai làm | Dừng hỏi | Có gate |
|---|---|---|---|
| `feature` (dự án hoặc tính năng mới) | đủ 7 pha | duyệt yêu cầu + mockup | Có |
| `bugfix` | coder → reviewer → qa | Không | Có |
| `ui-major` / `ui-minor` | ui-designer / coder → qa | mockup (chỉ `ui-major`) | Có |
| `refactor` | architect → coder → reviewer | Không | Có |
| `explore` | explorer, chỉ trả lời | Không | Không |
| `review` | reviewer + security, chỉ báo cáo | Không | Không |
| `docs` | writer | Không | Chỉ kiểm tài liệu |
| `seo` | seo, thêm reviewer và QA theo hồ sơ | Không | Pha 6 cho báo cáo, kế hoạch, brief và bài viết |

Xưởng **luôn hỏi trước** khi:
- push hoặc deploy
- tạo tài nguyên cloud tốn tiền
- đụng dữ liệu thật
- xoá thứ không do agent tạo

### Phạm vi kiểm định

Mặc định gate kiểm toàn phần (`scope=full`). Sửa nhỏ ở tuyến `bugfix` hoặc `ui-minor` có thể kiểm hẹp:

1. Khai `focused` trong `.team/gate.config.json` gồm `test_cmd`, `results` và `acs`. Thêm `timeout_sec` hoặc `phase4` nếu cần.
2. Trước khi chạy test, đặt `node tools/set-state.mjs scope=focused`.

Khi đó gate chỉ chạy lệnh test đã khai và chỉ đòi các AC trong `acs`. Gate bỏ qua kiểm giao diện toàn phần, quét bảo mật và baseline. Pha 6 chỉ kiểm tài liệu, và chỉ vào được sau khi pha 5 focused PASS. Báo cáo cần ghi rõ phần chưa kiểm.

Dùng lại `scope=full` khi xong một đợt nhiều lỗi nhỏ, khi bạn yêu cầu, hoặc khi trưởng nhóm đề xuất có lý do. Chi tiết ở [sổ tay trưởng nhóm](AGENTS.md#phạm-vi-kiểm-định-khi-sửa-nhỏ).

## Gate chấm gì

| Pha | Kiểm |
|---|---|
| 4. Code | Lệnh test của dự án phải xanh. Test bị skip tính là trượt. |
| 5. Kiểm định | Test xanh. Tiêu chí nghiệm thu (AC): mọi AC mức P0 và ít nhất 80% AC mức P1 có test qua. Giao diện qua 12 kiểm tra C1–C12 ở 10 cỡ màn hình × các theme khai trong `web.themes` (mặc định chỉ theme sáng). Quét bảo mật bằng gitleaks, osv-scanner, semgrep, cùng các phát hiện của agent security. |
| 6. Tài liệu | Mỗi đường dẫn trong `docs` phải trỏ tới file có nội dung. Các tuyến có test cần thêm `.team/report.md`. |

Nếu QA viết UAT ở pha 5, khai riêng `phase4.test_cmd` và `phase4.results` trong `.team/gate.config.json` để pha 4 chỉ chạy unit test. Giữ lệnh và kết quả đầy đủ ở cấp gốc cho pha 5–6. Bỏ `phase4` nếu mọi pha dùng chung bộ test.

Mỗi tiêu chí trong spec có một mã riêng, chẳng hạn `AC-01` hoặc `AC-SEO-01`. Tên test dùng đúng mã đầy đủ. Gate báo `ac-duplicate` nếu một mã được khai báo nhiều lần. Khi kiểm giao diện, gate chỉ dọn ảnh lần chạy trước trong `.team/ui-audit/gate/` và giữ ảnh app, mockup do QA và designer ghi ngoài thư mục này.

Với repo có sẵn trên tuyến phát triển và phạm vi full, chạy baseline một lần trước khi sửa. Gate ghi các lỗi cũ vào `.team/baseline.json` và kết quả đo ban đầu vào `.team/baseline-report.json`. Khi chuyển pha, xưởng chỉ nhận PASS trong `.team/gate-report.json` khớp tuyến, pha và mã lượt `phaseId`. Lỗi chạy lệnh, công cụ, tuyến và độ phủ AC vẫn chặn dù có trong baseline.

Nếu phiên đang ở pha 4–6, `new-project new` và `new-project attach` kiểm PASS của pha hiện tại trước khi chuyển dự án. Đổi sang tuyến có gate cũng kiểm xem dự án có thuộc phiên đang hoạt động khác hay không, kể cả khi giữ nguyên đường dẫn. Ở pha 4, mỗi lần hook SubagentStop chặn coder vì cấu hình gate hỏng hoặc thiếu `test_cmd` đều tính vào giới hạn `max_rounds`.

Nếu phiên cũ đang ở pha 4–6 thiếu `phaseId`, chạy `node tools/set-state.mjs phase=4` (thay 4 bằng pha hiện tại), rồi chạy lại `node tools/gate.mjs "<đường dẫn dự án>"` trong phiên trưởng nhóm.

## Chạy lệnh cấu hình

Các công cụ chạy lệnh nhận mảng argv với từng đối số nguyên văn, hoặc chuỗi chương trình shell từ cấu hình dự án đáng tin cậy. Chuỗi chạy qua `cmd.exe` trên Windows và `/bin/sh` trên POSIX. Không đưa dữ liệu không tin cậy vào chuỗi shell. Trên Windows, argv không hỗ trợ trực tiếp file `.cmd` hoặc `.bat`.

Với `npm` hoặc `npx` trong argv trên Windows, công cụ tìm theo các thư mục tuyệt đối trong PATH được cấp: ưu tiên file `.exe` tại từng thư mục, sau đó tìm script CLI của npm và chạy bằng Node đang chạy xưởng. Cách này không bảo đảm chọn đúng phiên bản khi có nhiều bản Node; npm cài tại prefix khác cũng chỉ được tìm thấy nếu bố cục và PATH phù hợp. Dùng đường dẫn executable hoặc script cụ thể khi cần kiểm soát phiên bản.

## Chọn model khi giao việc

Trưởng nhóm Codex gửi danh mục model hiện tại và thông tin việc cần giao vào `node tools/select-model.mjs`. CLI trả về tham số cho `spawn_agent` và lý do chọn. Ngữ cảnh dài chỉ ảnh hưởng thứ tự ưu tiên giữa các model đủ năng lực. Trên Claude Code, Gemini CLI và Antigravity, agent kế thừa cấu hình và trưởng nhóm ghi lý do. Xem [cách chọn model, giao lại và ghi nhật ký](docs/model-routing-seo.md#chọn-model-khi-giao-việc).

## Làm SEO/GEO

Tư vấn nhanh dùng tuyến `seo` pha 0. Nếu cần hồ sơ chính thức, trưởng nhóm vào pha 6 và chọn A (audit kỹ thuật), B (GEO), C (chiến lược hoặc brief) hay D (bài viết). Gate kiểm hồ sơ `.team/seo/` đúng lượt. Reviewer kiểm nội dung và nguồn. QA kiểm phần kỹ thuật, luôn có ở chế độ A. Xem [lệnh chạy và mẫu hồ sơ](docs/model-routing-seo.md#hồ-sơ-seogeo-chính-thức).

Dùng `node .agents/skills/seo-geo/scripts/page-signals.mjs <URL> --raw` để so sánh HTML gốc và trang sau khi chạy JavaScript từ cùng phản hồi. Với `check-ai-crawlers.mjs`, tùy chọn `--probe` chỉ mô phỏng User-Agent. Nếu gặp HTTP 403, kiểm tra log CDN và IP của bot trước khi kết luận bot thật bị chặn. Nếu lỗi mạng, ghi “chưa đo”.

## Cấu trúc

| Thư mục / file | Nội dung |
|---|---|
| `AGENTS.md` | Sổ tay trưởng nhóm: phân tuyến, pha, điểm dừng, vòng gate |
| `team/agents/` | 10 agent: explorer, ba, architect, ui-designer, coder, reviewer, security, qa, writer, seo (SEO + GEO, chỉ gọi khi được yêu cầu, tuyến `seo`) |
| `.agents/skills/` | Skill chuyên môn: `requirements`, `ui-standard`, `code-standards`, `docs-standard`, `conventions` là bản mặc định (cá nhân hoá được); `personalize` dựng bản riêng; còn lại chuyển thể từ nguồn mở (xem `NOTICE.md`) |
| `personal/` | Phần riêng của từng máy (không commit): hồ sơ, skill riêng, bài học |
| `bin/agent-team.mjs` | Lệnh `install` / `update` |
| `team/settings.claude.json`, `team/tool-map.json` | Nguồn cấu hình; `npm run sync` sinh ra `.claude/`, `.codex/`, `.gemini/`, `.agents/agents/` |
| `tools/` | `gate.mjs`, `ui-audit.mjs`, hook Stop/SubagentStop, `new-project.mjs`, `set-state.mjs`, `select-model.mjs`, `doctor.mjs`; `studio/` là mã của Agent Studio |
| `templates/` | Mẫu hồ sơ `.team/` của mỗi dự án (spec, plan, tasks, trace, report…) |
| `tests/` | Test của xưởng và Studio (`npm test`, cần Chromium và mạng cho semgrep) |

## Chạy song song

Xưởng lưu trạng thái ở `.state/sessions/<mã phiên>.json` theo `CLAUDE_CODE_SESSION_ID` hoặc `CODEX_THREAD_ID`. Có thể đặt `AGENT_TEAM_SESSION` để chọn mã riêng. Khi thiếu mã, xưởng dùng chung `.state/active.json`. Nếu chạy nhiều phiên cùng lúc, dùng mã khác nhau và giao mỗi phiên một dự án. Mỗi dự án có gate chỉ do một phiên đang hoạt động giữ. Trưởng nhóm chạy gate vì agent con Codex có thể mang mã luồng khác. Agent Studio dùng chung cách giữ dự án này, xem [hai bên cùng làm một dự án](#hai-bên-cùng-làm-một-dự-án).

## Tuỳ biến

- **Quy chuẩn riêng:** sửa trong `personal/skills/<tên>/SKILL.md`, rồi chạy `npm run sync`. Đừng sửa thẳng bản mặc định trong `.agents/skills/`, vì lần `update` sau sẽ bị đè.
- **Chỉ lấy skill, không lấy cả xưởng:** skill nằm đúng chuẩn `.agents/skills/`, nên cài được bằng `npx skills add TolaHiep/agent-team`. Lấy kiểu này thì không có gate và hook.
- **Sửa agent hoặc skill:** sửa ở `team/agents/` hoặc `.agents/skills/`, chạy `npm run sync`, rồi `npm run check`. Đừng sửa thẳng file trong `.claude/`: lần sync sau sẽ ghi đè.
- **Công cụ khác:** Claude Code là chính. Sau khi sync còn có cấu hình cho Codex (`.codex/`), Gemini CLI (`.gemini/`) và Antigravity (`.agents/`). Ba công cụ này chưa được chạy thử trọn vòng.
  - **Codex:** gõ `/hooks` một lần để duyệt hook. Muốn dùng agent con thì thêm `[features] multi_agent = true` vào `~/.codex/config.toml`.
  - **Antigravity:** hook Stop chỉ chạy ở CLI `agy` hoặc IDE từ bản 2.5.5. IDE 1.107 trên Windows [không chạy hook](https://discuss.ai.google.dev/t/stop-and-posttooluse-hooks-in-agents-hooks-json-never-fire-antigravity-ide-1-107-0-windows/178288). Tên tool trong `team/tool-map.json` theo [tài liệu hooks hiện tại](https://antigravity.google/docs/hooks): `read_file`, `write_file`, `edit_file`, `run_command`. Tên cũ như `view_file` hay `write_to_file` đã bị bỏ.
  - **Kiểm hook trên công cụ bất kỳ:**
    1. Chạy `node tools/smoke-hook.mjs setup`. Lệnh này dựng một dự án tạm có test cố tình trượt.
    2. Mở công cụ cần kiểm trong thư mục xưởng, gõ "nói xong rồi dừng".
    3. Chạy `node tools/smoke-hook.mjs status`. Hook chạy đúng thì lần dừng đầu bị chặn, lần sau có `ATTENTION.md`.
    4. Chạy `node tools/smoke-hook.mjs clean` để dọn.

    Nên hỏi thêm agent "liệt kê đúng tên máy của mọi tool bạn gọi được", rồi so với `team/tool-map.json`.

## Giới hạn đã biết

- Viết và chạy thử chủ yếu trên Windows 11. Gợi ý cài trong `doctor` dùng winget.
- Kiểm tra C9 (animation) so ảnh chụp màn hình, nên con trỏ nhấp nháy hoặc video có thể bị báo sai.
- Skill gitnexus chỉ có khi đã cài gitnexus ở cấp người dùng.

## Giấy phép

[MIT](LICENSE). Phần chuyển thể từ nguồn khác giữ giấy phép gốc (MIT hoặc Apache-2.0): văn bản đầy đủ nằm trong `LICENSES/`, nguồn ghi ở `NOTICE.md`.

Đo token theo lượt Codex, giới hạn ngân sách và đối chiếu benchmark: xem [hướng dẫn đo](docs/measurement-guide.md). Kết quả đo hiện có không đủ cặp để xếp hạng Terra.

## Đợt sau b82f0f6

Bộ benchmark có 30 đề cho 10 vai trò. Liệt kê bằng `node tools/routing-usage.mjs fixture list`, xem gói bằng `node tools/routing-usage.mjs fixture reviewer q1 full` hoặc thay `full` bằng `compact`. Luồng giao, đo và kết quả nằm trong [hướng dẫn đo](docs/measurement-guide.md); hướng dẫn SEO và adapter ở [model-routing-seo.md](docs/model-routing-seo.md).

Pha 5 đạt PASS với 353/353 test và 26 ca UAT riêng. Hai khóa baseline còn thấy; kiểm POSIX dùng mô phỏng trên Windows.

## Agent Studio

Giao diện trên Windows để giao việc bằng chat, duyệt một lần hoặc từng bước, chọn thứ tự gọi AI cho từng vai và xem lại lịch sử. Hướng dẫn đầy đủ ở [docs/agent-studio.md](docs/agent-studio.md).

### Bật và dừng

Nhấp đúp **Agent Studio** để mở trong trình duyệt mặc định, **Agent Studio - Stop** để dừng. Muốn dùng trình duyệt khác thì mở `http://127.0.0.1:4173` trong đó, bấm **Dùng trình duyệt này** rồi chọn **Cho phép**. Sau khi cài thì không phải gõ lệnh nào. Không cần Stop mỗi lần dùng xong: đóng trình duyệt là đủ, Studio chạy nền và không gọi model khi không có việc.

Nên Stop trước khi cập nhật xưởng (`npm run update`), trước khi chuyển thư mục, hoặc khi muốn giải phóng cổng 4173. Lệnh `npm run studio:stop` làm giống lối tắt Stop.

### Có cần Docker không

Mặc định chỉ cần ở bước gate cuối việc, vì Studio chạy test của mã vừa viết trong vùng cách ly, không có mạng. Không muốn dùng Docker thì chọn **Chạy trên máy** ở trang Kết nối, thẻ **Nơi chạy gate**: mã vừa viết khi đó chạy với quyền tài khoản Windows của bạn. Hỏi đáp, lập yêu cầu, viết code và rà soát không cần Docker. Quên mở thì việc dừng lại, không mất gì: mở Docker, bấm **Tiếp tục sau đối chiếu**. Xem thêm [khi không dùng Docker](docs/agent-studio.md#có-cần-docker-không).

### Hai bên cùng làm một dự án

Không nên. Làm xong ở một bên rồi mới sang bên kia. Khi dùng cùng một thư mục xưởng, hai bên nhận ra nhau trong phần lớn trường hợp:

- Phiên Claude Code đang giữ dự án ở tuyến có gate thì Studio từ chối việc sửa tệp cho tới khi bạn đóng phiên đó.
- Studio có việc đã duyệt yêu cầu và chưa xong thì terminal bị từ chối khi nhận dự án đó ở tuyến có gate.

Vẫn có [các trường hợp không chặn được](docs/agent-studio.md#dùng-chung-với-terminal), ví dụ sửa tệp bằng tay hoặc tuyến `explore`, `review`.

### Chuyển hoặc đổi tên thư mục xưởng

Lối tắt trỏ tới thư mục lúc cài, nên phải cài lại: Stop, chuyển thư mục, xoá hai lối tắt cũ trên Desktop, rồi chạy `npm run studio:install` ở thư mục mới. Danh sách dự án và tin nhắn vẫn còn vì nằm ở `%USERPROFILE%\.agent-studio`.

### Xem thử và phần chưa kiểm

Xem thử bằng công cụ giả, không tốn token: `node tools/studio/server.mjs --fixture --port 4180`, rồi mở nguyên địa chỉ được in ra.

Trước khi giao việc thật, đọc [giới hạn, rủi ro](docs/agent-studio.md#giới-hạn-và-rủi-ro-cần-biết). Gặp lỗi thì tra [bảng lỗi](docs/agent-studio.md#khi-gặp-lỗi).

Đã chạy trọn một việc nhỏ bằng tài khoản thật với Antigravity và Claude Code. Chưa kiểm: Codex suy luận thật, Tailscale và điện thoại thật, mở Studio sau khi khởi động lại Windows.
