/* Agent Studio mockup · nguồn chung về vai trò, tag và khu (mô phỏng public/roster.mjs). */
(function (root) {
  const zones = [
    {id: 'analysis', label: 'Phân tích', members: ['explorer', 'ba']},
    {id: 'director', label: 'Phòng Trưởng phòng', members: ['lead']},
    {id: 'product', label: 'Sản phẩm', members: ['architect', 'ui-designer']},
    {id: 'quality', label: 'Kiểm định', members: ['qa', 'security']},
    {id: 'engineering', label: 'Kỹ thuật', members: ['coder', 'reviewer']},
    {id: 'content', label: 'Nội dung', members: ['writer', 'seo']}
  ]
  const roles = [
    {id: 'lead', tag: 'truong-phong', label: 'Trưởng phòng', vi: 'Điều phối và chia việc', zone: 'director', active: true, short: 'TP'},
    {id: 'explorer', tag: 'explorer', label: 'Explorer', vi: 'Khảo sát mã nguồn', zone: 'analysis', active: true, short: 'Ex'},
    {id: 'ba', tag: 'ba', label: 'BA', vi: 'Phân tích nghiệp vụ', zone: 'analysis', active: false, short: 'BA'},
    {id: 'architect', tag: 'architect', label: 'Architect', vi: 'Kiến trúc', zone: 'product', active: false, short: 'Ar'},
    {id: 'ui-designer', tag: 'ui-designer', label: 'UI Designer', vi: 'Thiết kế giao diện', zone: 'product', active: true, short: 'UI'},
    {id: 'coder', tag: 'coder', label: 'Coder', vi: 'Lập trình', zone: 'engineering', active: true, short: 'Co'},
    {id: 'reviewer', tag: 'reviewer', label: 'Reviewer', vi: 'Rà soát code', zone: 'engineering', active: true, short: 'Rv'},
    {id: 'qa', tag: 'qa', label: 'QA', vi: 'Kiểm thử', zone: 'quality', active: true, short: 'QA'},
    {id: 'security', tag: 'security', label: 'Security', vi: 'Bảo mật', zone: 'quality', active: false, short: 'Se'},
    {id: 'writer', tag: 'writer', label: 'Writer', vi: 'Viết tài liệu', zone: 'content', active: false, short: 'Wr'},
    {id: 'seo', tag: 'seo', label: 'SEO', vi: 'Tối ưu tìm kiếm', zone: 'content', active: false, short: 'SEO'}
  ]
  // Người dùng luôn hiển thị là "Sếp"; agent xưng hô với người dùng là "Sếp".
  const boss = 'Sếp'
  const role = id => roles.find(r => r.id === id)
  const zone = id => zones.find(z => z.id === id)
  const byTag = tag => roles.find(r => r.tag === String(tag).toLowerCase())

  // Bỏ khối ```, mã `…` và dòng trích dẫn trước khi tìm @tag. Email không khớp vì @ phải đứng đầu hoặc sau khoảng trắng.
  function parseMentions(text) {
    const clean = String(text)
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/`[^`\n]*`/g, ' ')
      .split('\n').filter(line => !/^\s*>/.test(line)).join('\n')
    const valid = [], invalid = [], inactive = []
    const pattern = /(^|\s)@([a-z0-9-]+)(?=$|[\s,;:!?)\]]|\.(?![a-z0-9]))/gi
    let m
    while ((m = pattern.exec(clean))) {
      const found = byTag(m[2])
      if (!found) { if (!invalid.includes(m[2].toLowerCase())) invalid.push(m[2].toLowerCase()); continue }
      const bucket = found.active ? valid : inactive
      if (!bucket.includes(found.id)) bucket.push(found.id)
    }
    return {valid, invalid, inactive}
  }

  const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
  const number = n => Math.round(n).toLocaleString('vi-VN')

  const sampleTalk = [
    {time: '13:54', from: 'explorer', to: 'lead', text: 'Mình kiểm tra cả bộ lọc trên điện thoại chứ?'},
    {time: '13:58', from: 'explorer', to: 'lead', text: 'Khảo sát xong, em gửi danh sách tệp.'},
    {time: '14:24', from: 'reviewer', to: 'ui-designer', text: 'Ô màu thứ 8 thiếu nhãn cho trình đọc màn hình.'},
    {time: '14:25', from: 'ui-designer', to: 'reviewer', text: 'Đã thêm nhãn. Bạn xem lại giúp nhé.'},
    {time: '14:27', from: 'coder', to: 'reviewer', text: 'Xong phần lọc giá, phần màu em gửi sau.'},
    {time: '14:33', from: 'lead', to: 'coder', text: '@coder thêm sắp xếp theo giá, Sếp đã duyệt T-05.'},
    {time: '14:34', from: 'coder', to: 'lead', text: 'Rõ, em bắt đầu.'}
  ]
  root.Roster = {sampleTalk, boss, zones, roles, role, zone, byTag, parseMentions, fold, number}
})(typeof window !== 'undefined' ? window : globalThis)
