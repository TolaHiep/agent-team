/* Agent Studio mockup · Lịch sử: dòng thời gian đủ mọi trao đổi và sự kiện, lọc, tua lại, tổng kết token. Chỉ dùng textContent.
   ?event=<số>, ?who=, ?kind=, ?task=, ?session=023, ?state=empty|loading|error dựng sẵn từng trạng thái. */
const {params} = Device
const KINDS = {
  chat: 'Tin chat', talk: 'Agent nói với nhau', handoff: 'Bàn giao', revision: 'Trả sửa', ask: 'Trình duyệt', approve: 'Sếp duyệt',
  revise: 'Cần sửa', failover: 'Chuyển công cụ', wait: 'Chờ 429', gate: 'Gate', error: 'Lỗi'
}
const AG = ['Antigravity', 'gemini-3-pro'], CL = ['Claude Code', 'claude-opus-4.5'], CX = ['Codex', 'gpt-5.2-codex']
const TASKS = {'T-00': 'Tìm kiếm sản phẩm', 'T-01': 'Sửa chữ chân trang', 'T-02': 'Khảo sát bộ lọc', 'T-03': 'Thiết kế bộ lọc', 'T-04': 'Code bộ lọc', 'T-05': 'Sắp xếp theo giá', 'T-06': 'Thử trên điện thoại'}
// [giờ, loại, từ, tới, việc, nội dung, [công cụ, model], token đã đo hoặc null khi lượt không đo được, thông tin thêm]
const sessions = [
  {id: '024', label: '#024, hôm nay, đang chạy', events: [
    ['13:30', 'chat', 'boss', 'lead', 'T-01', 'Chân trang ghi sai chữ “Liên hẹ”, sửa giúp nhé.'],
    ['13:31', 'ask', 'lead', 'boss', 'T-01', 'Sửa một chữ trong Footer.tsx, cập nhật test chân trang.', AG, 1214, [['Bản', '1']]],
    ['13:32', 'approve', 'boss', 'lead', 'T-01', 'Duyệt và giao Coder.', null, undefined, [['Bản', '1']]],
    ['13:33', 'handoff', 'lead', 'coder', 'T-01', '@coder sửa chữ ở chân trang, Sếp đã duyệt T-01.'],
    ['13:38', 'gate', 'gate', 'coder', 'T-01', 'Trượt: 1 test đỏ, footer.test.ts còn so với chữ cũ.', null, undefined, [['Kết quả', 'Trượt'], ['Test', '13/14 đạt'], ['Bảo mật', 'Không có phát hiện mới']]],
    ['13:39', 'revision', 'qa', 'coder', 'T-01', 'Test chân trang vẫn so với chữ cũ, bạn sửa giúp nhé.', null, undefined, [['Vòng sửa', '1/3']]],
    ['13:41', 'handoff', 'coder', 'qa', 'T-01', 'Đã sửa test, chạy lại đủ 14 test.', CL, 2400],
    ['13:42', 'gate', 'gate', 'lead', 'T-01', 'Đạt: 14/14 test, không có phát hiện bảo mật mới.', null, undefined, [['Kết quả', 'Đạt'], ['Test', '14/14 đạt'], ['Bảo mật', 'Không có phát hiện mới']]],
    ['13:52', 'chat', 'boss', 'lead', 'T-02', 'Xem giúp trang sản phẩm đang có những bộ lọc nào.'],
    ['13:53', 'handoff', 'lead', 'explorer', 'T-02', '@explorer khảo sát trang sản phẩm và bộ lọc hiện có.'],
    ['13:54', 'talk', 'explorer', 'lead', 'T-02', 'Mình kiểm tra cả bộ lọc trên điện thoại chứ?'],
    ['13:58', 'handoff', 'explorer', 'lead', 'T-02', 'Khảo sát xong, em gửi danh sách tệp.', AG, 9430, [['Tệp', '6 tệp liên quan']]],
    ['14:02', 'chat', 'boss', 'lead', 'T-03', 'Trang sản phẩm cần lọc theo giá và màu. Làm giúp nhé.'],
    ['14:02', 'chat', 'lead', 'boss', 'T-03', 'Dạ Sếp, em chia làm hai việc: thiết kế bộ lọc trước, Coder làm sau khi có thiết kế.', AG],
    ['14:03', 'ask', 'lead', 'boss', 'T-03', 'Thiết kế bộ lọc giá, màu và thương hiệu cho trang sản phẩm.', AG, undefined, [['Bản', '1']]],
    ['14:05', 'revise', 'boss', 'lead', 'T-03', 'Bỏ phần thương hiệu, chỉ làm giá và màu thôi.\nMàu thì 8 ô là đủ, thêm nút xoá lọc.', null, undefined, [['Bản', '1, hết hiệu lực duyệt'], ['Kết quả', 'Trưởng phòng trình lại bản 2']]],
    ['14:07', 'ask', 'lead', 'boss', 'T-03', 'Thiết kế bộ lọc giá và màu, 8 ô màu, có nút Xoá lọc.', AG, undefined, [['Bản', '2']]],
    ['14:08', 'approve', 'boss', 'lead', 'T-03', 'Duyệt và giao UI Designer.', null, undefined, [['Bản', '2']]],
    ['14:08', 'handoff', 'lead', 'ui-designer', 'T-03', '@ui-designer vẽ bộ lọc giá và màu, bản 2 Sếp đã duyệt.'],
    ['14:19', 'chat', 'ui-designer', 'boss', 'T-03', 'Dạ Sếp, thiết kế bộ lọc xong rồi: thanh trượt giá, 8 ô màu và nút Xoá lọc.', CL, 21540],
    ['14:19', 'handoff', 'lead', 'coder', 'T-04', '@coder làm bộ lọc theo thiết kế T-03.'],
    ['14:20', 'wait', 'coder', null, 'T-04', 'Claude Code báo giới hạn tạm thời, chờ 15 giây rồi thử lại.', CL, undefined, [['Lần thử', '1/3'], ['Thời gian chờ', '15 giây']]],
    ['14:21', 'talk', 'coder', 'lead', 'T-04', 'Xong khung FilterPanel, em làm tiếp phần màu.', CL, 40112],
    ['14:22', 'failover', 'coder', null, 'T-04', 'Claude Code hết hạn mức, chuyển sang Codex. Chạy lại trọn bước Coder, không dùng phần sửa của lượt lỗi.', CX, null, [['Từ', 'Claude Code'], ['Sang', 'Codex'], ['Lý do', 'Hết hạn mức']]],
    ['14:24', 'revision', 'reviewer', 'ui-designer', 'T-03', 'Ô màu thứ 8 thiếu nhãn cho trình đọc màn hình.', null, undefined, [['Vòng sửa', '1/3']]],
    ['14:25', 'talk', 'ui-designer', 'reviewer', 'T-03', 'Đã thêm nhãn. Bạn xem lại giúp nhé.'],
    ['14:25', 'chat', 'boss', 'coder', 'T-04', '@coder nhớ giữ bộ lọc khi tải lại trang nhé'],
    ['14:26', 'chat', 'coder', 'boss', 'T-04', 'Dạ Sếp, em lưu bộ lọc vào URL để tải lại không mất. Còn 2 test chưa chạy.', CX, 8098],
    ['14:27', 'talk', 'coder', 'reviewer', 'T-04', 'Xong phần lọc giá, phần màu em gửi sau.'],
    ['14:28', 'wait', 'reviewer', null, 'T-03', 'Claude Code báo giới hạn tạm thời, chờ 2 phút rồi thử lại.', CL, undefined, [['Lần thử', '2/3'], ['Thời gian chờ', '2 phút']]],
    ['14:29', 'chat', 'boss', 'qa', 'T-06', '@qa chạy thử trên điện thoại giúp nhé'],
    ['14:29', 'error', 'qa', 'boss', 'T-06', 'Dừng vì Antigravity cần đăng nhập lại. Lỗi này không tự chuyển công cụ.', AG, null, [['Cách xử lý', 'Đăng nhập lại ở Kết nối rồi gửi lại tin']]],
    ['14:31', 'chat', 'boss', 'lead', 'T-05', 'Thêm sắp xếp theo giá tăng dần nữa'],
    ['14:31', 'ask', 'lead', 'boss', 'T-05', 'Thêm sắp xếp theo giá tăng dần và giảm dần cho trang sản phẩm, lưu lựa chọn vào URL. Cập nhật products.test.ts.', AG, 1206, [['Bản', '1'], ['Kết quả', 'Đang chờ Sếp']]]
  ]},
  {id: '023', label: '#023, 19/12, hoàn tất', events: [
    ['09:00', 'chat', 'boss', 'lead', 'T-00', 'Làm ô tìm kiếm sản phẩm theo tên.'],
    ['09:01', 'ask', 'lead', 'boss', 'T-00', 'Thêm ô tìm kiếm theo tên, có trạng thái không thấy kết quả.', AG, 1840, [['Bản', '1']]],
    ['09:02', 'approve', 'boss', 'lead', 'T-00', 'Duyệt và giao Coder.', null, undefined, [['Bản', '1']]],
    ['09:05', 'handoff', 'coder', 'reviewer', 'T-00', 'Gửi kiểm tra chức năng tìm kiếm.', CL, 8126],
    ['09:07', 'revision', 'reviewer', 'coder', 'T-00', 'Thiếu kiểm thử cho ô tìm kiếm để trống.', CX, 3391, [['Vòng sửa', '1/3']]],
    ['09:11', 'handoff', 'coder', 'reviewer', 'T-00', 'Đã thêm kiểm thử cho ô tìm kiếm để trống.'],
    ['09:14', 'gate', 'gate', 'lead', 'T-00', 'Đạt: 11/11 test, không có phát hiện bảo mật mới.', null, undefined, [['Kết quả', 'Đạt'], ['Test', '11/11 đạt']]]
  ]}
].map(s => ({...s, events: s.events.map(([time, kind, from, to, task, text, tool, tokens, extra = []]) => ({time, kind, from, to, task, text, tool, tokens, extra}))}))

const nameOf = id => id === 'boss' ? 'Sếp' : Roster.role(id).label
function title(e) {
  const a = e.from === 'gate' ? '' : nameOf(e.from), b = e.to && nameOf(e.to)
  return {
    chat: a + ' nói với ' + b, talk: a + ' nói với ' + b, handoff: a + ' giao cho ' + b, revision: a + ' trả ' + b + ' sửa', ask: a + ' trình ' + b + ' duyệt',
    approve: 'Sếp duyệt ' + e.task, revise: 'Sếp yêu cầu sửa ' + e.task, failover: a + ' chuyển công cụ', wait: a + ' chờ thử lại', gate: 'Gate chấm ' + e.task, error: a + ' báo lỗi'
  }[e.kind]
}
const TONES = {error: 'failed', failover: 'review', wait: 'review', ask: 'review', revise: 'revising', revision: 'revising', approve: 'done', chat: 'working'}
const tone = e => e.kind === 'gate' ? (e.extra[0][1] === 'Đạt' ? 'done' : 'failed') : TONES[e.kind] || 'queued'
const list = $('#timeline'), seek = $('#seek'), play = $('#play')
const who = $('#f-who'), kind = $('#f-kind'), task = $('#f-task'), pickSession = $('#sessions')
let session = sessions[0], shown = [], at = -1, timer = 0

const options = (select, rows) => select.replaceChildren(h('option', {value: '', text: 'Tất cả'}), ...rows.map(([v, t]) => h('option', {value: v, text: t})))
function fillFilters() {
  const has = f => new Set(session.events.flatMap(f)), people = has(e => [e.from, e.to]), kinds = has(e => e.kind), tasks = [...has(e => e.task)].sort()
  options(who, [['boss', 'Sếp'], ...Roster.roles.map(r => [r.id, r.label])].filter(([id]) => people.has(id)))
  options(kind, Object.entries(KINDS).filter(([k]) => kinds.has(k)))
  options(task, tasks.map(t => [t, t + ' ' + TASKS[t]]))
}
function stop() {
  clearInterval(timer); timer = 0
  play.replaceChildren(icon('play'), h('span', {text: 'Tua lại'})); icons()
}
function show(i, scroll = true) {
  at = i; seek.value = i
  const e = shown[i], li = list.children[i]
  ;[...list.children].forEach((el, k) => el.querySelector('button').setAttribute('aria-pressed', String(k === i)))
  // Chỉ cuộn khung danh sách, không cuộn cả trang.
  if (scroll) {
    const top = li.offsetTop, end = top + li.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top - 8
    else if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight + 8
  }
  $('#position').textContent = e.time + ', mục ' + (i + 1) + '/' + shown.length
  seek.setAttribute('aria-valuetext', e.time + ' ' + title(e))
  const token = e.tokens ? Roster.number(e.tokens) : e.tokens === null ? 'Lượt này chưa đo được' : null
  $('#event').replaceChildren(
    h('div', {class: 'row'}, chip(tone(e), KINDS[e.kind]), h('time', {text: e.time})),
    h('h3', {text: title(e)}),
    h('blockquote', {text: e.text}),
    h('dl', {}, h('dt', {text: 'Việc'}), h('dd', {text: e.task + ' ' + TASKS[e.task]}),
      e.extra.map(([k, v]) => [h('dt', {text: k}), h('dd', {text: v})]),
      e.tool ? [h('dt', {text: 'Công cụ'}), h('dd', {text: e.tool[0]}), h('dt', {text: 'Model thực'}), h('dd', {class: 'mono', text: e.tool[1]})] : null,
      token ? [h('dt', {text: 'Token đã đo'}), h('dd', {text: token})] : null))
  if (timer && i === shown.length - 1) stop()
}
// Tổng kết luôn cộng từ chính các mục của phiên; lượt chưa đo đếm riêng, không cộng vào tổng.
function totals() {
  const sum = events => events.reduce((a, e) => { if (e.tokens) a[0] += e.tokens; if (e.tokens === null) a[1]++; return a }, [0, 0])
  const groups = (key, names) => names.map(n => [n, ...sum(session.events.filter(e => key(e) === n))]).filter(([, m, u]) => m || u)
  // Lượt lỗi trước khi chuyển công cụ thuộc công cụ cũ.
  const toolOf = e => e.kind === 'failover' ? e.extra[0][1] : e.tool && e.tool[0]
  const [m, u] = sum(session.events)
  const table = (head, rows, label = n => n) => h('table', {class: 'runtimes'},
    h('thead', {}, h('tr', {}, h('th', {scope: 'col', text: head}), h('th', {scope: 'col', text: 'Đã đo'}), h('th', {scope: 'col', text: 'Chưa đo'}))),
    h('tbody', {}, rows.map(([n, a, b]) => h('tr', {}, h('th', {scope: 'row', text: label(n)}), h('td', {class: 'num', text: Roster.number(a)}), h('td', {class: 'num', text: b ? b + ' lượt' : '0'})))))
  $('#totals').replaceChildren(h('h3', {id: 'totals-title', text: 'Token của phiên #' + session.id}),
    h('p', {class: 'big'}, h('b', {text: Roster.number(m)}), ' đã đo', u ? ', chưa đo ' + u + ' lượt' : ''),
    table('Công cụ', groups(toolOf, ['Claude Code', 'Codex', 'Antigravity'])), table('Việc', groups(e => e.task, Object.keys(TASKS)), n => n + ' ' + TASKS[n]),
    h('p', {class: 'muted small', text: 'Lượt chưa đo không được cộng vào tổng.'}))
}
function apply() {
  stop()
  const old = shown[at]
  shown = session.events.filter(e => (!who.value || e.from === who.value || e.to === who.value) && (!kind.value || e.kind === kind.value) && (!task.value || e.task === task.value))
  $('#clear').hidden = !(who.value || kind.value || task.value)
  $('#player').hidden = !shown.length; seek.max = Math.max(0, shown.length - 1)
  if (!shown.length) {
    at = -1
    list.replaceChildren(h('li', {class: 'none'}, icon('search-x'), h('b', {text: 'Không có mục nào khớp'}), h('p', {class: 'muted', text: 'Phiên này không có mục nào đủ các điều kiện đang chọn.'}), h('button', {type: 'button', class: 'ghost', onclick: clear, text: 'Bỏ lọc'})))
    $('#event').replaceChildren(h('p', {class: 'muted', text: 'Chọn một mục trong dòng thời gian để xem chi tiết.'})); icons(); return
  }
  list.replaceChildren(...shown.map((e, i) => h('li', {}, h('button', {type: 'button', 'aria-pressed': 'false', onclick: () => { stop(); show(i, false) }},
    h('time', {text: e.time}), avatar(e.from), h('span', {class: 'line'}, h('b', {text: title(e)}), h('span', {class: 'says', text: e.text})),
    h('span', {class: 'tags'}, chip(tone(e), KINDS[e.kind]), h('span', {class: 'task', text: e.task}))))))
  icons(); show(shown.includes(old) ? shown.indexOf(old) : shown.length - 1)
}
function clear() { who.value = kind.value = task.value = ''; apply(); who.focus() }
function load(id) { session = sessions.find(s => s.id === id) || sessions[0]; pickSession.value = session.id; fillFilters(); totals(); apply() }

pickSession.replaceChildren(...sessions.map(s => h('option', {value: s.id, text: s.label})))
pickSession.onchange = () => load(pickSession.value)
for (const s of [who, kind, task]) s.onchange = apply
$('#clear').onclick = clear
seek.oninput = () => { stop(); show(+seek.value) }
play.onclick = () => {
  if (timer) return stop()
  if (shown.length < 2) return
  if (at === shown.length - 1) show(0)
  play.replaceChildren(icon('pause'), h('span', {text: 'Tạm dừng'})); icons()
  timer = setInterval(() => show(at + 1), 1500)
}
// Mũi tên lên, xuống đi từng mục khi đang ở trong dòng thời gian.
list.addEventListener('keydown', e => {
  const next = {ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shown.length - 1}[e.key]
  if (next === undefined || !shown[next]) return
  e.preventDefault(); stop(); show(next); list.children[next].querySelector('button').focus({preventScroll: true})
})

function blank(name, head, text, button) {
  $('#grid').hidden = true; document.querySelector('.filters').hidden = true
  const box = $('#blank'); box.hidden = false
  box.replaceChildren(icon(name), h('h3', {text: head}), h('p', {class: 'muted', text})); if (button) box.append(button)
  icons()
}
const go = (text, href) => h('button', {type: 'button', class: 'primary', onclick: () => { location.href = href }, text})
const state = params.get('state')
load(params.get('session'))
for (const [k, s] of [['who', who], ['kind', kind], ['task', task]]) if (params.get(k)) { s.value = params.get(k); apply() }
if (params.get('event')) show(+params.get('event'))
if (state === 'empty') blank('history', 'orbit-web chưa có phiên nào', 'Sếp nhắn Trưởng phòng ở Văn phòng để giao việc đầu tiên. Mọi tin, bàn giao và lần duyệt sẽ được ghi lại ở đây.', go('Mở Văn phòng', 'index.html'))
if (state === 'loading') { blank('hourglass', 'Đang tải lịch sử', 'Phiên dài có thể mất vài giây.'); $('#blank').setAttribute('aria-busy', 'true') }
if (state === 'error') blank('circle-alert', 'Không tải được lịch sử', 'Studio trên máy này không trả lời. Kiểm tra cửa sổ Studio còn mở không, rồi thử lại.', go('Thử lại', 'history.html'))
