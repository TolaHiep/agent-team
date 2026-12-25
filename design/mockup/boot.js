/* Agent Studio mockup · nhận diện máy trước khi nạp gì khác. Điện thoại không bao giờ xin kit.js, plan.js, office.js. */
const Device = (() => {
  const params = new URLSearchParams(location.search)
  // Cạnh ngắn của màn hình chứ không phải chiều cao cửa sổ: bàn phím ảo trên máy tính bảng làm cửa sổ thấp đi nhưng vẫn là máy tính bảng.
  const small = matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 500
  const isPhone = () => innerWidth < 600 || small
  const phone = isPhone()
  // Kết nối và Lịch sử chỉ có trên máy tính: điện thoại mở vào thì về chat, không nạp gì của trang đó.
  const page = document.documentElement.dataset.page
  if (page && phone) { document.documentElement.hidden = true; location.replace('index.html'); return {phone, params, start() {}} }
  // Chưa ghép thì không nạp chat: màn hình đó không có tên dự án hay tin nào.
  const pairing = phone && params.has('paired') ? params.get('paired') : ''
  const mode = page ? page : !phone ? 'desktop' : pairing ? 'pair' : 'phone'
  document.documentElement.classList.add(mode)
  if (phone) document.documentElement.classList.add('handheld')
  if (phone) document.querySelector('meta[name=viewport]').content += ',viewport-fit=cover'
  const files = {
    desktop: {css: ['studio', 'office', 'chat', 'access'], js: ['assets/kit', 'assets/icons-extra', 'roster', 'plan', 'office', 'chat', 'review', 'app', 'access']},
    phone: {css: ['studio', 'chat', 'phone'], js: ['assets/icons-phone', 'roster', 'chat', 'review', 'phone']},
    connections: {css: ['studio', 'chat', 'panels'], js: ['assets/kit', 'assets/icons-extra', 'roster', 'panels', 'connections']},
    history: {css: ['studio', 'chat', 'panels'], js: ['assets/kit', 'assets/icons-extra', 'roster', 'panels', 'history']},
    pair: {css: ['studio', 'phone'], js: []}
  }[mode]
  // Ghi thẳng vào trang để CSS chặn lần vẽ đầu, không nháy bố cục.
  document.write(files.css.map(f => '<link rel="stylesheet" href="' + f + '.css">').join(''))
  // Kéo cửa sổ qua ngưỡng thì nạp lại đúng bản; tin đang soạn nằm trong localStorage.
  addEventListener('resize', () => { if (isPhone() !== phone) location.reload() })
  return {
    phone, pairing, params,
    start() {
      document.querySelectorAll('[data-only]').forEach(el => { if (!el.dataset.only.split(' ').includes(mode)) el.remove() })
      for (const f of files.js) { const s = document.createElement('script'); s.src = f + '.js'; s.async = false; document.body.append(s) }
    }
  }
})()
