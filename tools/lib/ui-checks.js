// Mã chạy TRONG trang (qua page.evaluate). Mỗi check trả {pass, detail}. Helper nằm ở window.__ui (initScript).
// Ngoại lệ: c9Verdict chạy ở Node.

export function initScript() {
  const ui = (window.__ui = { anims: [] });
  ui.sel = (el) => {
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i++) {
      if (n.id) { parts.unshift('#' + n.id); break; }
      const c = [...n.classList][0];
      parts.unshift(n.localName + (c ? '.' + c : ''));
    }
    return parts.join('>');
  };
  ui.visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false; // sr-only / vạch 1px coi như không nhìn thấy
    const s = getComputedStyle(el);
    if (s.clip === 'rect(0px, 0px, 0px, 0px)' || /^inset\((50|100)%/.test(s.clipPath)) return false;
    return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  ui.all = () => [...document.body.querySelectorAll('*')];
  ui.INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[tabindex]:not([tabindex="-1"])';
  ui.res = (bad, label, extra = '') => ({
    pass: !bad.length,
    detail: bad.length ? `${bad.length} ${label}${extra}: ${bad.slice(0, 5).join('; ')}` : 'không có',
  });
  ui.info = (a) => {
    const t = a.effect?.target;
    const tm = a.effect?.getComputedTiming?.() ?? {};
    let props = [];
    try {
      props = [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k));
    } catch { /* ponytail: animation không có keyframes đọc được thì coi như không có prop */ }
    return {
      sel: t ? ui.sel(t) : '?',
      props,
      duration: typeof tm.duration === 'number' ? tm.duration : 0,
      infinite: tm.iterations === Infinity,
      busyOk: !!t?.closest?.('[aria-busy="true"],[role="progressbar"]'),
    };
  };
  // Thu mọi animation từng xuất hiện (document.getAnimations() quên animation đã xong).
  const seen = new WeakSet();
  setInterval(() => {
    for (const a of document.getAnimations?.() ?? []) {
      if (seen.has(a)) continue;
      seen.add(a);
      ui.anims.push(ui.info(a));
    }
  }, 50);
}


export function c1() {
  const de = document.documentElement, ui = window.__ui;
  if (de.scrollWidth <= de.clientWidth + 1) return { pass: true, detail: 'không có' };
  const bad = ui.all().filter((e) => ui.visible(e) && e.getBoundingClientRect().right > de.clientWidth + 1).map(ui.sel);
  return { pass: false, detail: `tràn ngang ${de.scrollWidth}>${de.clientWidth}px, ${bad.length} phần tử: ${bad.slice(0, 5).join('; ')}` };
}

export function c2() {
  const ui = window.__ui;
  const bad = ui.all().filter((e) => {
    if (e.matches('[data-truncate-ok][title]') || !e.textContent.trim()) return false;
    const s = getComputedStyle(e);
    if (e.clientWidth <= 1 || e.clientHeight <= 1) return false;
    const ell = s.textOverflow === 'ellipsis';
    const clamp = !['none', ''].includes(s.getPropertyValue('-webkit-line-clamp')) || !['none', ''].includes(s.getPropertyValue('line-clamp'));
    const cx = /hidden|clip/.test(s.overflowX) || ell, cy = /hidden|clip/.test(s.overflowY) || clamp;
    return (cx && e.scrollWidth > e.clientWidth + 1) || (cy && e.scrollHeight > e.clientHeight + 1);
  }).map(ui.sel);
  return ui.res(bad, 'phần tử bị cắt chữ');
}

export function c3() {
  const ui = window.__ui;
  const MEDIA = /^(img|svg|input|button|video|canvas|select|textarea)$/;
  const fixedUp = (e) => { for (let n = e; n; n = n.parentElement) if (/fixed|sticky/.test(getComputedStyle(n).position)) return true; return false; };
  // Các cha có thể cắt phần tử: overflow khác visible, dừng trước body (overflow của body/html lan ra viewport).
  // Phần tử absolute chỉ bị cắt bởi cha từ containing block (cha có position) trở lên.
  const clippers = (e) => {
    const out = [];
    const p0 = getComputedStyle(e).position;
    if (p0 === 'fixed') return out;
    let skipping = p0 === 'absolute';
    for (let n = e.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (skipping) { if (s.position === 'static') continue; skipping = false; }
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') out.push(n);
      if (s.position === 'fixed') break;
      if (s.position === 'absolute') skipping = true; // absolute lồng nhau: cha của nó lại chỉ cắt từ containing block trở lên
    }
    return out;
  };
  const clip = (list, r) => {
    let { left, right, top, bottom } = r;
    for (const n of list) {
      const c = n.getBoundingClientRect();
      left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom);
    }
    return { left, right, top, bottom };
  };
  const leaves = ui.all().filter((e) => {
    if (/^(script|style|br|option|template)$/.test(e.localName) || e.closest('[data-overlap-ok]')) return false;
    if (e.localName !== 'svg' && e.closest('svg')) return false;
    if (e.children.length && e.localName !== 'svg') return false;
    return (MEDIA.test(e.localName) || e.textContent.trim()) && ui.visible(e) && !fixedUp(e);
  });
  // Hộp inline có content-area cao hơn line-height: bỏ phần dư để dòng sát nhau không bị tính là chồng.
  const info = leaves.map((e) => {
    const s = getComputedStyle(e), lh = parseFloat(s.lineHeight), list = clippers(e);
    const raw = [...e.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map((r) => {
      const tol = s.display === 'inline' && lh ? Math.max(0, r.height - lh) / 2 : 0;
      return { left: r.left, right: r.right, top: r.top + tol, bottom: r.bottom - tol };
    });
    const clipped = raw.map((r) => clip(list, r)).filter((r) => r.right > r.left && r.bottom > r.top);
    return { raw, clipped, sc: list[0] ?? null };
  });
  // Cùng vùng cuộn gần nhất: so hộp nguyên (cả phần ngoài màn hình của vùng cuộn). Khác vùng: chỉ so phần nhìn thấy.
  const bad = [];
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const same = info[i].sc === info[j].sc, A = same ? info[i].raw : info[i].clipped, B = same ? info[j].raw : info[j].clipped;
    const hit = A.some((a) => B.some((b) => {
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return w > 0 && h > 0 && w * h > 2;
    }));
    if (hit) bad.push(`${ui.sel(leaves[i])} x ${ui.sel(leaves[j])}`);
  }
  return ui.res(bad, 'cặp phần tử chồng nhau');
}

export function c4() {
  const ui = window.__ui, W = document.documentElement.clientWidth;
  const scroller = (e) => { for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowX)) return true; return false; };
  const off = [...document.querySelectorAll(ui.INTERACTIVE)].filter((e) => {
    if (!ui.visible(e) || scroller(e)) return false;
    const r = e.getBoundingClientRect();
    return r.left < -1 || r.right > W + 1;
  }).map((e) => ui.sel(e) + ' (ngoài viewport)');
  const cut = [document.documentElement, ...ui.all()].filter((e) => {
    const s = getComputedStyle(e);
    return /hidden|clip/.test(s.overflowY) && Math.abs(e.clientHeight - innerHeight) <= 1 && e.scrollHeight > e.clientHeight + 1;
  }).map((e) => ui.sel(e) + ' (cao 100vh, nội dung tràn)');
  return ui.res([...off, ...cut], 'phần tử bị cắt/ra ngoài');
}

export function c5(touch) {
  const ui = window.__ui, min = touch ? 44 : 24;
  const bad = [...document.querySelectorAll(ui.INTERACTIVE)].filter((e) => {
    if (!ui.visible(e) || (e.localName === 'a' && e.closest('p'))) return false;
    const r = e.getBoundingClientRect();
    return r.width < min - 0.5 || r.height < min - 0.5;
  }).map((e) => { const r = e.getBoundingClientRect(); return `${ui.sel(e)} ${Math.round(r.width)}x${Math.round(r.height)}`; });
  return ui.res(bad, `vùng chạm < ${min}px`);
}

// Đánh dấu phần tử có chữ Việt mà họ font ĐẦU TIÊN là webfont (có trong document.fonts); CDP sẽ tra font thực dùng.
// ponytail: stack chỉ toàn font hệ thống thì bỏ qua (không có "font dự phòng" để rơi về).
export function c7Probe() {
  const re = /[ăâđêôơưạ-ỹ]/i;
  const unq = (f) => f.trim().replace(/^["']|["']$/g, '').toLowerCase();
  const web = new Set([...document.fonts].map((f) => unq(f.family)));
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const els = new Set();
  for (let n; (n = w.nextNode()) && els.size < 200;) {
    const p = n.parentElement;
    if (re.test(n.nodeValue) && p && !/^(script|style|noscript)$/.test(p.localName) && p.getClientRects().length) els.add(p);
  }
  let count = 0;
  const firsts = new Set();
  for (const e of els) {
    const first = unq(getComputedStyle(e).fontFamily.split(',')[0]);
    if (!web.has(first)) continue;
    e.setAttribute('data-ui-vn', '');
    firsts.add(first);
    count++;
  }
  return { vn: els.size, count, webfonts: [...firsts] };
}

export function c8() {
  const ui = window.__ui;
  const box = document.querySelector('main') ?? document.body;
  const b = box.getBoundingClientRect();
  const ox = b.left + scrollX, oy = b.top + scrollY;
  const [cols, rows] = innerWidth < 600 ? [2, 4] : [4, 3];
  const cw = b.width / cols, ch = b.height / rows;
  if (!(cw > 0 && ch > 0)) return { pass: true, detail: 'vùng nội dung rỗng' };
  const cover = new Array(cols * rows).fill(0);
  const MEDIA = /^(img|svg|input|button|video|canvas|select|textarea)$/;
  for (const e of box.querySelectorAll('*')) {
    if ((e.children.length && e.localName !== 'svg') || !(MEDIA.test(e.localName) || e.textContent.trim()) || !ui.visible(e)) continue;
    const r = e.getBoundingClientRect();
    const [l, t, rr, bb] = [r.left + scrollX - ox, r.top + scrollY - oy, r.right + scrollX - ox, r.bottom + scrollY - oy];
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const w = Math.min(rr, (i + 1) * cw) - Math.max(l, i * cw), h = Math.min(bb, (j + 1) * ch) - Math.max(t, j * ch);
      if (w > 0 && h > 0) cover[j * cols + i] += (w * h) / (cw * ch); // ponytail: cộng dồn, không hợp nhất vùng chồng nhau
    }
  }
  const c = cover.map((x) => Math.min(1, x));
  const mean = c.reduce((a, x) => a + x, 0) / c.length;
  const max = Math.max(...c), min = Math.min(...c);
  const cv = mean ? Math.sqrt(c.reduce((a, x) => a + (x - mean) ** 2, 0) / c.length) / mean : 0;
  const pass = !(cv > 0.9 && max > 0.6 && min < 0.03);
  return { pass, detail: `lưới ${cols}x${rows}: CV=${cv.toFixed(2)}, max=${max.toFixed(2)}, min=${min.toFixed(2)}` };
}

export function c9Running() {
  const ui = window.__ui;
  return document.getAnimations().filter((a) => a.playState === 'running').map(ui.info);
}

const MOTION = /^(transform|translate|scale|rotate)$/;
export function c9Verdict({ anims, running, reduced, newOnScroll, idle }) {
  const why = [];
  const inf = anims.filter((a) => a.infinite && !a.busyOk);
  if (inf.length) why.push(`${inf.length} vòng lặp vô hạn: ${inf.slice(0, 5).map((a) => a.sel).join('; ')}`);
  const long = anims.filter((a) => a.duration > 500 && !a.busyOk);
  if (long.length) why.push(`${long.length} animation > 500ms: ${long.slice(0, 5).map((a) => `${a.sel} ${a.duration}ms`).join('; ')}`);
  if (running.length > 2) why.push(`${running.length} animation cùng chạy khi đứng yên (tối đa 2)`);
  const bad = reduced.filter((a) => a.props.some((p) => MOTION.test(p)));
  if (bad.length) why.push(`không tôn trọng reduced-motion: ${bad.slice(0, 5).map((a) => a.sel).join('; ')}`);
  if (idle) why.push('chuyển động liên tục (JS)');
  if (newOnScroll > 0) why.push(`hiệu ứng khi cuộn (${newOnScroll} animation mới)`);
  return { pass: !why.length, detail: why.length ? why.join(' | ') : `${anims.length} animation, đạt` };
}

export function c10() {
  const ui = window.__ui;
  const bad = [...document.querySelectorAll('button,a[href],[role=button]')].filter((e) => {
    if (e.textContent.trim() || !e.querySelector('svg,img') || !ui.visible(e)) return false;
    return !(e.getAttribute('aria-label')?.trim() || e.getAttribute('aria-labelledby'));
  }).map((e) => ui.sel(e) + ' thiếu aria-label');
  const svgs = [...document.querySelectorAll('svg')].filter(ui.visible).filter((s) => {
    const r = s.getBoundingClientRect();
    return (Math.abs(r.width - r.height) <= 2 && r.width <= 48) || /lucide/i.test(s.getAttribute('class') ?? '');
  });
  const sizes = new Set(svgs.map((s) => Math.round(s.getBoundingClientRect().width)));
  const strokes = new Set(svgs.filter((s) => getComputedStyle(s).stroke !== 'none').map((s) => getComputedStyle(s).strokeWidth));
  if (sizes.size > 3) bad.push(`${sizes.size} cỡ svg (${[...sizes].join(',')}), tối đa 3`);
  if (strokes.size > 1) bad.push(`${strokes.size} độ dày nét (${[...strokes].join(',')}), tối đa 1`);
  return ui.res(bad, 'lỗi icon');
}

export function c11() {
  const ui = window.__ui;
  const bad = [];
  for (const g of document.querySelectorAll('[data-equal]')) {
    const kids = [...g.children].filter(ui.visible).map((e) => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top);
    for (let i = 0; i < kids.length;) {
      let j = i;
      while (j < kids.length && kids[j].r.top - kids[i].r.top <= 1) j++;
      const row = kids.slice(i, j), hs = row.map((k) => k.r.height);
      if (row.length > 1 && Math.max(...hs) - Math.min(...hs) > 2) bad.push(`${ui.sel(g)} (lệch ${(Math.max(...hs) - Math.min(...hs)).toFixed(0)}px)`);
      i = j;
    }
  }
  return ui.res(bad, 'hàng lệch chiều cao');
}
