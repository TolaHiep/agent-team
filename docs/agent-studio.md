# Hướng dẫn sử dụng Agent Studio

Agent Studio chạy trên máy Windows của bạn. Bạn nhắn việc trong khung chat, nhóm agent lập yêu cầu, viết code, rà soát và kiểm thử. Mặc định bạn duyệt yêu cầu một lần, sau đó Studio chạy tới khi có kết quả kiểm định. Trong giao diện, Studio gọi bạn là "Sếp".

Studio là một trong hai cách dùng xưởng. Không muốn dùng giao diện thì `cd` vào thư mục xưởng rồi gõ `claude`. Xem [bảng so sánh terminal và giao diện](../README.md#dùng-terminal-hay-giao-diện).

Làm lần đầu theo thứ tự này:

1. [Chuẩn bị máy](#chuẩn-bị-máy).
2. Chạy `npm run studio:install` trong thư mục xưởng, rồi mở lối tắt **Agent Studio** trên Desktop.
3. Vào **Kết nối**, xem ba công cụ đã sẵn sàng chưa.
4. Bấm tên dự án ở đầu trang để chọn hoặc tạo dự án.
5. Nhắn việc trong **Chat**, bấm **Xem và duyệt** khi Studio hỏi.

## Chuẩn bị máy

| Cần có | Dùng để | Lưu ý |
|---|---|---|
| Node 22 trở lên | Chạy Studio | Có trong PATH |
| Claude Code, Codex, Antigravity (`agy`) | Làm việc thay các vai | Studio tìm tệp `.exe` trong PATH. Claude Code và Codex cài bằng npm cũng được |
| Python 3.11 trở lên | Đọc cấu hình Codex | Cài ở chỗ mặc định cho tài khoản của bạn, hoặc có trình chạy `py.exe` của Windows |
| Docker Desktop | Chạy bước kiểm định cuối (gate) | Chỉ phải mở khi bạn duyệt chạy gate, xem [Có cần Docker không](#có-cần-docker-không) |
| Git | Nhận ra tệp nào thuộc mã nguồn khi kiểm định | Cần khi dự án dùng git |

Tải image kiểm định một lần. Studio không tự tải:

```powershell
docker pull node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
```

### Cấu hình ba công cụ

Model, địa chỉ API và khoá nằm trong cấu hình của từng công cụ. Studio không có ô nhập khoá và không sửa các tệp này.

| Công cụ | Studio đọc ở đâu | Cần có |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | Trường `model`. Nếu dùng API riêng thì thêm `ANTHROPIC_BASE_URL` và khoá trong mục `env` |
| Codex | `~/.codex/config.toml` | Trường `model`. Nếu dùng API riêng thì khai nhà cung cấp trong `model_providers` |
| Antigravity | Hồ sơ đăng nhập riêng của Studio | Đăng nhập bằng nút trong trang Kết nối |

Studio đọc lại hai tệp cấu hình trước mỗi lượt chạy và khi bạn bấm **Kiểm tra lại**. Đổi model, địa chỉ hoặc khoá xong thì bấm **Kiểm tra lại**, không cần mở lại Studio. Lượt đang chạy vẫn dùng cấu hình cũ.

Phải dừng hẳn rồi mở lại Studio trong các trường hợp sau:

- Codex lấy khoá hoặc header từ biến môi trường của Windows, và bạn vừa đổi biến đó.
- Bạn vừa cài công cụ mới làm thay đổi PATH.
- Bạn vừa cập nhật mã của Studio.

Với Claude Code, Studio chỉ dùng giá trị trong `settings.json`. Biến `ANTHROPIC_*` đặt ở Windows không có tác dụng.

### Xem trang Kết nối

Studio tự kiểm ba công cụ khi mở, không gọi model nên không tốn token. **Đã đăng nhập** là tài khoản đang dùng được. **Đã cấu hình** nghĩa là Studio thấy địa chỉ và khoá riêng; khoá đúng hay sai chỉ biết ở lượt chạy đầu tiên.

Nút **Đăng nhập** chỉ hiện khi công cụ cần đăng nhập. Bấm nút, đăng nhập trong ứng dụng chính thức vừa mở và làm xong trong 2 phút. Studio tự kiểm lại.

### Đổi thứ tự gọi AI

Thẻ **Thứ tự gọi AI theo vai trò** ở trang Kết nối cho biết mỗi vai thử công cụ nào trước. Thứ tự mặc định:

| Vai | Thứ tự |
|---|---|
| Trưởng phòng, Explorer, QA | Antigravity, Claude Code, Codex |
| Coder, UI Designer | Claude Code, Codex, Antigravity (chỉ khi việc rủi ro thấp) |
| Coder với việc dễ | Antigravity, Claude Code, Codex |
| Reviewer | Claude Code, Codex |

Bấm mũi tên dưới tên công cụ để đưa lên trước hoặc ra sau, dấu **X** để bỏ, nút có dấu **+** để thêm lại. Mỗi vai giữ ít nhất một công cụ. Studio lưu ngay, giữ sau khi khởi động lại và áp dụng từ bước chạy kế tiếp; lượt đang chạy không đổi. **Về mặc định** trả mọi vai về bảng trên. Chỉ đổi được trên máy tính.

Lưu không được thì trang nêu tên vai chưa lưu và hiện lại lựa chọn Studio đang dùng. Tệp lưu bị hỏng một phần thì chỉ vai bị hỏng quay về mặc định.

Công cụ đứng đầu nhận mọi việc của vai đó, dù rủi ro thấp hay cao. Antigravity đứng sau ở Coder hoặc UI Designer thì chỉ nhận việc rủi ro thấp.

Hết hạn mức thì Studio chuyển ngay sang công cụ kế tiếp. Bị giới hạn tạm thời (429) thì Studio chờ tối đa 2 phút mỗi lần, thử lại 3 lần rồi mới chuyển. Các lỗi khác, ví dụ hết đăng nhập, làm việc dừng lại để bạn xử lý.

## Cài, mở và dừng

Trong thư mục xưởng, chạy một lần:

```powershell
npm run studio:install
```

Desktop có thêm hai lối tắt:

- **Agent Studio** mở Studio trong trình duyệt mặc định của Windows. Mở thêm lần nữa vẫn vào Studio đang chạy.
- **Agent Studio - Stop** dừng Studio. Lệnh `npm run studio:stop` làm việc tương tự.

Từ đó chỉ cần nhấp đúp, không phải gõ lệnh. Đóng trình duyệt không dừng Studio, việc vẫn chạy tiếp. Không có việc thì Studio chạy nền và không gọi model, nên không cần Stop mỗi lần dùng xong. Nên Stop khi cập nhật hoặc chuyển thư mục xưởng, khi cần nạp lại [biến môi trường hay PATH](#cấu-hình-ba-công-cụ), hoặc khi chương trình khác cần cổng 4173.

Khi có lượt đang chạy, lối tắt Stop bị từ chối; hãy ngắt việc trước. Việc đang chờ bạn duyệt vẫn còn sau khi dừng và mở lại.

Studio dùng cổng 4173, chỉ mở trong máy. Nhật ký, tin nhắn và trạng thái nằm ở `%USERPROFILE%\.agent-studio`.

Muốn xem thử mà không tốn token, chạy `node tools/studio/server.mjs --fixture --port 4180` rồi mở nguyên địa chỉ được in ra. Chế độ này dùng công cụ giả, dừng bằng Ctrl+C.

### Dùng trình duyệt khác

Studio chạy được trong Chrome, Brave, Edge, Firefox và các trình duyệt mới khác. Mỗi trình duyệt có phiên riêng, dùng nhiều trình duyệt cùng lúc được. Khi Studio đang chạy:

1. Mở `http://127.0.0.1:4173` trong trình duyệt muốn dùng.
2. Bấm **Dùng trình duyệt này**. Trang hiện một mã 4 ký tự.
3. Windows hiện hộp hỏi có tên trình duyệt, địa chỉ của Studio và một mã. Địa chỉ giống trên thanh địa chỉ và hai mã giống nhau thì chọn **Cho phép** trong 60 giây.

Các tab Studio khác của trình duyệt đó tự vào theo.

Nút **Cho phép** sáng lên sau 1 giây, để không bấm nhầm. Mã trong hộp khác mã trên trang, hoặc trang không hiện mã nào, thì chọn **Không**, vì một chương trình khác đang xin vào Studio. Chọn **Không** thì Studio nghỉ 15 giây rồi mới hỏi tiếp, lặp lại thì nghỉ lâu hơn, tối đa 1 phút. Trong lúc nghỉ, lối tắt vẫn mở được Studio.

Trình duyệt phải cho trang `127.0.0.1` lưu dữ liệu, vì Studio giữ khoá phiên ở đó. Nếu bị chặn, trang báo "Chưa vào được Studio" kèm lý do. Tối đa 4 tab trong một trình duyệt nhận được cập nhật cùng lúc. Tab thứ năm báo lý do và tự nhận lại khi bạn đóng bớt tab.

Đừng chạy dự án khác ở cổng 4173, kể cả khi Studio đang tắt. Đây cũng là cổng mặc định của `vite preview`, hãy đổi bằng `vite preview --port 4300`. Trang từng chạy ở cổng này có thể để lại mã trong trình duyệt và xen vào trang Studio sau đó.

Cách này chỉ dùng trên máy đang chạy Studio. Điện thoại vẫn phải [ghép bằng mã](#dùng-từ-điện-thoại).

### Chuyển hoặc đổi tên thư mục xưởng

Lối tắt ghi đường dẫn đầy đủ của thư mục xưởng và của Node lúc cài. Khi một trong hai thay đổi:

1. Chạy xong hoặc huỷ việc đang dở, rồi mở lối tắt Stop.
2. Chuyển hoặc đổi tên thư mục.
3. Xoá hai lối tắt cũ trên Desktop. Còn lối tắt cũ thì lệnh cài báo "Lối tắt đã tồn tại với cấu hình khác; giữ nguyên tệp hiện có." và không ghi đè.
4. Chạy `npm run studio:install` trong thư mục mới.

Bỏ qua bước Stop thì lối tắt mới vẫn mở bản cũ đang chạy. Danh sách dự án, tin nhắn và lịch sử không mất vì nằm ngoài thư mục xưởng.

### Dùng chung với terminal

Đừng để Studio và terminal cùng làm một dự án. Hai bên chỉ nhận ra nhau khi chạy từ cùng một thư mục xưởng.

| Tình huống | Điều xảy ra |
|---|---|
| Phiên Claude Code mở ở xưởng đang giữ dự án, tuyến có gate | Studio từ chối nhận việc sửa tệp: "Một phiên khác của xưởng đang giữ dự án này". Đóng phiên Claude Code, hoặc cho nó sang dự án khác. Việc ở terminal đã xong mà phiên còn mở thì vẫn tính là đang giữ |
| Studio có việc đã qua **Duyệt yêu cầu** và chưa kết thúc | Terminal bị từ chối khi nhận dự án đó ở tuyến có gate: "đang do phiên khác giữ". Xong, từ chối hoặc huỷ việc trong Studio thì dùng được ngay |

Các trường hợp không chặn được:

- Tuyến không có gate ở terminal, như `explore`, `review` và tư vấn SEO nhanh.
- Bạn sửa tệp bằng tay, hoặc mở `claude` ngay trong dự án thay vì trong xưởng.
- Việc trong Studio còn đang lập đề xuất hoặc chờ duyệt yêu cầu. Terminal vẫn nhận được dự án, sau đó Studio từ chối khi bạn duyệt.
- Studio không ghi trạng thái giữ dự án trong hơn 2 giờ, ví dụ việc để chờ duyệt qua đêm. Terminal coi là bỏ dở và nhận được dự án; Studio từ chối ở lần duyệt hoặc tiếp tục kế tiếp. Phiên Codex ở terminal cũng theo mốc 2 giờ này.
- Lệnh ở terminal có `takeover=true`.

Khi tệp bị đổi ngoài Studio, Studio thường phát hiện trước lúc ghi hoặc chạy gate và dừng với lời báo "Nội dung dự án đã thay đổi". Nó không gộp hai phần sửa giúp bạn.

Chuyển qua lại thì được, miễn là lần lượt. Hai bên dùng chung thư mục `.team/` của dự án. Studio giữ nguyên hồ sơ có sẵn ở đó, chỉ ghi thêm tài liệu còn thiếu và ghi lại `gate-report.json`.

## Chọn hoặc tạo dự án

Bấm tên dự án ở đầu trang để mở danh sách các dự án đã làm việc. Dự án mở gần nhất nằm trên cùng, dự án đang mở có dấu tích. Bấm một dòng để mở dự án đó. Thứ tự này giữ nguyên khi khởi động lại Studio, khi mở ở trình duyệt khác và trên điện thoại. Mở dự án trên điện thoại không đổi thứ tự.

Muốn thêm dự án thì chọn một trong hai cách:

- **Thêm thư mục** để dùng thư mục có sẵn.
- **Dự án mới**, nhập tên rồi nhấn Enter hoặc bấm **Tạo**, sau đó chọn thư mục cha. Nhấn Esc hoặc bấm **Dự án mới** lần nữa thì ô tên thu lại. Tên chỉ gồm chữ, số, dấu cách, `-` và `_`. Tên đã có thì Studio báo, không ghi đè.

Cả hai cách đều mở một cửa sổ chọn thư mục của Windows, giống File Explorer và nằm trên trình duyệt. Cửa sổ mở giữa màn hình đang có trình duyệt, sẵn ở thư mục cha của dự án bạn thêm gần nhất, chưa có dự án nào thì mở ở thư mục người dùng `C:\Users\<tên>`. Có ba cách chọn, đều kết thúc bằng một lần bấm **Chọn thư mục này**:

- Bấm một lần vào thư mục.
- Mở hẳn vào thư mục.
- Dán hoặc gõ đường dẫn vào ô **Folder**. Nhấn Enter cũng được. Đường dẫn không có thật thì Windows báo và cửa sổ vẫn mở.

Trong lúc cửa sổ mở, màn **Chọn dự án** báo đang chờ và khoá các nút. Muốn thôi thì bấm **Cancel** trong cửa sổ Windows. Cửa sổ tự đóng sau 5 phút.

Studio chưa có nút bỏ dự án khỏi danh sách. Không chọn được thư mục của xưởng, thư mục `.agent-studio`, hay thư mục chứa chúng, ví dụ `C:\Users\<tên>`. Hãy chọn thẳng thư mục dự án.

Trước khi giao việc cho dự án có thư viện npm, hãy chạy `npm install` trong dự án đó. Gate không có mạng nên không tự cài được.

## Giao việc qua chat

Nhắn bình thường thì **Trưởng phòng** nhận, tự trả lời hoặc phân công. Muốn gọi thẳng một vai thì gõ `@` rồi chọn tên: `@truong-phong`, `@explorer`, `@ui-designer`, `@coder`, `@reviewer`, `@qa`. Reviewer và QA chỉ đọc, không nhận việc sửa tệp.

Ví dụ:

- `Dự án này làm gì?` được trả lời ngay, không cần duyệt.
- `@coder Sửa danh sách để xếp theo giá tăng dần` tạo một việc và chờ bạn duyệt.
- `Xem src/gia.mjs giúp tôi` gửi kèm nội dung tệp đó. Mỗi tin kèm được tối đa 5 tệp, mỗi tệp 64 KB.

Mỗi tin dài tối đa 8.000 ký tự, gọi tối đa 3 vai và tạo tối đa 3 việc. Mỗi dự án chạy một việc sửa tệp tại một thời điểm, các việc sau xếp hàng (tối đa 10).

Muốn góp ý cho việc đang chạy, bấm **Góp ý** trên tin của việc đó. Góp ý tới agent ở bước kế tiếp.

### Theo dõi và đặt giới hạn token

Bấm một người trong văn phòng để xem người đó đang làm gì ở tab **Chi tiết**. Lăn chuột để phóng to, thu nhỏ. Máy không vẽ được cảnh 3D thì bấm **Danh sách**.

Cuối tab **Chi tiết** có phần **Token và giới hạn**. Để trống là không giới hạn. Nếu đặt, Studio dừng trước lượt kế tiếp khi số token đã đo chạm mức đó. Lượt đang chạy không bị cắt giữa chừng, lượt không đo được token không tính vào tổng.

## Duyệt

Khi cần bạn quyết định, trong chat có thẻ **Chờ duyệt**. Bấm **Xem và duyệt**.

Chọn mức duyệt ở trang **Kết nối**, thẻ **Mức duyệt** (chỉ trên máy tính):

- **Duyệt một lần** (mặc định): bạn duyệt yêu cầu bằng nút **Duyệt và chạy tới khi xong**. Studio tự đi qua thiết kế, viết code, rà soát, kiểm thử và gate, vẫn kiểm đủ như khi duyệt từng bước. Studio chỉ dừng khi có lỗi, khi Reviewer hết lượt trả sửa, khi cần làm ngoài phạm vi đã duyệt hoặc khi gate chưa đạt. **Tiếp tục sau đối chiếu** chạy ngay, không hỏi lại.
- **Duyệt từng bước**: Studio hỏi ở cả bốn điểm trong bảng dưới.

Đổi mức thì có hiệu lực từ điểm duyệt kế tiếp. Màn duyệt đang mở tự cập nhật theo mức mới; nếu bấm đúng lúc mức vừa đổi thì Studio không duyệt gì và mời bạn bấm lại. Việc đã duyệt từng bước không tự chuyển sang chạy thẳng: Studio hỏi thêm một lần rồi mới chạy tới hết. Không đọc được mức đã lưu thì Studio hỏi từng bước và báo ở trang Kết nối.

Ở mức duyệt một lần, gate chạy mã agent vừa viết mà không chờ bạn xem thay đổi, nên hãy đọc kỹ danh sách tệp và lệnh kiểm thử lúc duyệt. Màn duyệt ghi rõ gate sẽ chạy ở đâu. Mã chạy cùng tiến trình với test nên có thể tự ghi kết quả đạt: xem diff trước khi dùng. Nếu lần kiểm gần nhất Studio chưa thấy Docker thì màn duyệt nhắc trước.

| Điểm duyệt | Cần xem | Nút |
|---|---|---|
| Yêu cầu | Mục tiêu có đúng tin gốc không (phần thêm được tô vàng), tệp dự kiến, mức rủi ro, lệnh kiểm thử | **Duyệt yêu cầu** |
| Thiết kế, khi việc có giao diện | Bản mô tả màn hình bằng chữ | **Duyệt thiết kế** |
| Bắt đầu | Người nhận đầu tiên, luồng, danh sách tệp | **Duyệt và giao** kèm tên vai |
| Kiểm định | Thay đổi trong các tệp dự án. Xem bằng công cụ git của bạn, vì màn duyệt không hiện từng dòng thay đổi | **Duyệt chạy gate** |

Từ lúc Coder xong, tệp trong dự án đã được sửa thật. **Từ chối** hoặc huỷ sau đó không trả tệp về như cũ. Dự án nên có git và đã lưu hết thay đổi trước khi giao việc. Studio không tự commit hay push.

Gate chạy test trên một bản sao tạm của dự án, tối đa 14 phút, trong Docker hoặc ngay trên máy tuỳ bạn chọn. Trong chat hiện **Kiểm định đạt.** là việc đã xong. Gate này chỉ chấm kết quả test. Nó không quét bảo mật, không kiểm giao diện và không đo test đã phủ hết yêu cầu hay chưa.

### Có cần Docker không

Không bắt buộc. Chỉ bước gate dùng tới, và bạn chọn nơi chạy ở trang **Kết nối**, thẻ **Nơi chạy gate** (chỉ trên máy tính):

- **Docker** (mặc định): test chạy trong container riêng, không có mạng. Mã agent vừa viết không chạm được tới tệp khác trên máy. Trang Kết nối chưa hiện trạng thái Docker.
- **Chạy trên máy**: không cần Docker, lệnh kiểm thử chạy bằng `cmd` của Windows như khi bạn gõ ở terminal. Mã agent vừa viết, có thể chưa ai xem, chạy với quyền của tài khoản Windows của bạn và có mạng, nên nó đọc, sửa hay gửi đi được mọi tệp bạn mở được. Chỉ chọn khi bạn chấp nhận điều đó.

Khi chạy trên máy, Studio vẫn dùng bản sao tạm, không đưa khoá API hay phiên đăng nhập vào biến môi trường, đặt thư mục người dùng và thư mục tạm riêng, dừng mọi tiến trình test đã mở khi hết giờ, khi bạn ngắt hoặc khi Studio tắt. Ngoại lệ: tiến trình mà mã test nhờ WMI hoặc Task Scheduler của Windows mở hộ thì Studio không dừng được. Test cần trình duyệt của Playwright phải tự chỉ chỗ cài, vì thư mục người dùng là thư mục trống. Thư viện trong `node_modules` là bản thật: test ghi vào ruột một gói thì gói đó đổi thật.

Đổi nơi chạy có hiệu lực từ lần chạy gate kế tiếp. Việc đã duyệt cho Docker mà bạn chuyển sang chạy trên máy thì Studio hỏi lại trước khi chạy gate. Đồng ý ở màn duyệt gate chỉ tính cho lượt đó: sửa lại code thì Studio hỏi lần nữa. Chuyển từ máy sang Docker thì không hỏi. Trang mở từ trước khi cập nhật cần tải lại mới duyệt được gate chạy trên máy.


Chọn Docker mà quên mở thì việc dừng, ghi "Chưa đủ quyền hoặc cấu hình" kèm lời nhắc mở Docker Desktop. Làm như sau:

1. Mở Docker Desktop, chờ nó chạy xong. Chưa có image thì chạy lệnh `docker pull` ở phần [Chuẩn bị máy](#chuẩn-bị-máy).
2. Bấm **Tiếp tục sau đối chiếu**. Nếu chỉ thấy **Đối chiếu lại** (Docker tắt giữa lúc kiểm định) thì bấm nút đó trước.
3. Nếu chọn duyệt từng bước thì duyệt chạy gate lần nữa. Coder, Reviewer và QA không phải chạy lại.

Không chạy gate thì vẫn nhận được phần code đã qua Reviewer và QA, vì tệp đã sửa nằm sẵn trong dự án. Bạn tự chạy test, rồi đóng việc bằng **Từ chối** ở màn duyệt gate hoặc **Hủy task** khi việc đã dừng. Việc đó không có kết quả **Kiểm định đạt.** và Studio không có cách bỏ qua bước này. Chưa đóng thì các việc sửa tệp sau của dự án phải chờ.

### Cần sửa hoặc từ chối

- **Cần sửa** mở ô ghi ngay trong màn duyệt. Ghi điều muốn đổi rồi bấm **Gửi yêu cầu sửa**. Bản cũ hết hiệu lực, Trưởng phòng làm bản mới cho bạn duyệt. Sửa sau gate mà vẫn trong phạm vi đã duyệt thì nhóm làm luôn; ở mức duyệt một lần, Studio chạy tiếp tới hết gate. Chữ đang ghi dở vẫn còn khi bạn đóng màn này.
- **Từ chối** đóng việc. Lý do không bắt buộc.

Gate trượt thì chat nêu tên test trượt và có nút **Cần sửa** để nhóm làm lại trong cùng việc.

## Ngắt, tiếp tục và huỷ

| Muốn | Bấm |
|---|---|
| Dừng việc đang chạy | **Ngắt công việc** trên tin của việc đó |
| Dừng một câu trả lời | **Dừng** dưới tin bạn đã gửi |
| Bỏ việc đang xếp hàng | **Bỏ việc này** |
| Chạy tiếp việc bị dừng | Xử lý nguyên nhân rồi bấm **Tiếp tục sau đối chiếu**. Mức duyệt một lần thì chạy ngay, mức từng bước thì trình duyệt lại trước |
| Bỏ việc bị dừng | **Hủy task** hoặc **Hủy yêu cầu bị ngắt**. Tệp được giữ nguyên |
| Chạy lại hàng đợi đã tạm dừng | **Tiếp tục hàng đợi** |

Hàng đợi tạm dừng khi công cụ gặp lỗi hoặc Studio vừa mở lại, để không tốn token lúc bạn vắng mặt.

Không có nút Tiếp tục nghĩa là tệp dự án đã đổi từ lúc duyệt, hoặc Studio chưa chắc tiến trình cũ đã dừng. Trường hợp sau có nút **Đối chiếu lại**. Tệp đã đổi thì trả về như cũ, hoặc huỷ việc rồi giao lại.

Mỗi lượt có hạn giờ: trả lời chat 5 phút; Trưởng phòng và Explorer 8 phút; Reviewer và QA 15 phút; Coder và UI Designer 30 phút.

## Xem lịch sử

Mở **Lịch sử**, chọn phiên, rồi lọc theo người, loại hoặc việc. Bấm một mục để xem công cụ, model, token và tệp. **Tua lại** phát lần lượt các mục. **Xem bàn giao tại mốc này** diễn lại cảnh bàn giao trong văn phòng. Xem lịch sử không chạy lại việc nào.

Lịch sử chỉ lưu lý do ngắn, ví dụ "Gate chưa đạt". Hướng dẫn chi tiết như tên tệp hoặc tên thư viện nằm ở tin trong chat và màn duyệt, thường chỉ có khi việc còn đang dừng.

## Dùng từ điện thoại

**Phần này chưa được kiểm bằng Tailscale và điện thoại thật.** Mới thử bằng Tailscale giả trong Chromium; Safari trên iPhone cũng chưa thử.

1. Cài Tailscale trên máy tính và điện thoại, đăng nhập cùng một tài khoản. Tailscale phải bật HTTPS Certificates ở trang DNS trong bảng quản trị.
2. Trên máy tính, bấm **Mở trên điện thoại** và bật **Cho phép điện thoại truy cập**.
3. Quét mã QR bằng camera điện thoại. Mã dùng một lần, hết hạn sau 2 phút.
4. So số ghép trên hai máy. Giống nhau thì bấm **Cho phép** trên máy tính, khác thì bấm **Từ chối**.

Lần sau mở thẳng địa chỉ hiện trong hộp thoại, dạng `https://may-cua-sep.ten-mang.ts.net:10443`. Mỗi lần ghép dùng tối đa 30 ngày, ghép được nhiều nhất 5 thiết bị. Máy tính phải thức và Studio phải đang chạy.

Điện thoại chỉ có chat: chọn dự án, giao việc, duyệt, **Cần sửa**, từ chối, ngắt, huỷ và tiếp tục hàng đợi. Các việc sau phải làm trên máy tính: thêm dự án, đăng nhập công cụ, đặt giới hạn token, tiếp tục việc bị dừng, ghép và gỡ thiết bị.

Mất điện thoại thì vào **Mở trên điện thoại**, bấm **Gỡ** rồi **Gỡ thiết bị**, hoặc tắt hẳn truy cập. Người cầm điện thoại đang mở khoá có quyền duyệt như bạn cho tới lúc đó.

## Khi gặp lỗi

Đọc dòng hướng dẫn ngay dưới lý do trước, vì dòng đó nói riêng về việc của bạn. Chữ trong ngoặc là nhãn ngắn ở trang Kết nối.

### Công cụ và tài khoản

| Màn hình ghi | Nguyên nhân | Cách xử lý |
|---|---|---|
| Chưa tìm thấy CLI | Chưa cài công cụ, hoặc nó không có trong PATH | Cài rồi mở lại Studio |
| Cần đăng nhập (Cần đăng nhập lại) | Phiên đăng nhập đã hết | Vào Kết nối, bấm **Đăng nhập** |
| Hết hạn mức | Tài khoản hoặc gateway hết lượt | Studio tự chuyển công cụ nếu còn. Hết cả thì chờ hạn mức có lại |
| Bị giới hạn tạm thời | Nhà cung cấp báo 429 | Chờ, Studio tự thử lại |
| Không còn công cụ nào chạy được bước này | Mọi công cụ trong thứ tự của vai đó đều hỏng hoặc hết lượt | Sửa ít nhất một công cụ ở Kết nối, rồi bấm **Tiếp tục sau đối chiếu** |
| Cấu hình riêng của công cụ trên máy thiếu model, sai địa chỉ API, khoá bị từ chối… (Cấu hình chưa đúng) | Thiếu `model`, địa chỉ sai, khoá sai, khoá nằm trong địa chỉ, hoặc Studio không đọc được tệp. Codex dùng `profile` cũng bị từ chối | Sửa tệp cấu hình, bấm **Kiểm tra lại**. Với Codex, kiểm cả Python 3.11 |
| Không gọi được địa chỉ API… | Gateway trên máy chưa chạy, mất mạng, hoặc API trả lỗi máy chủ | Mở lại gateway, kiểm mạng rồi chạy tiếp |
| CLI chưa cung cấp danh mục model… (Thiếu danh mục model) | Studio không biết dùng model nào. Hay gặp khi `settings.json` của Claude Code chưa có `model` | Thêm `model` rồi bấm **Kiểm tra lại** |
| Không có model phù hợp trong danh mục được phép | Model không đạt mức việc này cần | Chọn model mạnh hơn trong cấu hình công cụ |
| Danh mục AGY chưa xác minh được model đủ năng lực… | Antigravity không được nhận việc lập trình ở mức rủi ro này | Sửa Claude Code hoặc Codex để có công cụ khác |
| Codex trên máy chưa khoá được công cụ hoặc sandbox… (Bị loại khỏi chuỗi) | Studio không chứng minh được Codex bị chặn ghi tệp và mạng | Cập nhật Windows và Codex rồi kiểm tra lại. Các công cụ khác vẫn dùng được |
| Chưa kiểm được cấu hình CLI và Docker trên máy… (Chưa kiểm được) | Kiểm quá 60 giây hoặc gặp lỗi | Bấm **Kiểm tra lại**, sau đó xem `logs\studio.log` |
| Quá thời gian | Lượt chạy vượt hạn giờ của vai, hoặc đăng nhập quá 2 phút | Thử lại, hoặc chia việc nhỏ hơn |
| Lỗi luồng | Công cụ trả lời không đúng dạng hoặc báo lỗi Studio chưa biết | Tiếp tục một lần. Lặp lại thì thử công cụ đó trong terminal |

### Việc, duyệt và dự án

| Màn hình ghi | Nguyên nhân | Cách xử lý |
|---|---|---|
| Chưa đủ quyền hoặc cấu hình | Việc có tệp chứa khoá, đề xuất có ký tự ẩn, hoặc thiếu Docker lúc chạy gate | Làm theo dòng hướng dẫn bên dưới lý do |
| Kết quả của agent bị từ chối | Agent trả về tệp ngoài danh sách đã duyệt, vai chỉ đọc lại trả về tệp, hoặc kế hoạch sai dạng. Studio không ghi gì từ câu trả lời đó | Xem lý do cụ thể ngay bên dưới, làm theo cách nêu ở đó: bấm **Tiếp tục sau đối chiếu** khi việc đang dừng, bấm **Cần sửa** khi đang sửa bản yêu cầu, hoặc gửi lại tin khi việc chưa được tạo |
| Nội dung dự án đã thay đổi từ lúc duyệt… | Tệp bị sửa ngoài Studio | Trả tệp về như cũ, hoặc huỷ rồi giao lại |
| Thư mục dự án đã bị đổi tên, di chuyển hoặc thay thế… | Đúng như lời báo | Chọn lại thư mục ở chỗ mới |
| Không dùng được thư mục “…”… | Bạn chọn thư mục xưởng, `.agent-studio`, thư mục nằm trong hoặc đang chứa chúng, ví dụ `C:\Users\<tên>` | Chọn thẳng thư mục dự án |
| Tên dự án chưa dùng được… | Tên trống, có ký tự ngoài chữ, số, dấu cách, `-`, `_`, hoặc trùng tên riêng của Windows như `CON` | Đổi tên rồi bấm lại |
| Hộp chọn thư mục của Windows đang mở… | Lần bấm trước, hoặc một tab khác, đang chờ bạn chọn | Chọn hoặc đóng cửa sổ đó rồi thử lại |
| Hộp chọn thư mục đã đóng vì quá 5 phút… | Cửa sổ mở quá lâu mà chưa chọn | Bấm lại để mở cửa sổ mới |
| Không mở được hộp chọn thư mục của Windows… | PowerShell bị chặn hoặc gặp lỗi | Thử lại, sau đó dừng Studio rồi mở lại. Xem `logs\studio.log` |
| Dự án đang được sử dụng bởi một lượt việc khác | Một phiên terminal hoặc một Studio khác giữ dự án | Đóng bên kia rồi thử lại, xem [Dùng chung với terminal](#dùng-chung-với-terminal) |
| Dự án có liên kết tệp chưa được hỗ trợ… | Trong dự án có symlink hoặc junction | Bỏ liên kết đó |
| Reviewer đã trả sửa hết số vòng cho phép… | Coder và Reviewer đã trao đổi 3 vòng | Đọc nhận xét, huỷ rồi giao việc rõ hơn |
| Đã chạm giới hạn token… | Token đã đo tới mức bạn đặt | Tăng hoặc xoá giới hạn trong Chi tiết rồi tiếp tục |
| Trần không kiểm được đầy đủ… | Có lượt không báo số token | Việc vẫn chạy. Tự theo dõi hạn mức |
| Bản này đã được quyết định ở nơi khác | Đã duyệt ở cửa sổ khác hoặc trên điện thoại | Không cần làm gì |
| Studio đang đối chiếu tiến trình của lượt trước… | Studio chờ chắc lượt cũ đã dừng | Đợi vài giây rồi thử lại. Nếu đang ở bước gate thì mở Docker Desktop |
| Nhật ký dự án có dòng bị hỏng | Lịch sử có thể thiếu vài dòng | Tiếp tục dùng, việc và tin nhắn không bị ảnh hưởng |
| Không thể hoàn tất thao tác… | Lỗi ngoài dự kiến | Kiểm dung lượng đĩa, xem `logs\studio.log` |

### Kiểm định

| Màn hình ghi | Nguyên nhân | Cách xử lý |
|---|---|---|
| Gate chưa đạt | Test trượt, hoặc lệnh test không chạy được | Xem tên test trượt và `.team/gate-report.json`, bấm **Cần sửa** |
| Mở Docker Desktop, chạy lệnh docker pull… | Docker chưa mở hoặc thiếu image | Làm theo lời nhắc, hoặc chọn **Chạy trên máy** ở trang Kết nối, rồi bấm **Tiếp tục sau đối chiếu**. Mức từng bước thì duyệt lại |
| Thư viện của dự án chưa dùng được trong gate | Thiếu `node_modules`, có liên kết trong đó, hoặc gói chỉ có bản Windows | Chạy `npm install`. Nếu vẫn báo, xem [Giới hạn của gate](#giới-hạn-của-gate) |
| Bản sao để kiểm định không có các tệp có thể chứa khoá… | Test cần `.env` hoặc tệp tương tự | Cho test dùng giá trị giả |
| Studio không đọc được git của dự án… | Lệnh git lỗi, hoặc repo tạo bằng `--separate-git-dir` | Kiểm `git status` trong dự án |
| Tệp kiểm thử hoặc cấu hình chạy test đã duyệt bị sửa… | Test đã duyệt bị đổi, hoặc agent đề xuất đổi | Khôi phục tệp, hoặc huỷ rồi giao việc mới |
| Nơi chạy gate vừa đổi nên chưa có gì được duyệt | Bạn đổi nơi chạy ở trang Kết nối sau khi màn duyệt đã hiện, hoặc trang mở từ trước khi cập nhật | Xem lại rồi bấm duyệt lần nữa. Lời báo mời tải lại trang thì tải lại trước |
| Windows không chạy được lệnh kiểm thử qua PowerShell | PowerShell bị chặn khi gate chạy trên máy | Thử lại, hoặc chọn Docker ở trang Kết nối |
| Tệp kết quả … quá lớn | Kết quả test vượt tổng 5 MB | Bớt nội dung ghi vào tệp kết quả |

### Mở, dừng và phiên

| Màn hình ghi | Cách xử lý |
|---|---|
| Máy chủ Studio không lên kịp… | Mở lại một lần. Vẫn lỗi thì kiểm chương trình khác có dùng cổng 4173 không |
| Một phiên Agent Studio khác đang giữ khoá… | Chạy lối tắt Stop, hoặc đợi một phút rồi mở lại |
| Studio đang chạy một lượt việc… | Ngắt việc trong Studio rồi dừng lại |
| Lối tắt đã tồn tại với cấu hình khác… | Xoá hai lối tắt cũ rồi cài lại, xem [Chuyển hoặc đổi tên thư mục xưởng](#chuyển-hoặc-đổi-tên-thư-mục-xưởng) |
| Phiên hết hạn, hoặc Trình duyệt này chưa vào Studio (màn che cả trang) | Bấm **Dùng trình duyệt này** rồi chọn **Cho phép**, xem [Dùng trình duyệt khác](#dùng-trình-duyệt-khác). Hoặc nhấp đúp lối tắt **Agent Studio**. Chữ đang soạn trong chat vẫn còn. Gặp khi trình duyệt chưa vào Studio lần nào, khi Studio vừa khởi động lại, hoặc khi phiên quá 12 giờ |
| Vừa có một lần hỏi không được cho phép nên Studio tạm nghỉ… | Đợi hết số giây ghi trên màn, hoặc dùng lối tắt |
| Đang có hộp hỏi của nơi khác… | Chọn **Không** ở hộp đang mở rồi bấm lại |
| Windows đã cho phép nhưng trình duyệt không giữ cookie… | Cho phép cookie cho trang `127.0.0.1` rồi bấm lại, hoặc dùng trình duyệt khác |
| Đang mở quá 4 tab Studio… | Đóng bớt tab Studio, tab này tự nhận lại tin |
| Chưa vào được Studio, trình duyệt đang chặn lưu dữ liệu… | Cho phép trang `127.0.0.1` lưu dữ liệu, hoặc dùng trình duyệt khác, rồi tải lại trang |
| Không gọi được Studio, Studio có thể đã tắt… | Nhấp đúp lối tắt **Agent Studio**. Studio trả lời lại thì trang tự nối, không cần tải lại |
| Studio chưa trả lời sau 10 giây… | Đợi thêm nếu vừa mở Studio, hoặc bấm **Thử lại** |
| Tên dự án kèm "(đang tải)" | Trang đang đọc dự án đó. Tin gửi lúc này vẫn vào đúng dự án ghi ở đầu trang |
| Tên dự án kèm "(chưa tải được)" | Trang chưa đọc được trạng thái dự án đó. Bấm tên dự án rồi chọn lại, hoặc đợi trang tự nối |
| Tailscale chưa chạy trên máy này | Mở Tailscale, đăng nhập rồi bấm **Kiểm tra lại** |

## Giới hạn và rủi ro cần biết

### Model và hạn mức

- Tên model trong Studio là tên công cụ hoặc gateway báo về. Sau gateway có thể là model khác. Muốn biết chắc thì xem nhật ký của gateway. Antigravity không báo model thực.
- Claude Code và Codex đi qua cùng một gateway và cùng nhóm model thì hết hạn mức cùng lúc. Chuyển giữa hai công cụ khi đó không giúp được.
- Codex sau gateway hết hạn mức có thể im lặng thay vì báo lỗi. Lượt đó chỉ dừng khi tới hạn giờ của vai, lâu nhất là 30 phút. Bạn có thể ngắt sớm.
- Lượt đang chờ vì 429 rồi chạy lại vẫn dùng cấu hình lúc bắt đầu lượt. Vừa đổi khoá hay model thì ngắt rồi tiếp tục.
- Địa chỉ API có đoạn dài trông giống khoá, ví dụ mã tài khoản 32 ký tự, có thể bị từ chối nhầm với lời báo "Cấu hình chưa đúng". Hãy dùng địa chỉ không chứa mã đó.
- Để trống giới hạn token thì không có gì chặn mức tiêu hạn mức.

### Dữ liệu gửi ra ngoài

- Nội dung tệp trong phạm vi việc được gửi tới nhà cung cấp của công cụ đang chạy, và tới công cụ kế tiếp khi Studio tự chuyển.
- Antigravity có thể tự tìm web, một phần mã nguồn có thể nằm trong câu tìm kiếm. Studio không tắt được. Đừng giao mã nhạy cảm cho các vai chạy bằng Antigravity.
- Codex vẫn còn `unified_exec`, tức là có thể chạy lệnh chỉ đọc. Nó đọc được mọi tệp mà tài khoản Windows của bạn đọc được, kể cả ngoài dự án. Nội dung độc hại trong dự án có thể lừa Codex đưa các tệp đó vào câu trả lời.
- Tuỳ model, Codex còn thấy `exec`, `wait` (đã bị vô hiệu), `send_message_to_user_async` (chỉ gửi chữ) và `apply_patch`. Sandbox chặn `apply_patch` ghi tệp, nhưng lời báo lỗi vẫn cho biết một tệp có tồn tại hay không.

Chưa có lượt Codex suy luận thật nào chạy xong qua Studio. Việc sandbox chặn ghi và chặn mạng mới được kiểm bằng lệnh thử, không qua model.

### Giới hạn của gate

Ba dòng có ghi Docker chỉ áp dụng khi gate chạy trong Docker. Vướng các giới hạn đó thì có thể chọn **Chạy trên máy**, xem [Có cần Docker không](#có-cần-docker-không).

- Docker: image chỉ có Node 24. Dự án cần ngôn ngữ hoặc phần mềm khác sẽ không chạy được test ở đây.
- Bản sao kiểm định thường không có `.env`, khoá SSH và các tệp tương tự. Test cần giá trị thật trong đó sẽ trượt.
- Lệnh kiểm thử phải nằm trên một dòng, nối các lệnh bằng `&&`. Việc duyệt từ trước có lệnh nhiều dòng chỉ chạy được bằng Docker.
- Docker: thư viện chỉ có bản Windows không chạy được trong container Linux.
- Docker: npm workspaces trên Windows tạo liên kết trong `node_modules`, container không mở được nên Studio từ chối giao việc. Chạy lại `npm install` không khắc phục được trường hợp này.
- Repo tạo bằng `git init --separate-git-dir` làm Studio không đọc được git. Khi đó mọi tệp có tên giống tệp chứa khoá đều bị bỏ khỏi bản sao, kể cả tệp đang được git theo dõi.

### Năm điểm yếu bảo mật còn lại

1. Antigravity tự tìm web, như nêu ở trên.
2. Kết quả test có thể bị làm giả. Mã dự án chạy cùng tiến trình với test, nên mã cố tình gian lận vẫn có thể cho kết quả đạt. Thử thật đã có hai cách lọt qua. Muốn xem thay đổi trước khi gate chạy thì chọn **Duyệt từng bước** ở trang Kết nối. Khi gate chạy trên máy, mã đó còn có toàn quyền của tài khoản Windows của bạn.
3. Studio bảo vệ các tệp test quen thuộc, nhưng tệp khởi tạo test đặt tên lạ có thể lọt. Nếu tệp như vậy nằm trong danh sách tệp dự kiến, hãy xem kỹ.
4. Mã được kiểm có thể ghi đầy ổ đĩa trong lúc gate chạy, vì chưa có trần dung lượng.
5. Trên máy có nhiều tài khoản Windows, tài khoản khác có thể giả làm Studio trước khi bạn mở. Máy chỉ mình bạn dùng thì ít đáng lo.
