/* Agent Studio mockup · hộp thoại "Mở trên điện thoại" trên máy tính. Dữ liệu mẫu, không gọi Tailscale. Chỉ dùng textContent. */
(() => {
  const $ = s => document.querySelector(s), {h, icons} = Chat, {params} = Device
  const dialog = $('#access-dialog'), toggle = $('#access-switch'), qr = $('#qr')
  const TTL = 120
  let running = true, on = false, left = 0, timer = 0, seed = 7, asking = null
  const devices = [
    {name: 'iPhone của Sếp', info: 'Ghép 20/12, còn 28 ngày. Dùng gần nhất hôm nay 14:10.'},
    {name: 'Điện thoại dự phòng', info: 'Ghép 02/12, còn 10 ngày. Dùng gần nhất 11/12.'}
  ]

  // Hình giống mã QR để thấy bố cục; ô bên trong là số giả ngẫu nhiên, quét không ra gì.
  function drawCode() {
    const N = 25, ns = 'http://www.w3.org/2000/svg'
    let r = seed++ * 7919, d = ''
    const rand = () => (r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const corner = (x, y) => x < 8 && y < 8 || x > N - 9 && y < 8 || x < 8 && y > N - 9
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!corner(x, y) && rand() > .5) d += `M${x} ${y}h1v1h-1z`
    for (const [x, y] of [[0, 0], [N - 7, 0], [0, N - 7]]) d += `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`
    const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path')
    svg.setAttribute('viewBox', `-2 -2 ${N + 4} ${N + 4}`); svg.setAttribute('shape-rendering', 'crispEdges'); svg.setAttribute('aria-hidden', 'true')
    path.setAttribute('d', d); path.setAttribute('fill', '#162742'); path.setAttribute('fill-rule', 'evenodd')
    svg.append(path); qr.replaceChildren(svg)
  }
  function tick() {
    const old = left <= 0
    delete qr.dataset.why
    qr.classList.toggle('old', old)
    $('#qr-bar').setAttribute('aria-valuenow', String(left)); $('#qr-bar span').style.transform = 'scaleX(' + left / TTL + ')'
    qr.setAttribute('aria-label', old ? 'Mã QR đã hết hạn' : 'Mã QR để ghép điện thoại, dữ liệu mẫu')
    if (old) { $('#qr-time').textContent = 'Tạo mã khác để ghép tiếp.'; $('#qr-status').textContent = 'Mã ghép đã hết hạn'; return clearInterval(timer) }
    $('#qr-time').replaceChildren('Dùng một lần, còn ', h('b', {text: String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0')}))
    left--
  }
  function newCode(seconds = TTL) {
    clearInterval(timer); drawCode(); left = seconds; $('#qr-status').textContent = $('#pair-result').textContent = ''
    tick(); if (left > 0) timer = setInterval(tick, 1000)
  }
  function render() {
    $('#ts-down').hidden = running
    toggle.disabled = !running
    toggle.setAttribute('aria-checked', String(on && running))
    toggle.querySelector('.switch-text').textContent = on && running ? 'Bật' : 'Tắt'
    $('#access-note').textContent = !running ? 'Cần Tailscale chạy trên máy này trước khi bật.'
      : on ? 'Chỉ thiết bị đăng nhập cùng tài khoản Tailscale và đã ghép mới mở được. Tắt thì mọi điện thoại mất kết nối ngay.'
        : 'Đang tắt, không điện thoại nào mở được. Bật lên để lấy địa chỉ và mã ghép.'
    $('#pair-grid').hidden = !(on && running) || !!asking
    $('#pair-ask').hidden = !asking
    const dot = $('#access .dot'); dot.hidden = !(on && running)
    $('#access').title = on && running ? 'Đang cho phép điện thoại truy cập' : 'Điện thoại chưa truy cập được'
  }
  // Điện thoại vừa quét: mã đã dùng xong, chờ Sếp so số rồi quyết. Tên thiết bị do điện thoại gửi nên chỉ hiện dạng chữ.
  function ask(device) {
    asking = device; clearInterval(timer); render()
    $('#ask-title').textContent = device.name + ' muốn ghép với máy này'
    $('#ask-number').textContent = device.number
    $('#ask-help').textContent = 'Chỉ bấm Cho phép khi điện thoại trong tay Sếp cũng hiện ' + device.number + '. Khác số hoặc không phải máy của Sếp thì bấm Từ chối.'
  }
  function answer(allow) {
    const d = asking; asking = null; render()
    if (allow) devices.push({name: d.name, info: 'Vừa ghép hôm nay, còn 30 ngày.'})
    renderDevices(); left = 0; tick()
    $('#qr-time').textContent = 'Mã này đã dùng xong.'; qr.dataset.why = 'Mã đã dùng'; qr.setAttribute('aria-label', 'Mã QR đã dùng'); $('#qr-status').textContent = ''
    $('#pair-result').textContent = allow ? 'Đã cho phép ' + d.name + '. Điện thoại vào được chat ngay.' : 'Đã từ chối ' + d.name + '. Thiết bị đó không đọc được gì.'
    $('#pair-result').classList.toggle('bad', !allow)
    $('#qr-new').focus()
  }
  $('#ask-allow').onclick = () => answer(true)
  $('#ask-deny').onclick = () => answer(false)
  function setOn(next, seconds) { asking = null; on = next; render(); on ? newCode(seconds) : clearInterval(timer) }

  // Gỡ thiết bị hỏi lại ngay trong dòng, vì gỡ xong mất quyền ngay và phải quét mã mới.
  function renderDevices(asking) {
    $('#devices').replaceChildren(...devices.map(d => h('li', {}, h('i', {'data-lucide': 'smartphone'}),
      h('div', {}, h('b', {text: d.name}), h('p', {text: d === asking ? 'Gỡ thiết bị này? Nó mất quyền ngay, muốn dùng lại phải quét mã mới.' : d.info})),
      d === asking
        ? h('div', {class: 'confirm'}, h('button', {type: 'button', class: 'ghost', onclick: () => { renderDevices(); focusRemove(d) }, text: 'Giữ lại'}),
          h('button', {type: 'button', class: 'ghost remove', onclick: () => {
            devices.splice(devices.indexOf(d), 1); renderDevices()
            $('#devices-status').textContent = 'Đã gỡ ' + d.name + '.'; $('#access-title').focus({preventScroll: true})
          }, text: 'Gỡ thiết bị'}))
        : h('button', {type: 'button', class: 'ghost', 'data-device': d.name, 'aria-label': 'Gỡ ' + d.name, onclick: () => { $('#devices-status').textContent = ''; renderDevices(d); $('#devices .confirm button').focus() }, text: 'Gỡ'}))))
    if (!devices.length) $('#devices').append(h('li', {}, h('i', {'data-lucide': 'smartphone'}), h('p', {text: 'Chưa có điện thoại nào được ghép.'})))
    icons()
  }
  const focusRemove = d => $('#devices [data-device="' + d.name + '"]').focus()

  function open() { render(); renderDevices(); $('#devices-status').textContent = ''; if (on) newCode(); dialog.showModal() }
  $('#access').onclick = open
  $('#access-close').onclick = () => dialog.close()
  // Đóng hộp thoại thì mã đang hiện và yêu cầu đang chờ đều mất hiệu lực; mở lại là mã mới.
  dialog.addEventListener('close', () => { clearInterval(timer); left = 0; asking = null })
  toggle.onclick = () => setOn(!on)
  $('#qr-new').onclick = () => newCode()
  $('#ts-check').onclick = e => {
    const b = e.currentTarget; b.disabled = true
    setTimeout(() => { b.disabled = false; running = true; render(); toggle.focus() }, 500)
  }
  $('#address-copy').onclick = async () => {
    const s = $('#address-copy span')
    try { await navigator.clipboard.writeText($('#address').textContent); s.textContent = 'Đã chép' } catch { s.textContent = 'Không chép được' }
    setTimeout(() => { s.textContent = 'Chép' }, 2000)
  }
  // ?access=1 (tắt), on (đang bật), ask (điện thoại vừa quét, chờ cho phép), expired (mã hết hạn), tailscale (Tailscale chưa chạy): dựng sẵn để chụp.
  const want = params.get('access')
  if (want) { dialog.classList.add('instant'); running = want !== 'tailscale'; open(); if (want === 'on' || want === 'ask') setOn(true); if (want === 'ask') ask({name: 'iPhone 15, Safari', number: '482 913'}); if (want === 'expired') setOn(true, 0); setTimeout(() => dialog.classList.remove('instant'), 600) }
  icons()
})()
