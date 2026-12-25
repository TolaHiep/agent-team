/* Agent Studio mockup · phần chung của Kết nối và Lịch sử: đầu trang, dựng phần tử. Chỉ dùng textContent. */
const $ = s => document.querySelector(s)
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
  for (const kid of kids.flat(2)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  return el
}
const icon = name => h('i', {'data-lucide': name})
const chip = (state, text) => h('span', {class: 'chip', 'data-state': state}, h('i', {class: 'dot'}), text)
// Ô chữ viết tắt: Sếp, một vai trò, hoặc hệ thống (gate).
function avatar(id) {
  const role = Roster.role(id)
  return h('span', {class: 'avatar', 'data-zone': id === 'boss' ? 'boss' : role ? role.zone : 'system', 'aria-hidden': 'true'}, id === 'boss' ? 'S' : role ? role.short : icon('shield'))
}
$('#home').onclick = () => { location.href = 'index.html' }
$('#connect').onclick = () => { location.href = 'connections.html' }
$('#history').onclick = () => { location.href = 'history.html' }
$('#access').onclick = () => { location.href = 'index.html?access=1' }
$('#project').onclick = () => {
  const dialog = h('dialog', {'aria-label': 'Chọn dự án'}, h('form', {method: 'dialog', class: 'pick'}, h('h2', {text: 'Chọn dự án'}),
    h('button', {'aria-current': 'true'}, icon('folder'), 'orbit-web', icon('check'))))
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog); icons(); dialog.showModal()
}
