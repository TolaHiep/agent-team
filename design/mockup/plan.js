/* Agent Studio mockup · mặt bằng văn phòng thông sàn (mô phỏng phần hàm thuần của public/office.mjs).
   Đơn vị: mét sàn, x sang đông, z sang nam, y lên trên. Chạy được cả trong trình duyệt và Node. */
(function (root) {
  const FLOOR = {x0: -15, x1: 15, z0: -15.5, z1: 14.3}
  const CORRIDOR = {x0: -15, x1: 15, z0: -1.2, z1: 1.2}
  // Khu pantry chung phía sau Phòng Trưởng phòng, không thuộc phòng ban nào.
  const PANTRY = [-3.9, -15.5, 3.9, -11]
  // Sàn toà nhà nới ra quanh 6 khu (lối đi vòng ngoài, sảnh, chỗ ngồi chờ, cây, tường kính) để thu nhỏ vẫn kín khung.
  const OUTER = {x0: -48, x1: 48, z0: -48.6, z1: 47.4}
  const DOOR = {x0: 1.35, x1: 2.55, z: -1.6}
  const RADIUS = 0.22

  // Đa giác (hình chữ nhật) của từng khu, điểm camera tới khi chọn khu.
  const zones = {
    analysis: {rect: [-15, -15.5, -3.9, -1.2], floor: 0xb5c2c7, focus: [-8.35, -4.6]},
    director: {rect: [-3.9, -11, 3.9, -1.6], floor: 0x8a5f43, focus: [0, -5.6]},
    product: {rect: [3.9, -15.5, 15, -1.2], floor: 0xc9b9a6, focus: [8.35, -4.6]},
    quality: {rect: [-15, 1.2, -3.9, 14.3], floor: 0xa9b6a2, focus: [-8.35, 4.9]},
    engineering: {rect: [-3.9, 1.2, 3.9, 14.3], floor: 0x8fa2b4, focus: [0, 4.9]},
    content: {rect: [3.9, 1.2, 15, 14.3], floor: 0xd3c4ad, focus: [8.35, 4.9]}
  }

  // Mỗi vai đúng một bàn. Người ngồi ở z-0.52 nhìn về +z (về phía camera).
  const desks = {
    explorer: {x: -9.9, z: -4.2}, ba: {x: -6.8, z: -4.2},
    lead: {x: 0, z: -6.8, w: 2.77},
    architect: {x: 6.8, z: -4.2}, 'ui-designer': {x: 9.9, z: -4.2},
    qa: {x: -9.9, z: 4.4}, security: {x: -6.8, z: 4.4},
    coder: {x: -1.55, z: 4.4}, reviewer: {x: 1.55, z: 4.4},
    writer: {x: 6.8, z: 4.4}, seo: {x: 9.9, z: 4.4}
  }

  // Vật cản [x0,z0,x1,z1]: bàn, ghế, vách Phòng Trưởng phòng, kệ thấp phân khu, đồ rời.
  const obstacles = []
  const add = (kind, r) => obstacles.push({kind, rect: r})
  for (const [id, d] of Object.entries(desks)) {
    const w = d.w || 2.18
    add('desk:' + id, [d.x - w / 2, d.z - 0.07, d.x + w / 2, d.z + 0.85])
    add('chair:' + id, [d.x - 0.2, d.z - 0.85, d.x + 0.55, d.z - 0.2])
  }
  add('wall:director-west', [-3.96, -11, -3.84, -1.6])
  add('wall:director-east', [3.84, -11, 3.96, -1.6])
  add('wall:director-north', [-3.9, -11.08, 3.9, -10.92])
  add('wall:director-south-a', [-3.9, -1.66, DOOR.x0, -1.54])
  add('wall:director-south-b', [DOOR.x1, -1.66, 3.9, -1.54])
  add('door-leaf', [DOOR.x0 - 0.04, -2.75, DOOR.x0 + 0.04, -1.6])
  for (const s of [-1, 1]) {
    add('visitor-chair', [s * 0.75 - 0.36, -5.46, s * 0.75 + 0.36, -4.74])
    add('plant:director', [s * 3.25 - 0.4, -10.6, s * 3.25 + 0.4, -9.8])
  }
  // Kệ thấp phía lối đi của các khu hàng sau, bồn cây thấp phía lối đi của các khu hàng trước.
  const partitions = [
    ['credenza', -12.6, -9.15, -1.67, -1.23], ['credenza', -7.55, -4.3, -1.67, -1.23],
    ['credenza', 4.3, 7.55, -1.67, -1.23], ['credenza', 9.15, 12.6, -1.67, -1.23],
    ['planter', -12.6, -9.15, 1.25, 1.75], ['planter', -7.55, -4.4, 1.25, 1.75],
    ['planter', -3.4, -0.8, 1.25, 1.75], ['planter', 0.8, 3.4, 1.25, 1.75],
    ['planter', 4.4, 7.55, 1.25, 1.75], ['planter', 9.15, 12.6, 1.25, 1.75],
    ['shelf', -4.12, -3.68, 2.4, 13.2], ['shelf', 3.68, 4.12, 2.4, 13.2]
  ]
  const partitionList = partitions.map(([kind, x0, x1, z0, z1]) => ({kind, rect: [x0, z0, x1, z1]}))
  partitionList.forEach(p => add(p.kind, p.rect))
  // Đồ rời ở phần sau của các khu (gần camera ở hàng trước, sát tường ở hàng sau).
  const furniture = [
    ['meeting', -9.6, 9.4], ['sofa', 8.6, 9.8], ['bench', 0, 9.6],
    ['meeting', -8.35, -9.6], ['lounge', 8.35, -9.8], ['shelf-wall', -8.35, -14.8], ['shelf-wall', 8.35, -14.8],
    ['pantry', 0, -14.6], ['shelf-side', -14.5, -7], ['shelf-side', 14.5, -7], ['shelf-side', -14.5, 7.5], ['shelf-side', 14.5, 7.5]
  ]
  const furnitureRects = {meeting: [2.6, 2.2], sofa: [3.2, 2.6], lounge: [3.2, 2.6], bench: [3.4, 1.4], 'shelf-wall': [5.6, 1.0], pantry: [6.8, 1.2], 'shelf-side': [1.0, 4.2]}
  furniture.forEach(([kind, x, z]) => {
    const [w, d] = furnitureRects[kind]
    add(kind, [x - w / 2, z - d / 2, x + w / 2, z + d / 2])
  })

  // Bảng tên từng khu: hai vị trí vuông góc, mỗi bảng hai mặt nghiêng, đứng yên trong cảnh.
  // Mỗi góc xoay chỉ hiện bảng có mặt quay về camera, nên tên luôn đọc được mà bảng không phải xoay theo.
  // Cánh: tâm [x,z], trục 'x' (mặt nhìn bắc/nam) hoặc 'z' (mặt nhìn đông/tây), dài len, đáy bảng ở cao độ y.
  const BOARD = {em: 0.5, height: 0.74, tilt: 0.38, depth: 0.3}
  const L = 2.75
  const signs = {
    analysis: [{x: -4.5 - L / 2, z: -1.45, axis: 'x', len: L, y: 1.0, mount: 0.86}, {x: -4.5, z: -1.75 - L / 2, axis: 'z', len: L, y: 1.0, mount: 0}],
    director: [{x: -0.6, z: -1.6, axis: 'x', len: 3.5, y: 0.95, mount: 0, wall: true}, {x: 3.9, z: -7.4, axis: 'z', len: 3.5, y: 0.95, mount: 0, wall: true}],
    product: [{x: 4.5 + L / 2, z: -1.45, axis: 'x', len: L, y: 1.0, mount: 0.86}, {x: 4.5, z: -1.75 - L / 2, axis: 'z', len: L, y: 1.0, mount: 0}],
    quality: [{x: -4.55 - L / 2, z: 2.0, axis: 'x', len: L, y: 0.7, mount: 0}, {x: -4.55, z: 2.3 + L / 2, axis: 'z', len: L, y: 1.05, mount: 0}],
    engineering: [{x: 3.35 - L / 2, z: 2.0, axis: 'x', len: L, y: 0.7, mount: 0}, {x: 3.35, z: 5.4 + L / 2, axis: 'z', len: L, y: 1.2, mount: 0}],
    content: [{x: 4.55 + L / 2, z: 2.0, axis: 'x', len: L, y: 0.7, mount: 0}, {x: 4.55, z: 2.3 + L / 2, axis: 'z', len: L, y: 1.05, mount: 0}]
  }
  for (const [zone, arms] of Object.entries(signs)) for (const a of arms) {
    const w = a.axis === 'x' ? a.len / 2 : BOARD.depth, d = a.axis === 'x' ? BOARD.depth : a.len / 2
    add('sign:' + zone, [a.x - w, a.z - d, a.x + w, a.z + d])
  }

  // Phần văn phòng chung quanh 6 khu: không nhãn, không agent. Ô 9 m, chừa lối đi vòng sát 6 khu.
  const steps = [-40.3, -31.3, -22.3, -13.4, -4.5, 4.5, 13.4, 22.3, 31.3, 40.3], CZ = -0.6
  const annex = []
  const ringOf = v => Math.abs(v) < 18 ? 0 : Math.abs(v) < 27 ? 1 : Math.abs(v) < 36 ? 2 : 3
  steps.forEach((x, i) => steps.forEach((dz, j) => {
    const ring = Math.max(ringOf(x), ringOf(dz))
    if (!ring) return
    if (j === 7 && (i === 4 || i === 5)) { if (i === 4) annex.push({kind: 'reception', x: 0, z: CZ + dz, turn: 0}); return }
    const odd = (i + j) % 2
    const kind = ring === 2 ? (odd ? 'cafe' : 'waiting') : (odd ? 'garden' : 'salon')
    const turn = Math.abs(x) > Math.abs(dz) ? (x < 0 ? 1 : 3) : (dz < 0 ? 0 : 2)
    annex.push({kind, x, z: CZ + dz, turn})
  }))
  const lines = [-35.8, -26.8, -17.8, -8.95, 0, 8.95, 17.8, 26.8, 35.8]
  lines.forEach(x => lines.forEach(dz => { if (Math.max(Math.abs(x), Math.abs(dz)) > 25) annex.push({kind: 'column', x, z: CZ + dz, turn: 0}) }))
  const annexSize = {reception: 12, cafe: 6.4, waiting: 6.4, garden: 6.4, salon: 6.4, column: 0.8}
  annex.forEach(a => { const r = annexSize[a.kind] / 2, d = a.kind === 'reception' ? 2.6 : r; add('annex:' + a.kind, [a.x - r, a.z - d, a.x + r, a.z + d]) })

  // Đồ thị điểm mốc: bàn → lối trong khu → hành lang chung → cửa Phòng Trưởng phòng.
  const nodes = {
    'lead:seat': [0.18, -7.32], 'lead:back': [0.18, -8.3], 'lead:aisle': [1.95, -8.3],
    'director:inside': [1.95, -2.4], 'director:door': [1.95, -1.6], 'hall:director': [1.95, -0.3],
    'hall:center': [0, -0.3], 'hall:west': [-8.35, -0.3], 'hall:east': [8.35, -0.3]
  }
  const edges = [
    ['lead:seat', 'lead:back'], ['lead:back', 'lead:aisle'], ['lead:aisle', 'director:inside'],
    ['director:inside', 'director:door'], ['director:door', 'hall:director'],
    ['hall:director', 'hall:center'], ['hall:center', 'hall:west'], ['hall:director', 'hall:east']
  ]
  function spot(id) { const d = desks[id]; return [d.x + 0.85, d.z - 0.45] }
  // Khe mở của kệ và bồn cây nằm ở x = ±8.35 (giữa hai bàn). Khu hàng sau: đi qua khe giữa hai bàn ra phía sau ghế.
  for (const [zone, a, b] of [['analysis', 'explorer', 'ba'], ['product', 'architect', 'ui-designer']]) {
    const cx = Math.sign(zones[zone].rect[0] + zones[zone].rect[2]) * 8.35, hall = cx < 0 ? 'hall:west' : 'hall:east'
    nodes[zone + ':gate'] = [cx, -2.6]
    nodes[zone + ':gap'] = [cx, -5.5]
    nodes[b + ':aisle'] = [spot(b)[0], -5.5]
    nodes[a] = spot(a); nodes[b] = spot(b)
    edges.push([hall, zone + ':gate'], [zone + ':gate', zone + ':gap'], [zone + ':gap', a], [zone + ':gap', b + ':aisle'], [b + ':aisle', b])
  }
  // Khu hàng trước: vào qua khe bồn cây, đứng cạnh ghế ở phía lối đi.
  for (const [zone, a, b, hall] of [['quality', 'qa', 'security', 'hall:west'], ['engineering', 'coder', 'reviewer', 'hall:center'], ['content', 'writer', 'seo', 'hall:east']]) {
    const cx = zone === 'engineering' ? 0 : Math.sign(zones[zone].rect[0] + zones[zone].rect[2]) * 8.35
    nodes[zone + ':gate'] = [cx, 2.7]
    nodes[b + ':aisle'] = [spot(b)[0], 2.9]
    nodes[a] = spot(a); nodes[b] = spot(b)
    edges.push([hall, zone + ':gate'], [zone + ':gate', a], [zone + ':gate', b + ':aisle'], [b + ':aisle', b])
  }

  function segmentHitsRect([ax, az], [bx, bz], [x0, z0, x1, z1]) {
    // Liang–Barsky trên hình chữ nhật đã nở theo bán kính người đi.
    let t0 = 0, t1 = 1
    const dx = bx - ax, dz = bz - az
    const clip = (p, q) => {
      if (p === 0) return q >= 0
      const r = q / p
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r } else { if (r < t0) return false; if (r < t1) t1 = r }
      return true
    }
    return clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dz, az - z0) && clip(dz, z1 - az) && t0 < t1
  }
  const grow = ([x0, z0, x1, z1], r) => [x0 - r, z0 - r, x1 + r, z1 + r]
  // Ghế của chính người ngồi được phép chạm ở điểm xuất phát (Trưởng phòng đứng dậy từ ghế).
  function check() {
    const problems = []
    for (const [a, b] of edges) for (const o of obstacles) {
      if ((a === 'lead:seat' || b === 'lead:seat') && o.kind === 'chair:lead') continue
      if (segmentHitsRect(nodes[a], nodes[b], grow(o.rect, RADIUS))) problems.push(a + ' → ' + b + ' cắt ' + o.kind)
    }
    return problems
  }
  function route(from, to) {
    const dist = {[from]: 0}, prev = {}, open = new Set(Object.keys(nodes))
    while (open.size) {
      let u = null
      for (const n of open) if (dist[n] !== undefined && (u === null || dist[n] < dist[u])) u = n
      if (u === null || u === to) break
      open.delete(u)
      for (const [a, b] of edges) {
        const v = a === u ? b : b === u ? a : null
        if (!v || !open.has(v)) continue
        const d = dist[u] + Math.hypot(nodes[v][0] - nodes[u][0], nodes[v][1] - nodes[u][1])
        if (dist[v] === undefined || d < dist[v]) { dist[v] = d; prev[v] = u }
      }
    }
    const out = [to]
    while (out[0] !== from) { if (!prev[out[0]]) return []; out.unshift(prev[out[0]]) }
    return out.map(n => nodes[n])
  }

  // zoom = 1 là góc nhìn mặc định: khung vừa khít mặt bằng 6 khu. Nhỏ nhất: thấy trọn 6 khu. Lớn nhất: 3 lần mặc định.
  // Ở mọi mức, tâm được kẹp để cả 4 góc khung nằm trong sàn toà nhà (OUTER).
  const MAX_ZOOM = 3, WALL = 2.8
  function fitView({width, height, azimuth, pitch, zoom = 1, target = [0, CZ]}) {
    const sp = Math.sin(pitch), ca = Math.abs(Math.cos(azimuth)), sa = Math.abs(Math.sin(azimuth))
    const cover = f => Math.max((width * ca + height * sa / sp) / (f.x1 - f.x0), (width * sa + height * ca / sp) / (f.z1 - f.z0))
    const W = FLOOR.x1 - FLOOR.x0, D = FLOOR.z1 - FLOOR.z0
    const contain = Math.min((width - 12) / (W * ca + D * sa), (height - 12) / ((W * sa + D * ca) * sp + WALL * Math.cos(pitch)))
    const base = cover(FLOOR), least = Math.min(base, Math.max(cover(OUTER) * 1.001, contain))
    const minZoom = least / base, z = Math.max(minZoom, Math.min(MAX_ZOOM, zoom)), scale = base * z
    const X = width / 2 / scale, Y = height / 2 / scale / sp
    const ex = X * ca + Y * sa, ez = X * sa + Y * ca
    const clamp = (v, lo, hi) => lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v))
    // Tâm khung luôn ở trong 6 khu; thu nhỏ dần thì tâm về giữa để ở mức nhỏ nhất thấy đủ cả 6 khu.
    const free = base > least ? Math.min(1, (scale - least) / (base - least)) : 1
    const mx = (FLOOR.x0 + FLOOR.x1) / 2, mz = (FLOOR.z0 + FLOOR.z1) / 2
    const tx = clamp(clamp(target[0], mx - W / 2 * free, mx + W / 2 * free), OUTER.x0 + ex, OUTER.x1 - ex)
    const tz = clamp(clamp(target[1], mz - D / 2 * free, mz + D / 2 * free), OUTER.z0 + ez, OUTER.z1 - ez)
    return {scale, base, zoom: z, minZoom, maxZoom: MAX_ZOOM, target: [tx, tz], halfX: X, halfY: height / 2 / scale, reach: [ex, ez], contain}
  }

  root.OfficePlan = {FLOOR, OUTER, BOARD, signs, annex, CORRIDOR, PANTRY, DOOR, RADIUS, zones, desks, obstacles, partitions: partitionList, furniture, nodes, edges, check, route, fitView, spot}
  if (typeof module !== 'undefined') module.exports = root.OfficePlan
})(typeof window !== 'undefined' ? window : globalThis)
