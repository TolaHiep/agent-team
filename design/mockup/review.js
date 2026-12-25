/* Agent Studio mockup · màn duyệt, "Cần sửa", "Từ chối". Dùng chung cho máy tính và điện thoại. Chỉ dùng textContent. */
const Review = (() => {
  const $ = s => document.querySelector(s)
  const {h, icons} = Chat
  // limit: chữ giới hạn token; sent: sau khi gửi; blocked: lý do chưa gửi được (mất kết nối); approved: thay cách báo đã duyệt.
  const hooks = {limit: () => 'Không đặt', sent() {}, blocked: () => '', approved: null}

  // Màn duyệt việc do Trưởng phòng tạo: tin gốc nguyên văn của Sếp, mục tiêu Trưởng phòng viết, phần thêm so với tin gốc.
  const approve = $('#approve-dialog')
  approve.querySelectorAll('[data-close]').forEach(b => b.onclick = () => approve.close())
  function renderApproval() {
    const original = 'Thêm sắp xếp theo giá tăng dần nữa'
    const goal = [['Thêm sắp xếp theo giá tăng dần ', false], ['và giảm dần', true], [' cho trang sản phẩm, ', false], ['lưu lựa chọn vào URL', true], ['. ', false], ['Cập nhật products.test.ts', true], ['.', false]]
    $('#approve-body').replaceChildren(
      h('section', {class: 'quote-block', 'aria-labelledby': 'orig-title'},
        h('h3', {id: 'orig-title'}, 'Tin gốc của Sếp', h('time', {text: '14:31'})),
        h('blockquote', {text: original})),
      h('section', {'aria-labelledby': 'goal-title'},
        h('h3', {id: 'goal-title'}, 'Mục tiêu Trưởng phòng viết'),
        h('p', {class: 'goal-text'}, goal.map(([t, added]) => added ? h('mark', {text: t}) : t))),
      h('div', {class: 'diff-warning', role: 'note'},
        h('i', {'data-lucide': 'triangle-alert'}),
        h('div', {},
          h('b', {text: 'Kiểm khác biệt trước khi duyệt'}),
          h('p', {text: 'Trưởng phòng thêm 3 ý không có trong tin gốc (tô vàng). Nội dung trong dự án có thể khiến Trưởng phòng thêm việc Sếp không yêu cầu.'}),
          h('p', {class: 'added', text: 'Phần thêm: “giảm dần”, “lưu lựa chọn vào URL”, “cập nhật products.test.ts”.'}))),
      h('dl', {class: 'plan'},
        h('dt', {text: 'Người nhận đầu tiên'}), h('dd', {text: 'Coder'}),
        h('dt', {text: 'Luồng'}), h('dd', {text: 'Sếp duyệt, Coder, Reviewer, QA, gate'}),
        h('dt', {text: 'Tệp dự kiến'}), h('dd', {class: 'mono', text: 'ProductList.tsx, sort.ts, products.test.ts'}),
        h('dt', {text: 'Giới hạn token'}), h('dd', {text: hooks.limit()})),
      h('p', {class: 'muted small diff-note'}, h('i', {'data-lucide': 'file-diff'}), 'Sau khi Coder xong, Studio đối chiếu diff với danh sách tệp này. Sửa ngoài danh sách thì dừng và chờ Sếp.'))
    icons()
  }
  // Ghi nội dung cần sửa hoặc lý do từ chối ngay trong hộp thoại. Nội dung gắn đúng việc và đúng bản đang duyệt.
  const review = {task: 'T-05', version: 1, closed: false}
  const forms = {
    revise: {label: 'Sếp muốn sửa như thế nào?', optional: '', hint: 'Ví dụ: chỉ sắp xếp tăng dần, bỏ phần giảm dần và phần lưu vào URL', submit: 'Gửi yêu cầu sửa', required: true},
    reject: {label: 'Lý do từ chối', optional: ' (không bắt buộc)', hint: 'Ví dụ: để sau khi xong bộ lọc T-04 rồi làm', submit: 'Từ chối ' + review.task, required: false}
  }
  const note = $('#review-note'), noteError = $('#review-error'), noteForm = $('#review-form')
  let mode = null
  const noteKey = m => 'studio-review:orbit-web:' + review.task + ':' + review.version + ':' + m
  const store = {
    get(m) { try { return localStorage.getItem(noteKey(m)) || '' } catch { return '' } },
    set(m, v) { try { v ? localStorage.setItem(noteKey(m), v) : localStorage.removeItem(noteKey(m)) } catch {} }
  }
  function noteProblem(text) {
    noteError.textContent = text
    note.setAttribute('aria-invalid', String(!!text))
  }
  function setMode(next) {
    const from = mode
    mode = next
    noteForm.hidden = !next; $('#review-actions').hidden = !!next
    approve.classList.toggle('writing', !!next)
    noteProblem('')
    if (next) {
      const f = forms[next]
      $('#review-label').textContent = f.label; $('#review-optional').textContent = f.optional
      note.placeholder = f.hint; note.required = f.required; note.value = store.get(next)
      $('#review-send').textContent = f.submit; $('#review-send').classList.toggle('danger', next === 'reject')
      $('#approve-body').scrollTop = 0
      note.focus({preventScroll: true}); note.setSelectionRange(note.value.length, note.value.length)
    } else if (from) $(from === 'revise' ? '#revise' : '#reject').focus()
  }
  note.addEventListener('input', () => { store.set(mode, note.value); if (noteError.textContent) noteProblem('') })
  function openApproval() {
    renderApproval(); setMode(null)
    say(store.get('revise').trim() ? 'Nội dung sửa đang ghi dở vẫn còn. Bấm “Cần sửa” để ghi tiếp.' : '')
    if (!approve.open) approve.showModal()
  }
  function sendReview() {
    const text = note.value.trim(), kind = mode, f = forms[kind]
    if (hooks.blocked()) { noteProblem(hooks.blocked()); return }
    if (f.required && !text) { noteProblem('Sếp chưa ghi cần sửa gì. Ghi ít nhất một ý rồi gửi.'); note.focus(); return }
    store.set('revise', ''); store.set('reject', '')
    review.closed = true
    const state = kind === 'revise' ? 'revising' : 'rejected', time = new Date().toTimeString().slice(0, 5)
    mode = null; approve.close()
    Chat.closeApproval(review.task, state, 'Bản ' + review.version + (kind === 'revise' ? ' hết hiệu lực duyệt' : ' đã đóng'))
    Chat.say({kind: 'message', author: 'user', time, text: text || 'Từ chối ' + review.task + '.', task: review.task + ', bản ' + review.version, state, note: ''})
    Chat.say({kind: 'reply', author: 'lead', time, runtime: 'Antigravity', model: 'gemini-3-pro',
      text: kind === 'revise' ? 'Dạ Sếp, em sửa lại theo ý Sếp rồi trình bản mới để Sếp duyệt.' : 'Dạ Sếp, em dừng ' + review.task + '. Không có tệp nào bị sửa.'})
    hooks.sent(kind, time, review)
    Chat.end()
  }
  noteForm.addEventListener('submit', e => { e.preventDefault(); sendReview() })
  $('#review-back').onclick = () => setMode(null)

  function say(text, bad) { const s = $('#approve-status'); s.textContent = text; s.classList.toggle('bad', !!bad) }
  Chat.onApprove(openApproval)
  $('#approve').onclick = () => {
    if (hooks.blocked()) return say(hooks.blocked(), true)
    if (hooks.approved) return hooks.approved(review)
    say('Đã duyệt T-05. Trưởng phòng giao cho Coder ở lượt kế tiếp.')
  }
  $('#revise').onclick = () => setMode('revise')
  $('#reject').onclick = () => setMode('reject')

  return {
    setup(o) { Object.assign(hooks, o) }, open: openApproval,
    // Đã xử lý (ở đây hoặc trên máy khác): đóng màn duyệt, tin cũ mất nút duyệt nên không duyệt lại được.
    settle(state, text) {
      if (review.closed) return false
      review.closed = true; mode = null
      if (approve.open) approve.close()
      Chat.closeApproval(review.task, state, text)
      return true
    },
    // ?dialog=revise|reject, ?text=1 (đã ghi), ?send=1 (bấm gửi): dựng sẵn từng bước của ô ghi nội dung sửa.
    fromParams(params) {
      const name = params.get('dialog')
      if (!name) return
      openApproval()
      if (!forms[name]) return
      setMode(name)
      note.value = params.get('text') ? 'Chỉ sắp xếp tăng dần thôi, bỏ phần giảm dần.\nKhông lưu lựa chọn vào URL. Vẫn thêm test cho trường hợp giá bằng nhau.' : ''
      if (params.get('send')) sendReview()
    }
  }
})()
