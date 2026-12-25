/* Agent Studio mockup · chat nhóm với gợi ý @ (máy tính và điện thoại); trên máy tính có thêm tab Chat/Chi tiết, kéo đổi bề rộng, thu gọn. Chỉ dùng textContent. */
const Chat = (() => {
  const $ = s => document.querySelector(s)
  const params = new URLSearchParams(location.search)
  const R = Roster, phone = Device.phone
  const icons = () => Kit.createIcons({icons: Object.assign({}, Kit, KitIcons), attrs: {'aria-hidden': 'true'}})
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else el.setAttribute(k, v === true ? '' : v)
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
    return el
  }
  const icon = name => h('i', {'data-lucide': name})
  const STATES = {
    queued: 'Chờ nhận', working: 'Đang làm', review: 'Chờ duyệt', done: 'Kết quả', failed: 'Lỗi', approved: 'Đã duyệt',
    revising: 'Đang sửa theo ý Sếp', rejected: 'Đã từ chối'
  }
  const chip = state => h('span', {class: 'chip', 'data-state': state}, h('i', {class: 'dot'}), STATES[state])

  // Đoạn văn có @tag: tag hợp lệ thành nhãn, phần còn lại giữ nguyên chữ.
  function richText(text, tagsActive = true) {
    const p = h('p', {class: 'text'})
    const pattern = /(^|\s)@([a-z0-9-]+)/gi
    let last = 0, m
    while ((m = pattern.exec(text))) {
      const role = R.byTag(m[2])
      if (!role) continue
      const start = m.index + m[1].length
      p.append(document.createTextNode(text.slice(last, start)))
      p.append(h('span', {class: tagsActive ? 'mention' : 'mention quiet', title: role.label + ' · ' + role.vi, text: '@' + role.tag}))
      last = start + 1 + m[2].length
    }
    p.append(document.createTextNode(text.slice(last)))
    return p
  }
  function avatar(roleId) {
    const role = R.role(roleId)
    return h('span', {class: 'avatar', 'data-zone': role.zone, 'aria-hidden': 'true', text: role.short})
  }

  // Dữ liệu mẫu: một buổi làm việc trên orbit-web.
  const sample = [
    {kind: 'divider', text: 'Hôm nay'},
    {kind: 'message', author: 'user', time: '14:02', text: 'Trang sản phẩm cần lọc theo giá và màu. Làm giúp nhé.'},
    {kind: 'reply', author: 'lead', time: '14:02', runtime: 'Antigravity', model: 'gemini-3-pro',
      text: 'Dạ Sếp, em chia làm hai việc: thiết kế bộ lọc trước, Coder làm sau khi có thiết kế.'},
    {kind: 'reply', author: 'ui-designer', time: '14:19', runtime: 'Claude Code', model: 'claude-opus-4.5', tokens: 21540, task: 'T-03', state: 'done',
      text: 'Dạ Sếp, thiết kế bộ lọc xong rồi: thanh trượt giá, 8 ô màu và nút Xoá lọc. Ảnh chụp 1366 và 390 px nằm trong Chi tiết' + (phone ? ' trên máy tính.' : '.')},
    {kind: 'failover', time: '14:22', task: 'T-04', title: 'Claude hết token, chuyển Coder sang Codex',
      detail: 'Claude Code sang Codex, model thực gpt-5.2-codex', note: 'Chạy lại trọn bước Coder từ cùng gói việc, không dùng phần sửa của lượt lỗi.'},
    {kind: 'message', author: 'user', time: '14:25', task: 'T-04', state: 'queued', text: '@coder nhớ giữ bộ lọc khi tải lại trang nhé', note: 'Góp ý cho T-04, chuyển cho Coder ở bước an toàn kế tiếp'},
    {kind: 'reply', author: 'coder', time: '14:26', runtime: 'Codex', model: 'gpt-5.2-codex', tokens: 8098, task: 'T-04', state: 'working',
      text: 'Dạ Sếp, em lưu bộ lọc vào URL để tải lại không mất. Còn 2 test chưa chạy.'},
    {kind: 'wait', time: '14:28', task: 'T-03', title: 'Reviewer chờ Claude Code (429 tạm thời)', attempt: 'Lần thử 2/3', seconds: 84, total: 120},
    {kind: 'message', author: 'user', time: '14:29', text: '@qa chạy thử trên điện thoại giúp nhé'},
    {kind: 'error', time: '14:29', author: 'qa', title: 'QA dừng: Antigravity cần đăng nhập lại',
      detail: phone ? 'Mở Agent Studio trên máy tính, vào Kết nối, đăng nhập lại Antigravity. Xong thì Sếp gửi lại tin này.'
        : 'Không tự chuyển runtime vì đây không phải lỗi hết token. Đăng nhập lại ở Kết nối rồi gửi lại tin.', action: 'Mở Kết nối'},
    {kind: 'message', author: 'user', time: '14:31', text: 'Thêm sắp xếp theo giá tăng dần nữa'},
    {kind: 'reply', author: 'lead', time: '14:31', runtime: 'Antigravity', model: 'gemini-3-pro',
      text: 'Dạ Sếp, việc này sửa tệp nên cần Sếp duyệt trước khi Coder bắt đầu.',
      approval: 'T-05'}
  ]

  const log = $('#log'), draft = $('#draft'), list = $('#mentions'), errorBox = $('#compose-error')
  let onApprove = () => {}, onConnect = () => {}, project = 'orbit-web', blocked = () => ''

  function header(name, time, meta) {
    return [h('div', {class: 'msg-head'}, h('b', {text: name}), h('time', {text: time})), meta ? h('p', {class: 'meta', text: meta}) : null]
  }
  function render(m) {
    if (m.kind === 'divider') return h('div', {class: 'divider', role: 'separator'}, h('span', {text: m.text}))
    if (m.kind === 'message') {
      return h('article', {class: 'msg user', 'aria-label': R.boss + ' lúc ' + m.time},
        header(R.boss, m.time),
        richText(m.text),
        m.state ? h('div', {class: 'msg-foot'}, m.task && !m.note ? h('span', {class: 'about', text: m.task}) : null, chip(m.state), m.note ? h('span', {text: m.note}) : null) : null)
    }
    if (m.kind === 'reply') {
      const role = R.role(m.author)
      const meta = [m.runtime, m.model].filter(Boolean).join(' · ')
      const body = h('div', {class: 'msg-body'}, header(role.label, m.time, meta), richText(m.text, false))
      if (m.approval) body.append(h('div', {class: 'msg-foot', 'data-approval': m.approval},
        h('span', {class: 'task', text: m.approval}), chip('review'),
        h('button', {class: 'link', type: 'button', onclick: () => onApprove(), text: 'Xem và duyệt'})))
      if (m.state || m.tokens) {
        body.append(h('div', {class: 'msg-foot'}, m.state ? chip(m.state) : null,
          m.task ? h('span', {class: 'task', text: m.task}) : null,
          m.tokens ? h('span', {class: 'mono', text: R.number(m.tokens) + ' token'}) : null))
      }
      return h('article', {class: 'msg agent', 'aria-label': role.label + ' lúc ' + m.time}, avatar(m.author), body)
    }
    if (m.kind === 'failover') {
      return h('div', {class: 'event failover'}, icon('arrow-right-left'),
        h('div', {}, h('div', {class: 'event-head'}, h('b', {text: m.title}), h('time', {text: m.time})),
          h('p', {}, h('span', {class: 'task', text: m.task}), ' ' + m.detail),
          h('p', {text: m.note})))
    }
    if (m.kind === 'wait') {
      const left = h('span', {class: 'countdown mono', 'aria-live': 'off'})
      const bar = h('div', {class: 'bar', role: 'progressbar', 'aria-label': 'Thời gian chờ còn lại', 'aria-valuemin': '0', 'aria-valuemax': String(m.total)}, h('span'))
      const box = h('div', {class: 'event wait'}, icon('hourglass'),
        h('div', {}, h('div', {class: 'event-head'}, h('b', {text: m.title}), h('time', {text: m.time})),
          h('p', {}, h('span', {class: 'task', text: m.task}), ' ' + m.attempt + ', thử lại sau ', left),
          bar))
      let remain = m.seconds
      const tick = () => {
        left.textContent = String(Math.floor(remain / 60)).padStart(2, '0') + ':' + String(remain % 60).padStart(2, '0')
        bar.setAttribute('aria-valuenow', String(remain))
        bar.firstChild.style.transform = 'scaleX(' + (remain / m.total) + ')'
        if (remain > 0) remain--
      }
      tick(); setInterval(tick, 1000)
      return box
    }
    if (m.kind === 'error') {
      return h('div', {class: 'event error', role: 'group', 'aria-label': 'Lỗi lúc ' + m.time}, icon('circle-alert'),
        h('div', {}, h('div', {class: 'event-head'}, h('b', {text: m.title}), h('time', {text: m.time})),
          h('p', {text: m.detail}),
          h('div', {class: 'msg-foot'}, chip('failed'),
            phone ? h('span', {class: 'on-desktop'}, icon('monitor'), 'Làm trên máy tính') : h('button', {class: 'link', type: 'button', onclick: () => onConnect(), text: m.action}))))
    }
    if (m.kind === 'notice') return h('div', {class: 'event notice'}, icon('message-square'), h('p', {text: m.text}), h('time', {text: m.time}))
    return h('div')
  }

  function fill(state) {
    log.replaceChildren()
    if (state === 'empty') {
      log.append(h('div', {class: 'empty'}, icon('message-square'),
        h('h3', {text: 'Chưa có tin nào trong ' + project}),
        h('p', {text: 'Sếp nhắn Trưởng phòng để giao việc. Muốn hỏi thẳng một vai trò thì gõ @ rồi chọn tên.'})))
    } else {
      log.append(h('button', {class: 'older', type: 'button', onclick: e => { e.target.textContent = 'Đã tải hết tin cũ'; e.target.disabled = true }}, 'Tải tin cũ hơn'))
      sample.forEach(m => log.append(render(m)))
    }
    icons()
  }

  // Gợi ý @: tên tiếng Việt, mã ASCII; vai chưa chạy trong Studio có nhãn và không chọn được.
  let options = [], active = -1, query = null
  function tokenBeforeCaret() {
    const before = draft.value.slice(0, draft.selectionStart)
    const m = /(^|\s)@([a-z0-9-]*)$/i.exec(before)
    return m ? {text: m[2], start: before.length - m[2].length - 1} : null
  }
  function openList() {
    const t = tokenBeforeCaret()
    if (!t) return closeList()
    query = t
    const q = R.fold(t.text)
    options = R.roles.filter(r => !q || r.tag.startsWith(q) || R.fold(r.label).includes(q) || R.fold(r.vi).includes(q))
    // Chưa gõ gì sau @: gộp các vai chưa chạy thành một dòng để danh sách gọn; gõ tiếp thì hiện riêng từng vai.
    const idle = !q ? options.filter(r => !r.active) : []
    if (idle.length) options = options.filter(r => r.active)
    if (!options.length) return closeList()
    const rows = options.map((r, i) => h('div', {
      role: 'option', id: 'opt-' + r.id, class: 'option', 'aria-selected': 'false', 'aria-disabled': r.active ? undefined : 'true',
      onmousedown: e => { e.preventDefault(); if (r.active) choose(i) }
    }, avatar(r.id), h('span', {class: 'who'}, h('b', {text: r.label}), h('small', {text: r.active ? r.vi : 'Chưa dùng trong Studio'})), h('span', {class: 'tag mono', text: '@' + r.tag})))
    if (idle.length) rows.push(h('div', {role: 'option', id: 'opt-idle', class: 'option idle', 'aria-selected': 'false', 'aria-disabled': 'true'},
      h('span', {class: 'who'}, h('b', {text: idle.map(r => r.label).join(', ')}), h('small', {text: 'Chưa dùng trong Studio'}))))
    list.replaceChildren(...rows)
    list.hidden = false
    list.tabIndex = list.scrollHeight > list.clientHeight + 1 ? 0 : -1
    move(options.findIndex(r => r.active))
  }
  function move(i) {
    active = i
    ;[...list.children].forEach((el, k) => el.setAttribute('aria-selected', String(k === i)))
    if (i >= 0) { draft.setAttribute('aria-activedescendant', 'opt-' + options[i].id); list.children[i].scrollIntoView({block: 'nearest'}) }
  }
  function closeList() { list.hidden = true; active = -1; draft.removeAttribute('aria-activedescendant') }
  function choose(i) {
    const r = options[i], end = draft.selectionStart
    draft.setRangeText('@' + r.tag + ' ', query.start, end, 'end')
    closeList(); draft.focus(); saveDraft()
  }
  function step(dir) {
    if (!options.length) return
    let i = active
    for (let n = 0; n < options.length; n++) { i = (i + dir + options.length) % options.length; if (options[i].active) break }
    move(i)
  }
  // Bản nháp theo dự án, giữ qua lần tải lại và lúc mất kết nối.
  const key = () => 'studio-draft:' + project
  const saveDraft = () => { try { localStorage.setItem(key(), draft.value) } catch {} }
  const loadDraft = () => { try { draft.value = localStorage.getItem(key()) || '' } catch {} }
  function validate(text) {
    const found = R.parseMentions(text)
    if (found.invalid.length) return 'Không có vai trò @' + found.invalid[0] + '. Chọn một vai trò trong gợi ý.'
    if (found.inactive.length) return R.role(found.inactive[0]).label + ' chưa dùng trong Studio. Bỏ tag này hoặc nhắn Trưởng phòng.'
    if (!text.trim()) return 'Tin nhắn đang trống.'
    return ''
  }
  function send(e) {
    e.preventDefault()
    const text = draft.value
    const problem = validate(text) || blocked()
    errorBox.textContent = problem
    if (problem) { draft.focus(); return }
    const found = R.parseMentions(text)
    const now = new Date().toTimeString().slice(0, 5)
    log.querySelector('.empty')?.remove()
    log.append(render({kind: 'message', author: 'user', time: now, text, state: 'queued',
      note: found.valid.length ? 'Gửi cho ' + found.valid.map(id => R.role(id).label).join(', ') : 'Trưởng phòng sẽ trả lời hoặc phân công'}))
    icons()
    log.scrollTop = log.scrollHeight
    draft.value = ''; saveDraft(); closeList()
  }

  draft.addEventListener('input', () => { errorBox.textContent = ''; saveDraft(); openList() })
  draft.addEventListener('click', openList)
  draft.addEventListener('keydown', e => {
    if (!list.hidden) {
      if (e.key === 'ArrowDown') { e.preventDefault(); step(1); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); return }
      if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) { e.preventDefault(); choose(active); return }
      if (e.key === 'Escape') { e.preventDefault(); closeList(); return }
    }
    // Bàn phím ảo không có Shift + Enter tiện dùng: trên điện thoại Enter là xuống dòng, gửi bằng nút.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !phone) send(e)
  })
  draft.addEventListener('blur', () => setTimeout(closeList, 120))
  $('#composer').addEventListener('submit', send)

  // Tab Chat/Chi tiết theo mẫu tablist, mũi tên trái phải để chuyển.
  const tabs = [$('#tab-chat'), $('#tab-details')].filter(Boolean)
  function showTab(name, focus = false) {
    tabs.forEach(t => {
      const on = t.getAttribute('aria-controls') === name
      t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1
      $('#' + t.getAttribute('aria-controls')).hidden = !on
      if (on && focus) t.focus()
    })
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => showTab(t.getAttribute('aria-controls')))
    t.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); showTab(tabs[(i + 1) % 2].getAttribute('aria-controls'), true) }
    })
  })

  // Bề rộng cột 320–560 px, văn phòng giữ tối thiểu 640 px; lưu khi người dùng tự kéo.
  const shell = $('#shell'), resizer = $('#resizer'), MIN = 320, MAX = 560
  const maxWidth = () => Math.max(MIN, Math.min(MAX, innerWidth - 640))
  let width = 384
  try { width = +localStorage.getItem('studio-panel-width') || 384 } catch {}
  if (params.get('width')) width = +params.get('width')
  function setWidth(w, save) {
    if (!resizer) return
    width = Math.round(Math.max(MIN, Math.min(maxWidth(), w)))
    shell.style.setProperty('--panel-w', width + 'px')
    resizer.setAttribute('aria-valuenow', String(width))
    resizer.setAttribute('aria-valuetext', width + ' px')
    resizer.setAttribute('aria-valuemax', String(maxWidth()))
    if (save) try { localStorage.setItem('studio-panel-width', String(width)) } catch {}
  }
  setWidth(width)
  addEventListener('resize', () => setWidth(width))
  resizer?.addEventListener('pointerdown', e => {
    resizer.setPointerCapture(e.pointerId)
    const startX = e.clientX, startW = width
    const moveTo = ev => setWidth(startW + startX - ev.clientX, true)
    resizer.addEventListener('pointermove', moveTo)
    resizer.addEventListener('pointerup', () => resizer.removeEventListener('pointermove', moveTo), {once: true})
  })
  resizer?.addEventListener('keydown', e => {
    const steps = {ArrowLeft: 16, ArrowRight: -16, PageUp: 64, PageDown: -64}
    if (e.key in steps) { e.preventDefault(); setWidth(width + steps[e.key], true) }
    if (e.key === 'Home') { e.preventDefault(); setWidth(MIN, true) }
    if (e.key === 'End') { e.preventDefault(); setWidth(MAX, true) }
  })

  // Thu gọn còn thanh dọc; mở lại giữ nguyên bản nháp vì ô soạn không bị xoá.
  const rail = $('#rail'), panel = $('#panel')
  function collapse(on) {
    shell.classList.toggle('collapsed', on)
    rail.hidden = !on
    panel.hidden = on
    if (on) $('#expand-chat').focus()
  }
  $('#collapse')?.addEventListener('click', () => collapse(true))
  $('#expand-chat')?.addEventListener('click', () => { collapse(false); showTab('chat'); draft.focus() })
  $('#expand-details')?.addEventListener('click', () => { collapse(false); showTab('details', true) })

  // Từ 600 tới 1023 px cột là lớp phủ có nút quay lại văn phòng. Điện thoại không có lớp phủ này.
  const chatbar = $('#chatbar')
  function overlay(on, tab) {
    document.body.classList.toggle('panel-open', on)
    $('#room').inert = on; document.querySelector('header').inert = on
    if (tab) showTab(tab)
    if (on) (tab === 'details' ? $('#tab-details') : draft).focus({preventScroll: true})
    else chatbar.focus({preventScroll: true})
  }
  chatbar?.addEventListener('click', () => overlay(true, 'chat'))
  $('#back')?.addEventListener('click', () => overlay(false))
  addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('panel-open') && list.hidden) overlay(false) })

  fill(params.get('state'))
  loadDraft()
  const toEnd = () => { log.scrollTop = log.scrollHeight }
  toEnd(); document.fonts.ready.then(toEnd); addEventListener('load', toEnd)

  return {
    showTab, collapse, overlay, icons, h, chip, render, fill,
    get narrow() { return innerWidth < 1024 },
    onApprove(f) { onApprove = f }, onConnect(f) { onConnect = f }, onBlocked(f) { blocked = f },
    // Đổi dự án trên điện thoại: cất bản nháp cũ, mở dòng tin và bản nháp của dự án kia.
    open(name) {
      saveDraft(); project = name; loadDraft(); errorBox.textContent = ''
      log.setAttribute('aria-label', 'Tin nhắn của dự án ' + name)
      fill(name === 'orbit-web' ? null : 'empty'); log.scrollTop = log.scrollHeight
    },
    // Bản đã trả lại hoặc bị từ chối: gỡ nút duyệt trên tin cũ, ghi trạng thái mới.
    closeApproval(task, state, text) {
      log.querySelectorAll('[data-approval="' + task + '"]').forEach(f => f.replaceChildren(h('span', {class: 'task', text: task}), chip(state), h('span', {text})))
    },
    end() { log.scrollTop = log.scrollHeight; log.focus({preventScroll: true}) },
    say(m) { log.querySelector('.empty')?.remove(); log.append(render(m)); icons(); log.scrollTop = log.scrollHeight },
    mention(text) { draft.value = text; draft.focus(); draft.setSelectionRange(text.length, text.length); openList() }
  }
})()
