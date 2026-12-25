/* Agent Studio mockup · văn phòng, bong bóng trao đổi giữa các vai, tab Chi tiết theo agent, màn duyệt. Chỉ dùng textContent. */
const $ = s => document.querySelector(s)
const params = new URLSearchParams(location.search)
const {h, chip, icons} = Chat
const R = Roster, P = OfficePlan
const room = $('#room'), canvas = $('#scene'), zoneBox = $('#zones'), seatBox = $('#seats')
let view = null, selectedRole = 'coder', focusZone = null, playing = false, highlighted = null

// Tên khu nằm trên bảng 3D trong cảnh. Nút DOM ở đây trong suốt, phủ đúng mặt bảng đang quay về camera, cho bàn phím và trình đọc màn hình.
const zoneButtons = R.zones.map(z => {
  const b = h('button', {class: 'zone-sign', 'data-zone': z.id, 'aria-pressed': 'false', 'aria-label': z.label, title: 'Xem khu ' + z.label, onclick: () => pickZone(z.id)})
  zoneBox.append(b); return b
})
const seatButtons = R.roles.map(r => {
  const b = h('button', {class: 'seat-sign', 'data-role': r.id, 'aria-pressed': 'false', title: 'Xem ' + r.label + ' đang làm gì', onclick: () => pickRole(r.id)}, r.label)
  seatBox.append(b); return b
})
function overlayRects() {
  return [...document.querySelectorAll('#room .overlay, #room .overlay > *, #resizer, #chatbar')].filter(el => el.offsetParent).map(el => el.getBoundingClientRect())
}
function placeSigns() {
  if (!view || room.classList.contains('is-list')) return
  const box = canvas.getBoundingClientRect(), blocks = overlayRects()
  const fits = (el, x, y, hide) => {
    el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.visibility = 'hidden'
    const r = el.getBoundingClientRect()
    const inside = r.left >= box.left + 4 && r.right <= box.right - 4 && r.top >= box.top + 4 && r.bottom <= box.bottom - 4
    const clear = !blocks.some(b => r.left < b.right + 6 && r.right > b.left - 6 && r.top < b.bottom + 6 && r.bottom > b.top - 6)
    const show = inside && clear && !hide
    el.style.visibility = show ? 'visible' : 'hidden'
    // Biển bị ẩn được đỗ giữa khung để không tạo vùng tràn cho #room.
    if (!show) { el.style.left = '50%'; el.style.top = '50%' }
  }
  placeZoneButtons(box, blocks)
  seatButtons.forEach(b => {
    const role = R.role(b.dataset.role), d = P.desks[role.id], p = view.project([d.x + .13, 1.95, d.z - .43])
    b.hidden = focusZone !== role.zone || playing
    if (!b.hidden) fits(b, p.x, p.y, false)
  })
  // Agent đang chọn luôn có nhãn xanh trên đầu, kể cả ở toàn cảnh.
  if (highlighted && !playing) {
    const b = seatButtons.find(s => s.dataset.role === highlighted), d = P.desks[highlighted], p = view.project([d.x + .13, 1.95, d.z - .43])
    b.hidden = false; fits(b, p.x, p.y, false)
  }
  seatBox.hidden = !seatButtons.some(b => !b.hidden)
  markLimits()
  placeBubbles()
}
// Vùng bấm nhỏ hơn 44 px (cảm ứng) hoặc 24 px (chuột) thì nới ra; hai vùng chồng nhau thì tách theo trục ít lệch nhất.
function placeZoneButtons(box, blocks) {
  const least = Chat.narrow ? 44 : 24
  const areas = zoneButtons.map(b => {
    const s = view.signBox(b.dataset.zone), w = Math.max(least, s.r - s.l + 4), hgt = Math.max(least, s.b - s.t + 4)
    return {b, x: (s.l + s.r) / 2, y: (s.t + s.b) / 2, w, h: hgt}
  })
  for (let round = 0; round < 4; round++) areas.forEach((a, i) => areas.slice(i + 1).forEach(c => {
    const ox = (a.w + c.w) / 2 - Math.abs(a.x - c.x), oy = (a.h + c.h) / 2 - Math.abs(a.y - c.y)
    if (ox <= 0 || oy <= 0) return
    const axis = ox < oy ? 'x' : 'y', move = (Math.min(ox, oy) + 1) / 2, sign = a[axis] <= c[axis] ? 1 : -1
    a[axis] -= sign * move; c[axis] += sign * move
  }))
  for (const {b, x, y, w, h: hgt} of areas) {
    const l = x - w / 2, t = y - hgt / 2
    const inside = l >= 2 && l + w <= box.width - 2 && t >= 2 && t + hgt <= box.height - 2
    const clear = !blocks.some(r => l < r.right - box.left && l + w > r.left - box.left && t < r.bottom - box.top && t + hgt > r.top - box.top)
    const show = inside && clear && !playing
    Object.assign(b.style, {left: (show ? l : 0) + 'px', top: (show ? t : 0) + 'px', width: w + 'px', height: hgt + 'px', visibility: show ? 'visible' : 'hidden'})
  }
}
// Tới giới hạn zoom thì nút tương ứng mờ đi; vẫn giữ focus nên dùng aria-disabled thay cho disabled.
function markLimits() {
  const z = view.limits
  $('[data-cmd=out]').setAttribute('aria-disabled', String(z.zoom <= z.min + 1e-4))
  $('[data-cmd=in]').setAttribute('aria-disabled', String(z.zoom >= z.max - 1e-4))
}
function pressSigns() {
  const zone = R.role(selectedRole).zone
  zoneButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.zone === zone)))
  seatButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.role === selectedRole)))
  if (view) view.lightSign(zone)
}
// Chọn khu: camera tới khu, hiện tên từng bàn; chọn agent: vòng sáng dưới ghế, tab Chi tiết theo agent đó.
function pickZone(id) {
  focusZone = id
  if (view && !room.classList.contains('is-list')) view.focus(id)
  $('#overview').hidden = false; $('#list').hidden = true
  selectAgent(R.zone(id).members[0], false)
}
function pickRole(id) { selectAgent(id, true) }
function selectAgent(id, fromAgent) {
  selectedRole = id
  highlighted = fromAgent ? id : null
  if (view && !room.classList.contains('is-list')) view.select(highlighted)
  pressSigns(); renderDetails(); placeSigns()
  if (!Chat.narrow) { Chat.collapse(false); Chat.showTab('details'); $('#details').scrollTop = 0 }
  else if (fromAgent) Chat.overlay(true, 'details')
}
function overview() {
  focusZone = null
  if (view) view.focus(null)
  $('#overview').hidden = true; $('#list').hidden = false
  pressSigns(); placeSigns()
}

// Danh sách thay thế khi không có WebGL hoặc khi chọn "Danh sách": khu, từng agent và trao đổi giữa các vai.
function fillList() {
  $('#zone-list').replaceChildren(...R.zones.map(z => h('div', {class: 'zone-row'},
    h('b', {text: z.label}),
    h('div', {class: 'agents'}, z.members.map(id => h('button', {type: 'button', onclick: () => pickRole(id), text: R.role(id).label}))))))
}
function fillTalk() {
  $('#talk-list').replaceChildren(...talk.slice(-6).reverse().map(t => h('li', {},
    h('time', {text: t.time}), h('span', {}, h('b', {text: R.role(t.from).label + ' với ' + R.role(t.to).label + ': '}), t.text))))
}
function toggleList(force) {
  const on = room.classList.toggle('is-list', force ?? !room.classList.contains('is-list'))
  $('#fallback').hidden = !on
  if (!on && view) view.select(highlighted)
  $('#list').setAttribute('aria-pressed', String(on))
  $('#list').replaceChildren(h('i', {'data-lucide': on ? 'box' : 'list'}), on ? 'Văn phòng' : 'Danh sách')
  icons()
}
$('#list').onclick = () => toggleList()
$('#overview').onclick = overview

// Bong bóng: câu agent nói với agent khác hiện trên đầu người nói, đi theo nhân vật, tự ẩn, không đè nhau.
// Khung chat không nhận các câu này; Lịch sử ghi đủ.
const talk = R.sampleTalk.slice(0,-2)
let bubbles = [], bubbleT = 0
const bubbleBox = $('#bubbles')
function say(from, to, text, ms, until) {
  const line = {time: new Date().toTimeString().slice(0, 5), from, to, text}
  talk.push(line); fillTalk()
  $('#talk').textContent = R.role(from).label + ' nói với ' + R.role(to).label + ': ' + text
  bubbles.push({from, text, start: ms, until})
}
function placeBubbles(now = bubbleT) {
  if (!view) return
  bubbleT = now
  const box = canvas.getBoundingClientRect(), live = bubbles.filter(b => now >= b.start && now < b.until)
  // Giữ nguyên phần tử của từng bong bóng để hiệu ứng hiện ra chỉ chạy một lần; bong bóng hết giờ thì gỡ.
  for (const el of [...bubbleBox.children]) if (!live.some(b => b.el === el)) el.remove()
  // Lớp điều khiển (phiên, nút chạy thử, dòng trạng thái, thanh công cụ) và bảng tên khu coi như đã chiếm chỗ.
  const placed = overlayRects().map(r => ({l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top}))
    .concat(R.zones.map(z => view.signBox(z.id)))
  for (const b of live) {
    if (!b.el) b.el = h('div', {class: 'bubble', 'data-zone': R.role(b.from).zone, 'data-overlap-ok': true}, h('b', {text: R.role(b.from).label}), h('span', {text: b.text}))
    const el = b.el
    if (!el.isConnected) bubbleBox.append(el)
    el.hidden = false
    const head = view.project(view.headOf(b.from))
    const w = el.offsetWidth, hgt = el.offsetHeight
    const clampX = v => Math.max(8 + w / 2, Math.min(box.width - 8 - w / 2, v))
    const hits = (x, y) => placed.find(p => x - w / 2 < p.r + 4 && x + w / 2 > p.l - 4 && y - hgt < p.b + 4 && y > p.t - 11) // 11 px: chừa cả đuôi bong bóng
    // Chỗ trống gần đầu người nói nhất: thử ngay trên đầu, rồi lệch ngang và cao dần, luôn trong khung.
    let x = clampX(head.x), y = head.y - 10, best = Infinity
    for (let up = 0; up <= box.height && up < best; up += 10) for (let side = 0; side <= box.width; side += 14) for (const dir of side ? [-1, 1] : [1]) {
      const cx = clampX(head.x + dir * side), cy = head.y - 10 - up, cost = up + Math.abs(cx - head.x) * .7
      if (cost < best && cy - hgt > 4 && cy < box.height - 4 && !hits(cx, cy)) { best = cost; x = cx; y = cy }
    }
    el.style.left = x + 'px'; el.style.top = y + 'px'
    el.style.setProperty('--tail', Math.max(14, Math.min(w - 14, head.x - (x - w / 2))) + 'px')
    if (!head.inside || best === Infinity) { el.hidden = true; continue }
    placed.push({l: x - w / 2, r: x + w / 2, t: y - hgt, b: y})
  }
}

function fallback() {
  toggleList(true)
  view = null; $('#list').hidden = true; $('.camera').hidden = true; $('#handoff').hidden = true
}
canvas.addEventListener('webglcontextlost', fallback)

const commands = {left: () => view.rotate(-1), right: () => view.rotate(1), out: () => view.zoomBy(-1), in: () => view.zoomBy(1), reset: overview}
document.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => view && commands[b.dataset.cmd]())

// Kéo để di chuyển, lăn chuột hoặc chụm hai ngón để zoom, bấm để chọn khu hoặc agent; phím mũi tên và +/− khi canvas có focus.
// Nghe ở #room vì bảng tên và nút chọn bàn nằm đè lên canvas. Thanh nút và danh sách giữ hành vi riêng.
const pointers = new Map()
let moved = false, fromSign = false, dragEnd = -Infinity
room.addEventListener('pointerdown', e => {
  dragEnd = -Infinity
  const sign = e.target.closest('.zone-sign, .seat-sign')
  if (!view || playing || !(sign || e.target === canvas)) return
  if (e.isPrimary) { pointers.clear(); moved = false; fromSign = !!sign }
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY})
  if (pointers.size > 1) { moved = true; for (const id of pointers.keys()) canvas.setPointerCapture(id) }
  // Bấm trên bảng thì chưa giữ con trỏ, để nút vẫn nhận click; kéo quá 4 px mới giữ.
  else if (!sign) canvas.setPointerCapture(e.pointerId)
})
room.addEventListener('pointermove', e => {
  if (!view) return
  const p = pointers.get(e.pointerId)
  if (p && !e.buttons) pointers.delete(e.pointerId) // đã nhả ở ngoài khung
  else if (p) {
    const [a, b] = pointers.values()
    if (b) {
      if (p !== a && p !== b) return
      const span = () => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid = () => [(a.x + b.x) / 2, (a.y + b.y) / 2]
      const before = span(), old = mid()
      p.x = e.clientX; p.y = e.clientY
      return view.zoomAt(span() / before, ...mid(), ...old)
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y
    if (!moved && Math.hypot(dx, dy) <= 4) return
    if (!moved) { moved = true; canvas.setPointerCapture(e.pointerId) }
    p.x = e.clientX; p.y = e.clientY
    view.pan(dx, dy); canvas.style.cursor = 'grabbing'
    return
  }
  if (!playing && e.target === canvas) canvas.style.cursor = view.pick(e.clientX, e.clientY) ? 'pointer' : 'grab'
})
function release(e) {
  if (!pointers.delete(e.pointerId) || pointers.size) return
  canvas.style.cursor = 'grab'
  if (moved) dragEnd = e.timeStamp
  else if (e.type === 'pointerup' && view && !fromSign) { const hit = view.pick(e.clientX, e.clientY); if (hit) hit.role ? pickRole(hit.role) : pickZone(hit.zone) }
}
room.addEventListener('pointerup', release)
room.addEventListener('pointercancel', release)
// Nhả sau khi kéo từ bảng không tính là bấm. Click bằng bàn phím có detail = 0 nên không bị chặn.
room.addEventListener('click', e => { if (e.detail && e.timeStamp - dragEnd < 300) { e.preventDefault(); e.stopPropagation() } }, true)
room.addEventListener('wheel', e => {
  if (!view || room.classList.contains('is-list') || e.target.closest('.overlay')) return
  e.preventDefault()
  view.zoomAt(Math.exp(-e.deltaY * .0015), e.clientX, e.clientY)
}, {passive: false})
canvas.addEventListener('keydown', e => {
  if (!view || playing) return
  const step = 48, keys = {ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]}
  if (keys[e.key]) { e.preventDefault(); view.pan(...keys[e.key]) }
  if (e.key === '+' || e.key === '=') view.zoomBy(1)
  if (e.key === '-') view.zoomBy(-1)
})

// Tab Chi tiết theo agent: đang làm gì, tệp, runtime và model thực, thời gian, token, câu nói và kết quả gần nhất.
const agents = {
  lead: {state: 'review', task: 'T-05', step: 'Điều phối, chờ Sếp duyệt', goal: 'Chia việc sắp xếp theo giá cho Coder', files: [], runtime: 'Antigravity', model: 'gemini-3-pro', time: '00:00:41', result: 'Đã gửi đề xuất T-05 để Sếp duyệt lúc 14:31.'},
  coder: {state: 'working', task: 'T-04', step: 'Viết code, lượt 2', goal: 'Thêm bộ lọc giá và màu vào FilterPanel', files: ['src/FilterPanel.tsx', 'src/products.ts', 'tests/filters.test.ts'], runtime: 'Codex', switched: true, model: 'gpt-5.2-codex', time: '00:06:12', result: '12/14 test đạt, 2 test chưa chạy.'},
  reviewer: {state: 'queued', task: 'T-03', step: 'Rà soát, chờ giới hạn tạm thời', goal: 'Rà soát thiết kế bộ lọc', files: ['design/filter-1366.png', 'design/filter-390.png'], runtime: 'Claude Code', model: 'Chưa có', time: 'Đang chờ', result: 'Lượt trước trả sửa 1 điểm cho UI Designer.'},
  'ui-designer': {state: 'done', task: 'T-03', step: 'Thiết kế, đã xong', goal: 'Thiết kế bộ lọc giá và màu', files: ['design/filter-1366.png', 'design/filter-390.png'], runtime: 'Claude Code', model: 'claude-opus-4.5', time: '00:16:40', result: 'Mockup bộ lọc ở 1366 và 390 px.'},
  qa: {state: 'failed', task: 'T-06', step: 'Kiểm thử, đã dừng', goal: 'Chạy thử trên điện thoại', files: [], runtime: 'Antigravity', model: 'Chưa có', time: 'Đã dừng', result: 'Dừng vì Antigravity cần đăng nhập lại.'},
  explorer: {idle: true, last: {task: 'T-02', goal: 'Khảo sát trang sản phẩm và bộ lọc hiện có', done: '13:58', runtime: 'Antigravity', model: 'gemini-3-pro', result: 'Ghi 6 tệp liên quan và luồng lọc hiện tại.'}}
}
const taskUsage = {'T-02': [9430, 0], 'T-03': [21540, 0], 'T-04': [48210, 1], 'T-05': [1206, 0], 'T-06': [0, 1]}
const usage = {measured: 312480, unmeasured: 3, runtimes: [['Claude Code', 40112, 2, 0], ['Codex', 8098, 1, 0], ['Antigravity', 0, 0, 1]]}
const limits = {project: 500000, tasks: {}}
// Lịch sử theo task: chờ giới hạn tạm thời rồi mới chuyển khi hết token thật.
const switches = {
  'T-04': [
    {time: '14:20', state: 'wait', title: 'Coder chờ Claude Code', text: 'Giới hạn tạm thời, lần thử 1/3, chờ 15 giây'},
    {time: '14:22', state: 'switch', title: 'Coder chuyển từ Claude Code sang Codex', text: 'Claude hết token, model thực gpt-5.2-codex'}
  ],
  'T-03': [{time: '14:28', state: 'wait', title: 'Reviewer chờ Claude Code', text: 'Giới hạn tạm thời, lần thử 2/3, còn 01:24'}]
}
const skipped = {'T-04': 'Các vai sau trong T-04 bỏ qua Claude Code. Việc mới vẫn thử Claude Code trước.'}
// Mono chỉ cho chuỗi ASCII (mã, model, giờ); chữ Việt luôn dùng Inter có đủ dấu.
const ascii = s => /^[\x20-\x7e]*$/.test(s) ? 'mono' : undefined
const measured = ([m, u]) => [m ? 'đã đo ' + R.number(m) : 'chưa đo', m && u ? 'chưa đo ' + u + ' lượt' : !m && u ? u + ' lượt' : ''].filter(Boolean).join(', ')
const lastSaid = id => [...talk].reverse().find(t => t.from === id)
const avatar = id => h('span', {class: 'avatar', 'data-zone': R.role(id).zone, 'aria-hidden': 'true', text: R.role(id).short})

function limitRow(label, key) {
  const row = h('div', {class: 'limit-row'})
  const draw = () => {
    const current = key === 'project' ? limits.project : limits.tasks[key]
    if (current) {
      row.replaceChildren(h('span', {class: 'limit-label', text: label}), h('b', {class: 'mono', text: R.number(current) + ' token'}),
        h('button', {type: 'button', class: 'ghost', onclick: () => { key === 'project' ? limits.project = 0 : delete limits.tasks[key]; draw(); status('Đã xoá giới hạn của ' + label + '. Không còn giới hạn token.') }, text: 'Xoá'}))
    } else {
      const input = h('input', {inputmode: 'numeric', placeholder: 'Không giới hạn', 'aria-label': 'Giới hạn token cho ' + label, autocomplete: 'off'})
      row.replaceChildren(h('label', {class: 'limit-label', text: label}), input,
        h('button', {type: 'button', class: 'ghost', onclick: () => {
          const v = input.value.replace(/[.\s]/g, '')
          if (!v) return status('Để trống nghĩa là không giới hạn.')
          if (!/^[1-9]\d*$/.test(v)) return status('Giới hạn phải là số nguyên dương hoặc để trống.')
          key === 'project' ? limits.project = +v : limits.tasks[key] = +v
          draw(); status('Đã đặt giới hạn cho ' + label + '.')
        }, text: 'Đặt'}))
      row.querySelector('label').htmlFor = input.id = 'limit-' + key
    }
  }
  const status = text => { $('#limit-status').textContent = text }
  draw()
  return row
}

function renderDetails() {
  const role = R.role(selectedRole), zone = R.zone(role.zone), a = agents[selectedRole]
  const box = $('#details')
  const state = !role.active ? null : a && !a.idle ? a.state : 'idle'
  const parts = [
    h('div', {class: 'agent-head'}, avatar(role.id),
      h('div', {}, h('h2', {text: role.label}), h('p', {class: 'muted small', text: zone.label + ' · ' + role.vi})),
      state === 'idle' ? h('span', {class: 'chip', 'data-state': 'idle'}, h('i', {class: 'dot'}), 'Đang rảnh') : state ? chip(state) : null),
    zone.members.length > 1 ? h('div', {class: 'members', role: 'group', 'aria-label': 'Agent trong khu ' + zone.label}, zone.members.map(id => h('button', {
      'aria-pressed': String(id === selectedRole), onclick: () => { pickRole(id); box.querySelector('.members [aria-pressed="true"]')?.focus() }
    }, R.role(id).label))) : null
  ]
  if (!role.active) {
    parts.push(h('div', {class: 'block'}, h('p', {class: 'muted', text: 'Vai này chưa dùng trong Studio. Bàn vẫn có trên mặt bằng để mở rộng sau.'})))
  } else if (!a || a.idle) {
    const last = a && a.last
    parts.push(h('section', {class: 'block', 'aria-labelledby': 'now-title'},
      h('h3', {id: 'now-title', text: 'Đang rảnh'}),
      last ? [h('p', {class: 'muted', text: 'Việc gần nhất'}),
        h('div', {class: 'row start'}, h('span', {class: 'task', text: last.task}), chip('done'), h('time', {text: last.done})),
        h('p', {class: 'goal', text: last.goal}),
        h('dl', {}, h('dt', {text: 'Runtime'}), h('dd', {text: last.runtime}), h('dt', {text: 'Model thực'}), h('dd', {class: 'mono', text: last.model}),
          h('dt', {text: 'Token đã đo'}), h('dd', {text: measured(taskUsage[last.task])}), h('dt', {text: 'Kết quả'}), h('dd', {text: last.result}))]
        : h('p', {class: 'muted', text: 'Chưa có việc nào. Gõ @' + role.tag + ' trong Chat để hỏi hoặc giao việc.'})))
  } else {
    parts.push(h('section', {class: 'block', 'aria-labelledby': 'now-title'},
      h('h3', {id: 'now-title', class: 'sr-only', text: 'Đang làm'}),
      h('div', {class: 'row start'}, h('span', {class: 'task', text: a.task}), h('span', {class: 'muted small', text: a.step})),
      h('p', {class: 'goal', text: a.goal}),
      h('dl', {},
        h('dt', {text: 'Runtime'}), h('dd', {}, a.runtime, a.switched ? h('span', {class: 'switched', text: 'tự chuyển'}) : null),
        h('dt', {text: 'Model thực'}), h('dd', {class: ascii(a.model), text: a.model}),
        h('dt', {text: 'Đã chạy'}), h('dd', {class: ascii(a.time), text: a.time}),
        h('dt', {text: 'Token đã đo'}), h('dd', {text: measured(taskUsage[a.task])}),
        h('dt', {text: 'Kết quả gần nhất'}), h('dd', {text: a.result})),
      a.files.length ? [h('p', {class: 'muted small', text: 'Tệp liên quan'}), h('ul', {class: 'files'}, a.files.map(f => h('li', {class: 'mono', text: f})))] : null))
  }
  const said = lastSaid(selectedRole)
  if (role.active) parts.push(h('section', {class: 'block', 'aria-labelledby': 'said-title'},
    h('h3', {id: 'said-title', text: 'Câu nói gần nhất'}),
    said ? h('figure', {class: 'said'}, h('blockquote', {text: said.text}), h('figcaption', {}, 'Với ' + R.role(said.to).label + ' ', h('time', {text: said.time})))
      : h('p', {class: 'muted small', text: 'Chưa nói gì với agent khác.'})))
  const task = a && !a.idle ? a.task : null, list = (task && switches[task]) || []
  if (task) parts.push(h('section', {class: 'block', id: 'switch-block', 'aria-labelledby': 'switch-title'},
    h('h3', {id: 'switch-title'}, 'Tự chuyển runtime của ' + task),
    list.length ? h('ol', {class: 'switches'}, list.map(s => h('li', {'data-state': s.state},
      h('i', {'data-lucide': s.state === 'wait' ? 'hourglass' : 'arrow-right-left'}),
      h('div', {}, h('div', {class: 'row'}, h('b', {text: s.title}), h('time', {text: s.time})), h('p', {text: s.text}))))) : h('p', {class: 'muted small', text: 'Chưa có lần tự chuyển nào.'}),
    skipped[task] ? h('p', {class: 'muted small', text: skipped[task]}) : null))
  parts.push(h('section', {class: 'block', id: 'limits-block', 'aria-labelledby': 'usage-title'},
    h('h3', {id: 'usage-title'}, 'Token và giới hạn'),
    h('dl', {class: 'usage'},
      task ? [h('dt', {text: 'Việc ' + task}), h('dd', {text: measured(taskUsage[task])})] : null,
      h('dt', {text: 'Dự án orbit-web'}), h('dd', {text: measured([usage.measured, usage.unmeasured])})),
    h('table', {class: 'runtimes'},
      h('caption', {class: 'sr-only', text: 'Token theo runtime của dự án'}),
      h('thead', {}, h('tr', {}, h('th', {scope: 'col', text: 'Runtime'}), h('th', {scope: 'col', text: 'Đã đo'}), h('th', {scope: 'col', text: 'Chưa đo'}))),
      h('tbody', {}, usage.runtimes.map(([name, m, n, u]) => h('tr', {},
        h('th', {scope: 'row', text: name}), h('td', {class: 'num', text: m ? R.number(m) + ' · ' + n + ' lượt' : '—'}), h('td', {class: 'num', text: u ? u + ' lượt' : '0'}))))),
    h('p', {class: 'muted small', text: 'Lượt chưa đo không được cộng vào tổng.'}),
    h('div', {class: 'limits'},
      h('p', {class: 'limits-title'}, h('b', {text: 'Giới hạn token'}), ' (không bắt buộc)'),
      limitRow('Dự án orbit-web', 'project'),
      task ? limitRow('Việc ' + task, task) : null,
      h('p', {class: 'muted small', text: 'Để trống thì không giới hạn. Khi token đã đo chạm mức đặt, Studio dừng trước lượt kế tiếp.'}),
      h('p', {id: 'limit-status', role: 'status'}))))
  parts.push(h('button', {class: 'replay', type: 'button', onclick: () => location.href = 'history.html'}, h('i', {'data-lucide': 'history'}), 'Xem lịch sử phiên', h('i', {'data-lucide': 'chevron-right'})))
  box.replaceChildren(...parts.filter(Boolean))
  icons()
}

// Màn duyệt nằm ở review.js, dùng chung với điện thoại. Ở đây chỉ nối kết quả vào tab Chi tiết và cột chat.
Review.setup({
  limit: () => limits.project ? R.number(limits.project) + ' cho dự án' : 'Không đặt',
  sent(kind, time, review) {
    Object.assign(agents.lead, kind === 'revise'
      ? {state: 'revising', step: 'Điều phối, sửa bản ' + review.version + ' theo ý Sếp', result: 'Đang soạn bản ' + (review.version + 1) + ' của T-05.'}
      : {state: 'rejected', step: 'Điều phối, đã dừng', result: 'Sếp từ chối T-05 lúc ' + time + '.'})
    renderDetails()
    // Đưa Sếp tới đúng chỗ vừa gửi: tab Chat, dòng cuối.
    if (Chat.narrow) Chat.overlay(true, 'chat'); else { Chat.collapse(false); Chat.showTab('chat') }
  }
})
Chat.onConnect(() => location.href = 'connections.html')

$('#connect').onclick = () => location.href = 'connections.html'
$('#history').onclick = () => location.href = 'history.html'
$('#home').onclick = () => { if (room.classList.contains('is-list') && view) toggleList(false); overview() }
$('#project').onclick = () => { $('#report').textContent = 'Dữ liệu mẫu: chọn dự án dùng hộp thoại thư mục của Windows.' }

// Chạy thử bàn giao bằng dữ liệu mẫu: Trưởng phòng rời ghế, qua cửa phòng và lối đi chung, giao T-05 cho Coder rồi về.
const demo = $('#handoff'), report = $('#report'), marker = $('#marker')
let raf = 0, start = 0
function demoBubbles() {
  bubbles = []
  const A = view.arrive
  say('lead', 'coder', '@coder thêm sắp xếp theo giá, Sếp đã duyệt T-05.', A - 1400, A + 3600)
  say('coder', 'lead', 'Rõ, em bắt đầu.', A + 900, A + 5200)
}
function stopDemo(message) {
  cancelAnimationFrame(raf); playing = false; bubbles = []
  room.classList.remove('playing'); marker.hidden = true
  demo.replaceChildren(h('i', {'data-lucide': 'play'}), 'Thử lại bàn giao'); icons()
  if (message) report.textContent = message
  view.rest(); placeSigns(); renderDetails()
}
function showFrame(t) {
  const s = view.step(t)
  const talking = bubbles.some(b => b.from === 'lead' && t >= b.start && t < b.until)
  marker.hidden = talking
  marker.style.left = s.screen.x + 'px'; marker.style.top = s.screen.y + 'px'
  marker.textContent = t < view.leave ? 'Trưởng phòng · T-05' : 'Trưởng phòng'
  report.textContent = ''
  placeBubbles(t)
}
function frame(now) {
  const t = now - start
  if (t >= view.duration) return stopDemo('Trưởng phòng đã về phòng. Coder nhận T-05.')
  showFrame(t)
  raf = requestAnimationFrame(frame)
}
demo.onclick = () => {
  if (!view) return
  if (playing) return stopDemo('Đã dừng chạy thử')
  if (room.classList.contains('is-list')) toggleList(false)
  overview()
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Giảm chuyển động: không đi bộ, không bong bóng; câu nói vào danh sách thay thế.
    say('lead', 'coder', '@coder thêm sắp xếp theo giá, Sếp đã duyệt T-05.', 0, 0)
    say('coder', 'lead', 'Rõ, em bắt đầu.', 0, 0)
    bubbles = []; toggleList(true)
    report.textContent = 'Trưởng phòng đã giao T-05 cho Coder'; return
  }
  playing = true; room.classList.add('playing'); marker.hidden = false; placeSigns(); demoBubbles()
  demo.replaceChildren(h('i', {'data-lucide': 'x'}), 'Dừng chạy thử'); icons()
  start = performance.now(); raf = requestAnimationFrame(frame)
}

// Dựng cảnh sau lần vẽ đầu để trang dùng được ngay; trong lúc dựng hiện trạng thái tải.
async function startScene() {
  // Chữ trên bảng tên vẽ bằng Inter: chờ font (có dấu tiếng Việt) rồi mới vẽ, quá 3 giây thì dựng luôn.
  const names = R.zones.map(z => z.label).join(' ')
  await Promise.race([document.fonts.load('700 64px Inter', names), new Promise(r => setTimeout(r, 3000))]).catch(() => {})
  try {
    if (params.get('webgl') === 'off') throw new Error('Mô phỏng thiếu WebGL')
    view = buildOffice(canvas)
    view.onDraw(placeSigns)
    pressSigns(); placeSigns()
  } catch (error) { console.warn(error); fallback() }
  $('#loading').hidden = true; room.removeAttribute('aria-busy')
  if (!view) demo.hidden = true
  if (params.get('zone')) pickZone(params.get('zone'))
  if (view && params.get('turn')) for (let i = 0; i < +params.get('turn'); i++) view.rotate(1)
  if (view && params.get('zoom')) view.zoomTo(params.get('zoom') === 'min' ? 0 : +params.get('zoom'))
  if (params.get('agent')) { document.body.classList.add('instant'); pickRole(params.get('agent')); setTimeout(() => document.body.classList.remove('instant'), 600) }
  // ?walk=ms hoặc ?bubbles=1: dựng đúng một khung hình của chạy thử để soát đường đi và bong bóng.
  const walk = params.get('bubbles') ? view && view.arrive + 1300 : +params.get('walk')
  if ((walk || !view) && (!view || matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    say('lead', 'coder', '@coder thêm sắp xếp theo giá, Sếp đã duyệt T-05.', 0, 0)
    say('coder', 'lead', 'Rõ, em bắt đầu.', 0, 0)
    bubbles = []; toggleList(true)
  } else if (walk && view) {
    playing = true; room.classList.add('playing'); placeSigns()
    demo.replaceChildren(h('i', {'data-lucide':'x'}), 'Dừng chạy thử'); icons()
    demoBubbles(); showFrame(walk)
  }
  const target = {limits: '#limits-block', switch: '#switch-block'}[params.get('focus')]
  // Chỉ cuộn cột Chi tiết, không cuộn cả trang.
  const el = target && $(target), box = $('#details')
  if (el) box.scrollTop = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8
}

// Trạng thái dựng sẵn theo tham số để chụp ảnh từng màn.
fillList(); fillTalk(); renderDetails(); pressSigns()
const open = params.get('open')
// Mở sẵn theo tham số thì không chạy hiệu ứng trượt vào.
if (open) { document.body.classList.add('instant'); Chat.narrow ? Chat.overlay(true, open) : Chat.showTab(open); setTimeout(() => document.body.classList.remove('instant'), 600) }
if (params.get('collapsed')) Chat.collapse(true)
if (params.get('mention')) Chat.mention('@')
Review.fromParams(params)
icons()
// Chiều cao đầu trang thay đổi theo bề ngang; cảnh dưới 1024 px lấp phần còn lại phía trên thanh Chat.
const head = document.querySelector('header')
new ResizeObserver(() => document.body.style.setProperty('--head', head.offsetHeight + 'px')).observe(head)
requestAnimationFrame(() => setTimeout(startScene, 0))
