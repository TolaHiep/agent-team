/* Agent Studio mockup · điện thoại: chỉ chat. Vùng nhìn thấy khi bàn phím mở, trạng thái kết nối, chọn dự án. Chỉ dùng textContent. */
(() => {
  const $ = s => document.querySelector(s)
  const {params} = Device, {h, icons} = Chat, root = document.documentElement
  const log = $('#log'), draft = $('#draft'), send = $('#send'), chat = $('#chat')
  // Không còn tab nên khung chat là một vùng có tên.
  chat.setAttribute('role', 'region'); chat.removeAttribute('aria-labelledby'); chat.setAttribute('aria-label', 'Chat')
  draft.placeholder = 'Nhắn Trưởng phòng hoặc gõ @'
  draft.removeAttribute('aria-describedby')
  draft.rows = 1

  const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 60
  // Bàn phím ảo: Safari iOS chỉ thu visualViewport, Chrome Android thu cả trang. Lấy visualViewport cho cả hai.
  const vv = window.visualViewport
  function fit() {
    if (!vv || vv.scale > 1.01) return // đang phóng to để đọc thì không đổi bố cục
    const stick = atEnd()
    root.style.setProperty('--vvh', vv.height + 'px')
    root.style.setProperty('--vvt', vv.offsetTop + 'px')
    const typing = document.activeElement?.matches('textarea')
    const kb = typing && Math.max(innerHeight, tallest) - vv.height > 120
    root.classList.toggle('kb', kb); root.classList.toggle('short', vv.height < 260)
    if (stick) log.scrollTop = log.scrollHeight
  }
  let tallest = innerHeight
  addEventListener('orientationchange', () => { tallest = 0; setTimeout(() => { tallest = innerHeight; fit() }, 300) })
  vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit)
  document.addEventListener('focusin', fit); document.addEventListener('focusout', () => setTimeout(fit, 50))

  // Ô soạn cao dần theo nội dung, giới hạn bằng max-height.
  function grow() {
    const stick = atEnd()
    draft.style.height = 'auto'; draft.style.height = draft.scrollHeight + 2 + 'px'
    if (stick) log.scrollTop = log.scrollHeight
  }
  draft.addEventListener('input', grow)
  $('#composer').addEventListener('submit', grow)
  document.fonts.ready.then(grow)
  // Giữ con trỏ trong ô soạn khi bấm Gửi để bàn phím không sập xuống.
  send.addEventListener('pointerdown', e => e.preventDefault())

  // Kết nối với máy tính. Mất kết nối thì không gửi và không duyệt: gửi trễ có thể nhân đôi lệnh.
  const NET = {
    on: {label: 'Đã kết nối'},
    retry: {label: 'Đang nối lại', title: 'Đang nối lại với máy tính.', text: 'Tin đang soạn vẫn được giữ.', icon: 'rotate-cw'},
    off: {label: 'Mất kết nối', title: 'Không nối được với máy tính.', text: 'Tin đang soạn vẫn được giữ. Kiểm tra mạng và Tailscale.', icon: 'wifi-off'}
  }
  const banner = $('#net-banner')
  let net = 'on', timer = 0
  function setNet(next) {
    net = next
    const n = NET[next], stick = atEnd()
    $('#net').dataset.net = banner.dataset.net = next
    $('#net span').textContent = n.label
    banner.hidden = next === 'on'
    if (n.title) {
      $('#net-title').textContent = n.title; $('#net-text').textContent = n.text
      banner.querySelector('svg, i').replaceWith(h('i', {'data-lucide': n.icon})); icons()
    }
    send.setAttribute('aria-disabled', String(next !== 'on'))
    if (next === 'on') $('#compose-error').textContent = ''
    if (stick) log.scrollTop = log.scrollHeight
  }
  // Nối lại xong thì đọc bù. Dữ liệu mẫu: trong lúc mất kết nối, Sếp đã duyệt T-05 trên máy tính.
  function reconnect() {
    clearTimeout(timer); setNet('retry')
    timer = setTimeout(() => {
      if (!navigator.onLine) return setNet('off')
      setNet('on')
      const time = new Date().toTimeString().slice(0, 5)
      if (Review.settle('approved', 'Đã duyệt trên máy tính lúc ' + time))
        Chat.say({kind: 'reply', author: 'lead', time, runtime: 'Antigravity', model: 'gemini-3-pro', text: 'Dạ Sếp, T-05 đã được duyệt trên máy tính. Em giao cho Coder rồi.'})
    }, 1400)
  }
  const stopped = () => net === 'on' ? '' : 'Chưa gửi được vì đang mất kết nối. Nội dung vẫn được giữ, nối lại xong Sếp bấm gửi lại.'
  Chat.onBlocked(stopped)
  $('#net-retry').onclick = reconnect
  addEventListener('offline', () => { clearTimeout(timer); setNet('off') })
  addEventListener('online', reconnect)

  Review.setup({
    limit: () => '500.000 cho dự án', blocked: stopped,
    approved() {
      const time = new Date().toTimeString().slice(0, 5)
      Review.settle('approved', 'Sếp duyệt lúc ' + time)
      Chat.say({kind: 'reply', author: 'lead', time, runtime: 'Antigravity', model: 'gemini-3-pro', text: 'Dạ Sếp, em giao T-05 cho Coder ngay.'})
    }
  })

  // Chọn dự án: tấm trượt từ đáy.
  const sheet = $('#projects')
  const projects = [['orbit-web', '1 việc chờ Sếp duyệt'], ['kho-hang', 'Chưa có tin'], ['trang-tin', 'Chưa có tin']]
  let current = 'orbit-web'
  function openSheet() {
    $('#project-list').replaceChildren(...projects.map(([name, info]) => h('button', {type: 'button', 'aria-current': name === current ? 'true' : undefined, onclick: () => pick(name)},
      h('i', {'data-lucide': 'folder'}), h('span', {}, name, h('small', {text: info})), name === current ? h('i', {'data-lucide': 'check'}) : null)))
    icons(); sheet.showModal()
  }
  function pick(name) {
    if (name !== current) { current = name; $('#project span').textContent = name; Chat.open(name); grow() }
    sheet.close()
  }
  $('#project').setAttribute('aria-haspopup', 'dialog')
  $('#project').onclick = openSheet
  $('#projects-close').onclick = () => sheet.close()
  sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close() })

  // Trạng thái dựng sẵn để chụp: ?net=off|retry, ?mention=1, ?sheet=1, ?dialog=…
  icons(); fit(); grow()
  if (NET[params.get('net')]) setNet(params.get('net'))
  if (params.get('mention')) Chat.mention('@')
  if (params.get('sheet')) openSheet()
  Review.fromParams(params)
})()
