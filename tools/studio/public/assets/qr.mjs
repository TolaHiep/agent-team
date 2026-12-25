// QR codes for one short address (ISO/IEC 18004): bytes, error correction M, sizes 1 to 10, always mask 0. The code
// carries random letters, so choosing between masks would gain nothing. Drawn on this computer, nothing leaves it.
const checks = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26], blocks = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5], total = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const aligned = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const format = 0x5412, versions = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3 }; // With their own check bits.

const power = [], log = [];
for (let i = 0, x = 1; i < 255; i++) { power[i] = x; log[x] = i; x = (x << 1) ^ ((x >> 7) * 0x11d); }
const times = (a, b) => (a && b ? power[(log[a] + log[b]) % 255] : 0);
function checkBytes(data, count) {
  let generator = [1];
  for (let i = 0; i < count; i++) generator = [...generator, 0].map((c, j) => c ^ times(generator[j - 1] ?? 0, power[i]));
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) { const factor = rest[i]; generator.forEach((c, j) => { rest[i + j] ^= times(c, factor); }); }
  return rest.slice(data.length);
}

// Rows of booleans, true is dark.
export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(text)], head = (v) => (v < 10 ? 2 : 3); // Mode and length, rounded up to bytes.
  const capacity = (v) => total[v - 1] - checks[v - 1] * blocks[v - 1];
  let version = 1;
  while (version <= 10 && bytes.length + head(version) > capacity(version)) version++;
  if (version > 10) throw new RangeError("Địa chỉ quá dài cho mã QR.");
  const room = capacity(version), count = blocks[version - 1], spare = checks[version - 1], size = 17 + 4 * version;

  const bits = ["0100", bytes.length.toString(2).padStart(version < 10 ? 8 : 16, "0"), ...bytes.map((b) => b.toString(2).padStart(8, "0")), "0000"].join("");
  const data = bits.match(/.{8}/g).map((byte) => parseInt(byte, 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = [];
  for (let i = 0, from = 0; i < count; i++) { const to = from + Math.floor(room / count) + (i >= count - (room % count) ? 1 : 0); parts.push(data.slice(from, to)); from = to; }
  const woven = (lists) => Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => (i < l.length ? [l[i]] : []))).flat();
  const stream = [...woven(parts), ...woven(parts.map((part) => checkBytes(part, spare)))];

  const grid = Array.from({ length: size }, () => Array(size).fill(null));
  const put = (x, y, dark) => { if (grid[y]?.[x] !== undefined) grid[y][x] = dark; };
  const square = (cx, cy, reach, dark) => { for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) put(cx + x, cy + y, dark(Math.max(Math.abs(x), Math.abs(y)))); };
  for (let i = 0; i < size; i++) { put(i, 6, i % 2 === 0); put(6, i, i % 2 === 0); }
  const spots = aligned[version - 1], end = size - 7;
  for (const x of spots) for (const y of spots) if (!(x === 6 && y === 6) && !(x === 6 && y === end) && !(x === end && y === 6)) square(x, y, 2, (d) => d !== 1);
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, (d) => d !== 2 && d !== 4);
  for (let i = 0; i < 15; i++) {
    const dark = ((format >> i) & 1) === 1;
    if (i < 8) { put(8, i < 6 ? i : i + 1, dark); put(size - 1 - i, 8, dark); } else { put(i === 8 ? 7 : 14 - i, 8, dark); put(8, size - 15 + i, dark); }
  }
  put(8, size - 8, true);
  for (let i = 0; versions[version] && i < 18; i++) {
    const dark = ((versions[version] >> i) & 1) === 1, a = size - 11 + (i % 3), b = Math.floor(i / 3);
    put(a, b, dark); put(b, a, dark);
  }

  // Two columns at a time from the right, up and down in turn, around everything placed above.
  let bit = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) for (const x of [right, right - 1]) {
      const y = up ? size - 1 - i : i;
      if (grid[y][x] !== null) continue;
      grid[y][x] = (((stream[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1 ? 1 : 0) !== (x + y + 1) % 2;
      bit++;
    }
  }
  return grid;
}
