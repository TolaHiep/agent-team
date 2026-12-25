/* Agent Studio mockup · Kết nối: công cụ, chuỗi dự phòng (chỉ xem), quyền đọc của Codex, Docker cho gate.
   ?state=unchecked|checking|error, ?codex=excluded, ?docker=down, ?login=ok dựng sẵn từng trạng thái. */
const {params} = Device
const NAMES = {agy: 'Antigravity', claude: 'Claude Code', codex: 'Codex'}
const ALL = ['claude', 'codex', 'agy', 'docker']
const tools = {
  claude: {icon: 'code-xml', source: 'Tài khoản đăng nhập', model: 'claude-opus-4.5', login: true, quota: {text: 'Hết lúc 14:22, mở lại 17:00', low: true}},
  codex: {icon: 'braces', source: 'Cấu hình riêng trên máy', model: 'gpt-5.2-codex', login: true, quota: {text: 'Còn 62%, tính lại lúc 18:10'}, excluded: params.get('codex') === 'excluded'},
  agy: {icon: 'workflow', source: 'Tài khoản đăng nhập', model: 'gemini-3-pro', login: params.get('login') === 'ok', quota: null}
}
const chains = [
  ['reviewer', ['claude', 'codex']], ['coder', ['claude', 'codex', 'agy']], ['ui-designer', ['claude', 'codex', 'agy']],
  ['lead', ['agy', 'claude', 'codex']], ['explorer', ['agy', 'claude', 'codex']], ['qa', ['agy', 'claude', 'codex']]
]
const docker = {running: params.get('docker') !== 'down'}
let state = params.get('state') || 'ready', checkedAt = '14:36'
const busy = new Set(state === 'checking' ? ALL : [])
const now = () => new Date().toTimeString().slice(0, 5)

function toolRow(id) {
  const t = tools[id], checking = busy.has(id), unread = state === 'unchecked'
  const status = checking ? chip('queued', 'Đang kiểm tra') : unread ? chip('queued', 'Chưa kiểm tra')
    : !t.login ? chip('failed', 'Cần đăng nhập lại') : chip('done', id === 'codex' ? 'Đã cấu hình' : 'Đã đăng nhập')
  const wait = checking ? 'Đang đọc' : unread ? 'Chưa đọc' : null
  return h('li', {class: 'tool'},
    h('div', {class: 'tool-name'}, icon(t.icon), h('div', {}, h('b', {text: NAMES[id]}), h('small', {text: t.source}))),
    h('div', {class: 'tool-state'}, status, !wait && t.excluded ? chip('failed', 'Bị loại khỏi chuỗi') : null),
    h('dl', {class: 'fact'}, h('dt', {text: 'Model'}), h('dd', {class: wait || !t.login ? undefined : 'mono', text: wait || (t.login ? t.model : 'Đọc lại sau khi đăng nhập')})),
    h('dl', {class: 'fact'}, h('dt', {text: 'Hạn mức'}), h('dd', {class: !wait && t.quota?.low ? 'low' : undefined, text: wait || (t.quota ? t.quota.text : 'Công cụ không báo số')})),
    h('div', {class: 'tool-actions'},
      !t.login && !wait ? h('button', {type: 'button', class: 'primary', 'aria-label': 'Đăng nhập ' + NAMES[id], onclick: () => signIn(id)}, icon('log-in'), 'Đăng nhập') : null,
      h('button', {type: 'button', class: 'ghost', disabled: checking, 'data-check': id, 'aria-label': (unread ? 'Kiểm tra ' : 'Kiểm tra lại ') + NAMES[id], onclick: () => check([id]), text: unread ? 'Kiểm tra' : 'Kiểm tra lại'})))
}

// Từng công cụ trong chuỗi của một vai: dùng được, đang chạy, đang chờ, bị bỏ qua, hoặc dừng tại đó.
function look(role, list) {
  const steps = list.map(t => [t, 'idle', ''])
  if (state !== 'ready') return {steps, text: state === 'checking' ? 'Chờ kết quả kiểm tra' : 'Chưa rõ, cần kiểm tra công cụ trước', tone: 'quiet'}
  const set = (t, s, why) => { const x = steps.find(y => y[0] === t); if (x) { x[1] = s; x[2] = why } }
  if (tools.codex.excluded) set('codex', 'skip', 'sandbox không đạt')
  if (!tools.agy.login) set('agy', 'skip', 'chưa đăng nhập')
  if (list[0] === 'agy' && !tools.agy.login) {
    set('agy', 'stop', 'cần đăng nhập lại')
    return {steps, tone: 'stop', text: (role === 'qa' ? 'T-06 dừng' : 'Việc mới sẽ dừng') + ' vì Antigravity hết đăng nhập. Lỗi này không tự chuyển công cụ.'}
  }
  if (role === 'coder') {
    set('claude', 'skip', 'hết hạn mức trong T-04')
    if (!tools.codex.excluded) { set('codex', 'run', 'T-04'); return {steps, tone: 'run', text: 'T-04 bỏ qua Claude Code từ 14:22 tới khi xong. Việc mới vẫn thử Claude Code trước.'} }
    return {steps, tone: 'stop', text: tools.agy.login ? 'T-04 dừng: việc này rủi ro vừa, Antigravity chỉ nhận việc rủi ro thấp.' : 'T-04 dừng: không còn công cụ dùng được.'}
  }
  if (role === 'reviewer') {
    set('claude', 'wait', 'giới hạn tạm thời')
    return {steps, tone: 'wait', text: 'T-03 chờ thử lại lần 2/3 (429). ' + (tools.codex.excluded ? 'Hết 3 lần vẫn lỗi thì dừng, vì Codex bị loại.' : 'Hết 3 lần mới chuyển sang Codex.')}
  }
  if (role === 'qa') return {steps, tone: 'quiet', text: 'Rảnh. T-06 đã dừng lúc 14:29, Sếp gửi lại tin để chạy tiếp.'}
  return {steps, tone: 'quiet', text: 'Rảnh, việc mới bắt đầu bằng ' + NAMES[list[0]] + '.'}
}
const STEP_ICON = {skip: 'ban', stop: 'circle-alert', wait: 'hourglass', run: 'play'}
const STEP_WORD = {skip: 'Bỏ qua: ', stop: 'Dừng: ', wait: 'Đang chờ: ', run: 'Đang chạy '}
function chainRow([role, list]) {
  const {steps, text, tone} = look(role, list)
  return h('tr', {},
    h('th', {scope: 'row'}, h('span', {class: 'who'}, avatar(role), Roster.role(role).label)),
    h('td', {}, h('ol', {class: 'chain'}, steps.map(([t, s, why]) => h('li', {class: 'step', 'data-step': s},
      h('span', {class: 'step-name'}, STEP_ICON[s] ? icon(STEP_ICON[s]) : null, h('b', {text: NAMES[t]})),
      s !== 'idle' ? h('small', {text: STEP_WORD[s] + why}) : null,
      t === 'agy' && list[0] !== 'agy' ? h('small', {text: 'Chỉ việc rủi ro thấp'}) : null)))),
    h('td', {class: 'now', 'data-tone': tone, text}))
}

function codexCard() {
  const checking = busy.has('codex'), ready = state === 'ready' && !checking, out = tools.codex.excluded
  $('#codex-card').replaceChildren(
    h('div', {class: 'row'}, h('h3', {id: 'codex-title', text: 'Codex đọc được tới đâu'}), !ready ? chip('queued', checking ? 'Đang kiểm tra' : 'Chưa kiểm tra') : out ? chip('failed', 'Bị loại') : chip('done', 'Sandbox đạt')),
    ...(ready && out ? [h('div', {class: 'notice bad', role: 'alert'}, icon('ban'), h('div', {},
      h('b', {text: 'Codex bị loại khỏi mọi chuỗi dự phòng'}),
      h('p', {text: 'Lần kiểm lúc ' + checkedAt + ' không chứng minh được sandbox chặn ghi tệp và chặn mạng. Cập nhật Codex CLI rồi bấm Kiểm tra lại.'})))] : []),
    h('div', {class: 'notice'}, icon('triangle-alert'), h('div', {},
      h('b', {text: 'Đọc được mọi tệp mà tài khoản Windows của Sếp đọc được'}),
      h('p', {text: 'Kể cả ngoài dự án: repo khác, khoá SSH, thư mục .codex. Nội dung dự án có cài lệnh lừa có thể khiến Codex đưa các tệp đó vào câu trả lời.'}))),
    h('p', {class: 'muted small', text: 'Chỉ dùng Codex khi kiểm thấy sandbox chặn ghi tệp và chặn mạng. Codex chỉ gửi đề xuất sửa, Studio kiểm rồi mới áp vào dự án.'}))
}
function dockerCard() {
  const checking = busy.has('docker'), unread = state === 'unchecked' || state === 'error'
  $('#docker-card').replaceChildren(
    h('div', {class: 'row'}, h('h3', {id: 'docker-title', text: 'Docker cho gate'}), checking ? chip('queued', 'Đang kiểm tra') : unread ? chip('queued', 'Chưa kiểm tra') : docker.running ? chip('done', 'Sẵn sàng') : chip('failed', 'Chưa chạy')),
    checking || unread ? h('p', {class: 'muted', text: 'Gate chạy test trong Docker, không có mạng.'})
      : docker.running ? h('p', {class: 'muted'}, 'Docker Desktop đang chạy, image ', h('span', {class: 'mono', text: 'node:24-bookworm-slim'}), ' khớp mã đã ghim.')
        : h('div', {class: 'notice'}, icon('triangle-alert'), h('div', {}, h('b', {text: 'Gate chưa chạy được'}), h('p', {text: 'Mở Docker Desktop, chờ tới khi báo đang chạy, rồi bấm Kiểm tra lại. Trong lúc này việc nào tới gate cũng dừng và không được ghi là đạt.'}))),
    h('div', {}, h('button', {type: 'button', class: 'ghost', disabled: checking, 'data-check': 'docker', 'aria-label': (unread ? 'Kiểm tra' : 'Kiểm tra lại') + ' Docker', onclick: () => check(['docker']), text: unread ? 'Kiểm tra' : 'Kiểm tra lại'})))
}
function render() {
  $('#checked').textContent = busy.size ? 'Đang kiểm tra' : {unchecked: 'Chưa kiểm tra lần nào từ khi mở Studio', error: 'Lần kiểm gần nhất bị lỗi'}[state] || 'Kiểm tra lúc ' + checkedAt
  const all = $('#check-all'); all.disabled = busy.size > 0; all.classList.toggle('primary', state === 'unchecked')
  $('#tools-card').setAttribute('aria-busy', String(busy.size > 0))
  $('#tools').replaceChildren(...(state === 'error'
    ? [h('li', {class: 'tool-error'}, h('div', {class: 'notice bad', role: 'alert'}, icon('circle-alert'), h('div', {}, h('b', {text: 'Không đọc được trạng thái công cụ'}),
        h('p', {text: 'Studio trên máy này không trả lời. Kiểm tra cửa sổ Studio còn mở không, rồi thử lại.'}), h('button', {type: 'button', class: 'ghost', onclick: () => check(ALL)}, icon('rotate-cw'), 'Thử lại'))))]
    : Object.keys(tools).map(toolRow)))
  $('#chains tbody').replaceChildren(...chains.map(chainRow))
  codexCard(); dockerCard(); icons()
}
// Kiểm từng phần khi đã có dữ liệu; lần đầu hoặc sau lỗi thì kiểm tất cả.
function check(ids) {
  if (busy.size) return
  if (state !== 'ready') { ids = ALL; state = 'checking' }
  ids.forEach(i => busy.add(i)); render()
  setTimeout(() => {
    if (ids.includes('docker')) docker.running = true
    busy.clear(); state = 'ready'; checkedAt = now(); render()
    $(ids.length === 1 ? '[data-check=' + ids[0] + ']' : '#check-all').focus()
  }, 700)
}
$('#check-all').onclick = () => check(ALL)
const login = $('#login')
function signIn(id) {
  $('#login-title').textContent = 'Đăng nhập ' + NAMES[id]; login.returnValue = ''; login.showModal()
  login.onclose = () => { if (login.returnValue === 'signed-in') { tools[id].login = true; check([id]) } }
}
render()
