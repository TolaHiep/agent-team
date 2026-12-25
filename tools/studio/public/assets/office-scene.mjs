import { BOARD, CENTER, DOOR, FLOOR, OUTER, annex, desks, fitView, furniture, partitions, route, seatOf, signs, zones } from "../office.mjs";

// Semi-realistic open office. Positions come from office.mjs; y is up.
// A generator, because the whole build takes seconds: the caller runs it piece by piece, each short enough to keep the
// page responsive, and may stop in between and go on later. A yielded promise must settle first. Returns the scene.
export function* buildOffice(canvas) {
  const K = Kit,
    scene = new K.Scene(),
    camera = new K.OrthographicCamera(-10, 10, 8, -8, 0.1, 140);
  // Fewer pixels on very wide screens keeps the scene quick on machines without a GPU.
  const ratio = () => Math.max(1, Math.min(devicePixelRatio * 1.12, 1.8, Math.sqrt(2.6e6 / Math.max(1, canvas.clientWidth * canvas.clientHeight))));
  const sun = new K.DirectionalLight(0xfff0d7, 2.1);
  sun.position.set(-12, 16, 4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -19, right: 19, bottom: -19, top: 19, near: 0.5, far: 60 });
  sun.shadow.mapSize.set(3072, 3072);
  sun.shadow.normalBias = 0.015;
  sun.shadow.bias = -0.0002;
  scene.add(sun, new K.HemisphereLight(0xeaf3ff, 0xedcab1, 1.5));
  const rim = new K.DirectionalLight(0xfff4dd, 0.62);
  rim.position.set(-3, 4, -7);
  const bounce = new K.DirectionalLight(0xe1eeff, 0.5);
  bounce.position.set(4, 3, 8);
  scene.add(rim, bounce);
  const pi = Math.PI, white = 0xf9fbff, ink = 0x272e36, grey = 0x535d6c, blue = 0x2764ea, oak = 0x996542, honey = 0xc29c78;
  const greens = [0x183f2d, 0x5c8b41, 0x416c2e, 0x235034, 0x88a54e];
  const steel = 0x303c42, steel2 = 0x666f73, ivory = 0xede6dc, stone = 0xc4c3be;

  // One atlas for the batched surfaces. Rows hold oak, linen and honed stone.
  // Kept off the GPU, which has to be free when the WebGL context is asked for right after this.
  function* materials() {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1024;
    const ctx = cv.getContext("2d", { willReadFrequently: true }), data = ctx.createImageData(1024, 1024);
    let seed = 7357;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const { sin, cos } = Math;
    for (let y = 0; y < 1024; y++) {
      if (y % 64 === 63) yield;
      for (let x = 0; x < 1024; x++) {
        const vein = y + 4 * sin(0.012 * x + y * 0.036) + 1.4 * sin(0.031 * x) * sin(y * 0.098) + 0.8 * cos(x * 0.003 - y * 0.2);
        let l = 255;
        if (y < 430) l = 213 + 19 * sin(vein * 0.33) + 10 * sin(vein * 0.73) + 15 * sin(vein * 1.36) + 10 * sin(vein * 3.44) + rand() * 19;
        else if (y < 830) l = 205 + rand() * 38 + 8 * sin(y * 2.32) + 10 * sin(x * 1.34) + 7 * sin(y * 0.122) + 5 * cos(x * 0.067);
        else if (y < 990) l = 227 + rand() * 20 + 7 * sin(vein * 0.08) + 8 * cos(vein * 0.051 + x * 0.022);
        const i = (x + y * 1024) * 4;
        data.data[i] = data.data[i + 1] = l;
        data.data[i + 2] = y < 430 ? l - 9 : l;
        data.data[i + 3] = 255;
      }
    }
    ctx.putImageData(data, 0, 0);
    const map = new K.CanvasTexture(cv);
    map.colorSpace = K.SRGBColorSpace;
    map.anisotropy = 4;
    return map;
  }
  const oakTints = [oak, honey, 0x916d55, 0xd8b594, 0xac7956, 0x986949, 0xedcfac, 0xdeb38e, 0xd2a37e, 0xe4c3a6, 0x8a5f43, 0x7a523a];
  const solid = new K.MeshStandardMaterial({ vertexColors: true, side: K.DoubleSide, roughness: 0.76, map: yield* materials() });
  // Asking for a context waits for the GPU process of the browser. Right after the page has opened that one is still
  // starting, so first let five frames in a row come on time. Not later either: the canvases painted below keep it busy.
  for (let quick = 0, frames = 0; quick < 5 && frames < 60; frames++) {
    const askedAt = performance.now();
    yield new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
    quick = performance.now() - askedAt < 25 ? quick + 1 : 0;
  }
  // Alpha stays on: a pixel the floor does not cover is transparent, so coverage can be measured.
  const renderer = new K.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = K.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  yield;
  // Many WebGL calls block the page until the GPU has done everything asked of it before. This waits for that first.
  const gl = renderer.getContext(), soon = () => new Promise((done) => setTimeout(done, 10));
  function* gpuDone() {
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    do yield soon(); while (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED);
    gl.deleteSync(fence);
  }
  const highWalls = [], lowWalls = [];
  let seed = 2414;
  function rnd() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  function node(p, x, y, z, angle = 0, o = new K.Group()) {
    p.add(o);
    o.position.set(x, y, z);
    o.rotation.y = angle;
    return o;
  }
  function shape(p, g, c, x, y, z) {
    const mesh = node(p, x, y, z, 0, new K.Mesh(g, solid));
    mesh.userData.tint = c;
    return mesh;
  }
  function box(p, c, x, y, z, w, h, d, r = 0) {
    return shape(p, r ? new K.RoundedBoxGeometry(w, h, d, 1, r) : new K.BoxGeometry(w, h, d), c, x, y, z);
  }
  function pole(p, c, x, y, z, r, h, b = r, n = 20) {
    return shape(p, new K.CylinderGeometry(r, b, h, n), c, x, y, z);
  }
  function bulb(p, c, x, y, z, w, h = w, d = w) {
    const b = shape(p, new K.SphereGeometry(1, 12, 9), c, x, y, z);
    b.scale.set(w, h, d);
    return b;
  }
  function sticker(p, x, y, z, w, h, paint) {
    const cv = document.createElement("canvas");
    cv.width = 512;
    cv.height = Math.round((512 * h) / w);
    paint(cv.getContext("2d"), cv.width, cv.height);
    const map = new K.CanvasTexture(cv);
    map.colorSpace = K.SRGBColorSpace;
    return node(p, x, y, z, 0, new K.Mesh(new K.PlaneGeometry(w, h), new K.MeshBasicMaterial({ map, transparent: true })));
  }
  const shadows = new Map();
  function shade(p, x, y, z, w, h, amount = 0.28) {
    if (!shadows.has(amount)) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 96;
      const ctx = cv.getContext("2d"), g = ctx.createRadialGradient(48, 48, 1, 48, 48, 48);
      for (const t of [0, 0.28, 0.58, 0.8, 1]) g.addColorStop(t, "rgba(24,21,23," + amount * (1 - t * t) ** 3 + ")");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 96, 96);
      shadows.set(amount, new K.MeshBasicMaterial({ map: new K.CanvasTexture(cv), transparent: true, depthWrite: false }));
    }
    const patch = node(p, x, y, z, 0, new K.Mesh(new K.PlaneGeometry(w, h), shadows.get(amount)));
    patch.rotation.x = -pi / 2;
    return patch;
  }
  // Merges the coloured shapes below p into one mesh.
  function pack(p) {
    const parts = [], meshes = [];
    p.updateWorldMatrix(true, true);
    const inverse = p.matrixWorld.clone().invert();
    p.traverse((m) => {
      if (m.material !== solid) return;
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
      g.applyMatrix4(inverse.clone().multiply(m.matrixWorld));
      const { uv } = g.attributes, { tint, finish } = m.userData;
      const kind = finish || (oakTints.includes(tint) ? "oak" : "");
      const offset = rnd() * 0.1;
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i), v = uv.getY(i);
        if (kind === "oak") uv.setXY(i, 0.03 + 0.94 * u, 0.61 + offset + v * 0.27);
        else if (kind === "linen") uv.setXY(i, 0.03 + 0.94 * u, 0.21 + v * 0.35);
        else if (kind === "stone") uv.setXY(i, 0.02 + 0.96 * u, 0.05 + v * 0.13);
        else uv.setXY(i, 0.5, 0.015);
      }
      const count = g.attributes.position.count, colors = new Float32Array(count * 3), color = new K.Color(tint);
      for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
      g.setAttribute("color", new K.BufferAttribute(colors, 3));
      parts.push(g);
      meshes.push(m);
    });
    meshes.forEach((m) => m.removeFromParent());
    const merged = new K.Mesh(K.mergeGeometries(parts, false), solid);
    p.add(merged);
    merged.receiveShadow = merged.castShadow = true;
    return merged;
  }
  // Meshes that answer a press, with the role or zone they stand for and the group that may hide them.
  const pickable = [];
  function reachable(mesh, data) {
    Object.assign(mesh.userData, data);
    pickable.push(mesh);
    return mesh;
  }

  function leaf(t, x, y, z, size, width, tilt, turn, color) {
    const geo = new K.PlaneGeometry(1, 1, 4, 8), pos = geo.attributes.position;
    for (let j = 0; j <= 8; j++)
      for (let k = 0; k <= 4; k++) {
        const a = j / 8, edge = k / 2 - 1, span = Math.pow(Math.sin(a * pi), 0.76) * width;
        pos.setXYZ(j * 5 + k, size * (a * tilt + 0.48 * a * a), size * (a - 0.83 * a * a) + span * (0.4 * Math.abs(edge) + 0.15 * edge), span * edge);
      }
    geo.computeVertexNormals();
    shape(t, geo, color, x, y, z).rotation.y = turn;
  }
  function limb(p, color, a, b, r1, r2 = r1, n = 9) {
    const start = new K.Vector3(...a), end = new K.Vector3(...b), m = start.clone().lerp(end, 0.5), v = end.sub(start);
    const part = pole(p, color, m.x, m.y, m.z, r2, v.length(), r1, n);
    part.quaternion.setFromUnitVectors(new K.Vector3(0, 1, 0), v.normalize());
    return part;
  }
  function plant(p, x, y, z, s = 1, c = white) {
    const t = node(p, x, y, z);
    t.scale.setScalar(s);
    shade(t, 0, 0.075, 0, 1.84, 1.67, 0.54);
    pole(t, c, 0, 0.34, 0, 0.435, 0.68, 0.316, 32);
    pole(t, c, 0, 0.668, 0, 0.443, 0.052, 0.444, 32);
    pole(t, 0x42332b, 0, 0.693, 0, 0.422, 0.013);
    for (let i = 0; i < 6; i++) {
      const stem = node(t, 0, 0.68, 0, i * 2.4), h = 0.36 + i * 0.219 + rnd() * 0.21, bx = 0.16 + 0.18 * rnd();
      limb(stem, greens[0], [0, 0, 0], [bx, h, 0], 0.022, 0.008, 6);
      for (let k = 0; k < 5; k++) {
        const q = 0.45 + 0.13 * k;
        leaf(stem, bx * q, h * q, 0, 0.44 + rnd() * 0.47, 0.104 + rnd() * 0.09, 0.1 + rnd() * 0.51, (k % 2 ? 1 : -1) * (0.33 + rnd() * 1.17), greens[(i + k) % 5]);
      }
    }
    return t;
  }
  // Low bush for the planters.
  function shrub(p, x, y, z, s = 1) {
    const t = node(p, x, y, z);
    t.scale.setScalar(s);
    for (let i = 0; i < 9; i++) {
      const stem = node(t, 0, 0, 0, i * 0.7 + rnd());
      for (let k = 0; k < 3; k++) leaf(stem, 0.02 * k, 0, 0, 0.34 + rnd() * 0.3, 0.1 + rnd() * 0.06, 0.2 + rnd() * 0.6, (k - 1) * 0.9, greens[(i + k) % 5]);
    }
  }
  function books(p, x, y, z, n, depth = 0.42) {
    let offset = 0;
    for (let i = 0; i < n; i++) {
      const h = 0.3 + rnd() * 0.22, w = 0.11 + rnd() * 0.09;
      box(p, [0x805633, grey, white, 0x385653, 0xa2a7a4, ink][i % 6], x + offset, y + h / 2, z, w, h, depth, 0.012);
      offset += w + 0.015;
    }
  }

  // Elliptical sections follow the jaw, cheekbones, shoulders and waist.
  function contour(p, c, rows, n = 18) {
    const geo = new K.PlaneGeometry(1, 1, n, rows.length - 1), pos = geo.attributes.position;
    rows.forEach(([y, w, d, z = 0, dx = 0], j) => {
      for (let k = 0; k <= n; k++) {
        const a = (2 * pi * k) / n;
        pos.setXYZ(j * (n + 1) + k, dx + w * Math.sin(a), y, z - d * Math.cos(a));
      }
    });
    geo.computeVertexNormals();
    return shape(p, geo, c, 0, 0, 0);
  }
  function face(p, id, skin, hair) {
    const long = [1, 4, 7, 9].includes(id);
    const h = node(p, 0, 0.705, 0.061, -0.09);
    h.rotation.x = 0.078;
    contour(h, skin, [[-0.133, 0.018, 0.032, 0.052], [-0.121, 0.046, 0.056, 0.048], [-0.088, 0.074, 0.085, 0.029], [-0.033, 0.093, 0.107, 0.01], [0.005, 0.094, 0.103, 0.005], [0.059, 0.095, 0.113, 0], [0.105, 0.083, 0.092, 0], [0.133, 0.028, 0.048]]);
    bulb(h, long ? 0xa45948 : 0x964e3a, 0, -0.082, 0.114, 0.024, 0.004, 0.005);
    bulb(h, skin, 0, -0.035, 0.115, 0.013, 0.034, 0.014).rotation.x = -0.22;
    bulb(h, skin, 0, -0.052, 0.125, 0.016, 0.011, 0.013);
    for (const side of [-1, 1]) {
      bulb(h, skin, 0.094 * side, -0.028, -0.008, 0.013, 0.027, 0.016);
      bulb(h, hair, 0.042 * side, -0.004, 0.102, 0.021, 0.004, 0.005).rotation.z = -side * 0.14;
      bulb(h, 0xe8d5c8, 0.04 * side, -0.02, 0.106, 0.015, 0.005, 0.005);
      bulb(h, 0x271d19, 0.04 * side, -0.02, 0.11, 0.006, 0.006, 0.004);
    }
    // Tapered nape and swept side part.
    contour(h, hair, [[-0.088, 0.047, 0.025, -0.064], [-0.048, 0.083, 0.055, -0.061], [0.015, 0.102, 0.092, -0.032], [0.053, 0.108, 0.118, -0.012], [0.092, 0.109, 0.122, -0.005], [0.126, 0.087, 0.1, -0.004], [0.151, 0.057, 0.069, 0.003], [0.163, 0.001, 0.001, 0.004]]);
    for (let j = 0; j < 7; j++) {
      const lock = bulb(h, hair + 0x030303 * (j % 3), 0.009 - j * 0.006, 0.101 + j * 0.005, 0.079 - j * 0.017, 0.104, 0.041, 0.061);
      lock.rotation.z = 0.28;
      lock.rotation.y = -0.22;
    }
    for (const side of [-1, 1]) bulb(h, hair, side * 0.09, 0.032, 0.03, 0.012, 0.063, 0.034);
    if (long) {
      contour(h, hair, [[-0.237, 0.05, 0.026, -0.105], [-0.213, 0.108, 0.061, -0.098], [-0.158, 0.121, 0.064, -0.081], [-0.082, 0.106, 0.074, -0.064], [0.022, 0.111, 0.082, -0.055], [0.109, 0.094, 0.104, -0.025]]);
      bulb(h, hair, -0.082, 0.012, 0.053, 0.027, 0.094, 0.042).rotation.z = -0.19;
      if (id === 4 || id === 9) bulb(h, hair, 0, 0.094, -0.114, 0.075, 0.083, 0.078);
    }
    // Glasses.
    if ([0, 2, 5, 7, 10].includes(id)) {
      for (const side of [-1, 1]) {
        box(h, ink, 0.089 * side, -0.012, 0.051, 0.006, 0.008, 0.131).rotation.y = -side * 0.141;
        for (const y of [-0.039, 0.002]) box(h, ink, 0.042 * side, y, 0.116, 0.067, 0.006, 0.006);
        for (const x of [0.011, 0.074]) box(h, ink, x * side, -0.019, 0.116, 0.005, 0.038, 0.005);
      }
      box(h, ink, 0, -0.012, 0.118, 0.019, 0.005, 0.005);
    }
    // Headphones.
    if (id === 5 || id === 8) {
      for (const side of [-1, 1]) {
        bulb(h, ink, 0.111 * side, -0.006, 0, 0.028, 0.05, 0.041);
        bulb(h, 0x697689, 0.133 * side, -0.006, 0, 0.008, 0.033, 0.026);
      }
      const at = (a) => [0.121 * Math.cos(a), 0.036 + 0.135 * Math.sin(a), 0];
      for (let j = 0; j < 14; j++) limb(h, ink, at((j * pi) / 14), at(((j + 1) * pi) / 14), 0.012, 0.012, 6);
    }
    return h;
  }
  function jacket(p, id, shirt, skin) {
    const suit = [2, 3, 6, 8, 10].includes(id), contrast = suit ? 0xf4f0eb : shirt;
    contour(p, shirt, [[-0.037, 0.149, 0.1], [0.014, 0.183, 0.122], [0.075, 0.172, 0.111], [0.124, 0.158, 0.107], [0.161, 0.166, 0.109], [0.193, 0.156, 0.108], [0.363, 0.197, 0.124, 0.009], [0.441, 0.217, 0.121, 0.018], [0.49, 0.219, 0.109, 0.024], [0.521, 0.157, 0.084, 0.031], [0.555, 0.067, 0.062, 0.027], [0.559, 0.001, 0.001, 0.03]]);
    pole(p, skin, 0, 0.561, 0.038, 0.054, 0.14, 0.063);
    pole(p, contrast, 0, 0.541, 0.035, 0.07, 0.041, 0.085);
    if (suit) {
      contour(p, contrast, [[0.283, 0.003, 0.003, 0.132], [0.482, 0.089, 0.014, 0.126], [0.544, 0.057, 0.018, 0.089]]);
      for (const side of [-1, 1]) box(p, shirt + 0x080807, side * 0.071, 0.408, 0.128, 0.055, 0.224, 0.014, 0.006).rotation.z = -side * 0.41;
      if (id === 2) {
        limb(p, 0x774133, [0, 0.307, 0.14], [0, 0.486, 0.153], 0.018, 0.012);
        bulb(p, 0x774133, 0, 0.494, 0.153, 0.021, 0.021, 0.009);
      }
      for (const y of [0.194, 0.249]) bulb(p, 0x202731, 0, y, 0.118, 0.009, 0.009, 0.005);
    } else if (id === 5) {
      bulb(p, 0x1d395d, 0, 0.462, -0.058, 0.17, 0.108, 0.117);
      for (const side of [-1, 1]) limb(p, 0xd7dce3, [side * 0.072, 0.485, 0.14], [side * 0.056, 0.339, 0.14], 0.004);
    }
  }
  // The index of a role picks its clothes, hair and desk items.
  const looks = ["explorer", "ba", "lead", "architect", "ui-designer", "coder", "reviewer", "qa", "security", "writer", "seo"];
  const appearance = (id) => ({
    skin: [0xd3a582, 0xc68f63, 0xe4b38f, 0xb98865, 0xf0bb96, 0xc38964][id % 6],
    hair: [0x332a22, 0x463425, 0x292628, 0x655649, 0x513226, 0x232121][id % 6],
    shirt: [0x637684, 0xeadace, 0x243340, 0xb0bad0, 0x926950, 0x23466f, 0xd4d5d3, 0x4a5951, 0x343c4b, 0xd8b396, 0x46606f][id],
  });
  function chair(t, c = ink) {
    pole(t, ink, 0, 0.283, 0, 0.037, 0.327);
    for (let i = 0; i < 5; i++) {
      const arm = node(t, 0, 0, 0, 1.257 * i);
      limb(arm, steel, [0, 0.174, 0], [0.325, 0.117, 0], 0.032, 0.021);
      bulb(arm, ink, 0.31, 0.079, 0, 0.036);
    }
    box(t, c, 0, 0.442, 0, 0.515, 0.097, 0.497, 0.042);
    box(t, steel, 0, 0.789, -0.215, 0.485, 0.623, 0.081, 0.037).rotation.x = -0.11;
    for (const s of [-1, 1]) {
      box(t, steel, s * 0.253, 0.551, 0, 0.034, 0.218, 0.056);
      box(t, ink, s * 0.253, 0.659, 0.045, 0.059, 0.042, 0.22, 0.014);
    }
  }
  // Chair and person stay separate from the desk because they move during a handoff. The lead is a walking rig instead.
  const seated = {};
  function adult(p, role) {
    const id = looks.indexOf(role), { skin, hair, shirt } = appearance(id);
    const t = node(p, 0.18, 0, -0.52, -0.19);
    shade(t, 0, 0.035, 0, 1.5, 1.55, 0.7);
    const stool = node(t, 0, 0, 0);
    chair(stool);
    reachable(pack(stool), { role });
    seated[role] = { stool };
    if (role === "lead") return;
    const person = node(t, 0, 0, 0);
    for (const s of [-1, 1]) {
      const pants = id % 3 ? 0x3b424d : 0x57545a;
      limb(person, pants, [s * 0.093, 0.535, -0.04], [s * 0.107, 0.492, 0.394], 0.097, 0.074);
      limb(person, pants, [s * 0.107, 0.51, 0.388], [s * 0.158, 0.119, 0.482], 0.077, 0.049);
      box(person, ink, s * 0.158, 0.103, 0.536, 0.123, 0.111, 0.239, 0.046);
    }
    reachable(pack(person), { role, within: person });
    const upper = node(person, 0, 0.533, 0);
    upper.rotation.x = 0.09;
    upper.name = "seated:" + role;
    jacket(upper, id, shirt, skin);
    const head = face(upper, id, skin, hair);
    const arms = [-1, 1].map((s) => {
      const arm = node(upper, s * 0.19, 0.456, 0.02);
      bulb(arm, shirt, 0, 0, 0, 0.065, 0.071, 0.067);
      limb(arm, shirt, [0, 0.009, 0], [s * 0.047, -0.209, 0.089], 0.067, 0.053, 12);
      bulb(arm, shirt, s * 0.047, -0.209, 0.089, 0.054);
      limb(arm, shirt, [s * 0.047, -0.209, 0.089], [-s * 0.011, -0.18, 0.302], 0.053, 0.045, 12);
      limb(arm, shirt, [-s * 0.01, -0.18, 0.299], [-s * 0.036, -0.165, 0.382], 0.042, 0.036, 12);
      limb(arm, skin, [-s * 0.035, -0.165, 0.378], [-s * 0.055, -0.157, 0.442], 0.033, 0.028);
      bulb(arm, skin, -s * 0.066, -0.157, 0.467, 0.041, 0.024, 0.063);
      return arm;
    });
    const arm = arms[1];
    head.removeFromParent();
    arm.removeFromParent();
    for (const part of [upper, head, arm]) reachable(pack(part), { role, within: person });
    upper.add(arm, head);
    Object.assign(seated[role], { person, upper, head, arm });
  }
  function monitor(t, x, z, turn, dark, code) {
    const m = node(t, x, 0.755, z, turn);
    box(m, steel, 0, 0.018, 0, 0.34, 0.027, 0.197);
    box(m, steel, 0, 0.181, 0, 0.064, 0.337, 0.05);
    box(m, ink, 0, 0.376, 0, 0.873, 0.478, 0.035, 0.008);
    box(m, steel2, 0, 0.376, 0.02, 0.164, 0.109, 0.019, 0.009);
    sticker(m, 0, 0.376, -0.019, 0.845, 0.451, (ctx, W, H) => {
      ctx.fillStyle = dark ? "#1b3045" : "#eceef0";
      ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = (code ? ["#84bda8", "#97b8c2", "#c9a96a"] : ["#418aaa", "#b09562", "#429887"])[i % 3];
        ctx.fillRect(48 + (i % 3) * 20, 26 + i * 16, 64 + rnd() * 293, 8);
      }
    }).rotation.y = pi;
  }
  function* desk(role) {
    const id = looks.indexOf(role), lead = role === "lead", { x, z } = desks[role], t = node(scene, x, 0, z);
    shade(t, 0, 0.037, 0, 4.19, 3.21, 0.52);
    const surface = lead ? 0x7a523a : id < 5 ? 0xdeb38e : 0xedcfac, w = lead ? 2.77 : 2.176;
    box(t, surface, 0, 0.726, 0.386, w, 0.058, 0.898, 0.009);
    for (const s of [-1, 1]) {
      const edge = s * (w / 2 - 0.139);
      shade(t, edge, 0.041, 0.386, 0.51, 1.46, 0.58);
      for (const zz of [0.036, 0.733]) box(t, steel, edge, 0.377, zz, 0.044, 0.691, 0.046);
      box(t, steel, edge, 0.056, 0.386, 0.052, 0.052, 0.76);
      box(t, steel, edge, 0.673, 0.386, 0.052, 0.052, 0.76);
    }
    box(t, 0x393f47, 0, 0.758, 0.281, 1.072, 0.013, 0.562);
    box(t, ink, 0.093, 0.776, 0.108, 0.489, 0.016, 0.151);
    for (let j = 0; j < 4; j++) box(t, grey, 0.093, 0.789, 0.066 + j * 0.029, 0.469, 0.003, 0.012);
    bulb(t, steel, 0.436, 0.779, 0.117, 0.038, 0.024, 0.063);
    shade(t, -0.354, 0.758, 0.533, 0.97, 0.47, 0.53);
    const code = id === 5 || id === 6;
    monitor(t, -0.354, 0.533, 0.296, id % 2, false);
    if (code) monitor(t, 0.533, 0.546, -0.171, true, true);
    box(t, ivory, -0.81, 0.765, 0.245, 0.278, 0.018, 0.321).rotation.y = -0.178;
    pole(t, id % 2 ? ink : white, 0.641, 0.821, 0.246, 0.046, 0.129);
    if (code) {
      const notes = node(t, -0.818, 0.81, 0.652, -0.21);
      for (const k of [-1, 1]) box(notes, k > 0 ? 0xffdf9d : 0xb8d8f2, k * 0.075, 0, 0, 0.134, 0.14, 0.006).rotation.x = -0.36;
    }
    if (id === 7 || id === 8)
      for (let k = 0; k < 3; k++) {
        const device = node(t, 0.565 + k * 0.168, 0.766, 0.531, 0.116);
        box(device, ink, 0, 0.142, 0, 0.148, 0.264, 0.038, 0.017).rotation.x = 0.17;
        box(device, [0x4592a4, 0x397cc8, 0x288c6e][k], 0, 0.142, 0.021, 0.131, 0.234, 0.008).rotation.x = 0.17;
        box(device, steel, 0, 0.017, 0, 0.158, 0.032, 0.133);
      }
    if (id >= 9) for (let j = 0; j < 4; j++) box(node(t, 0.655, 0.775 + j * 0.032, 0.53, j * 0.164), [0x2f5d60, 0xd0ab65, 0x775d52, 0x3f5866][j], 0, 0, 0, 0.324, 0.031, 0.442);
    if (id < 5 && !lead && id % 2 === 0) plant(t, 0.883, 0.758, 0.541, 0.216, ivory);
    if (lead) {
      plant(t, 1.18, 0.758, 0.62, 0.2, ink);
      books(t, -1.2, 0.755, 0.62, 4, 0.3);
    } else {
      box(t, ivory, 0.708, 0.356, 0.382, 0.419, 0.612, 0.675, 0.01);
      for (const h of [0.276, 0.48]) box(t, steel2, 0.708, h, 0.724, 0.381, 0.01, 0.01);
    }
    reachable(pack(t), { role });
    yield;
    adult(t, role);
    yield;
  }

  // Steel-framed glass with a pale sky reflection.
  const reflection = document.createElement("canvas");
  reflection.width = reflection.height = 256;
  const pane = reflection.getContext("2d"), sky = pane.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, "#d5f4ff80");
  sky.addColorStop(0.56, "#81b0bb20");
  sky.addColorStop(1, "#46738088");
  pane.fillStyle = sky;
  pane.fillRect(0, 0, 256, 256);
  pane.transform(1, 0, -0.38, 1, 0, 0);
  pane.fillStyle = "#efffff2b";
  for (const i of [0, 1, 2, 3]) {
    pane.fillRect(6 + i * 99, 0, 64, 256);
    pane.fillRect(76 + i * 99, 0, 4, 256);
  }
  const skyline = new K.CanvasTexture(reflection);
  skyline.colorSpace = K.SRGBColorSpace;
  const glassOuter = new K.MeshBasicMaterial({ map: skyline, transparent: true, opacity: 0.62, depthWrite: false, side: K.DoubleSide });
  const glassInner = new K.MeshBasicMaterial({ color: 0xdff1f7, transparent: true, opacity: 0.2, depthWrite: false, side: K.DoubleSide });
  function glass(p, x, z, w, h, rotation = 0, panes = 2, frame = 0.036, material = glassOuter) {
    const g = node(p, x, 0, z, rotation);
    for (const y of [0.053, h - 0.02]) box(g, steel, 0, y, 0, w, 0.061, 0.075);
    for (let i = 0; i <= panes; i++) box(g, steel, (i * w) / panes - w / 2, h / 2, 0, frame, h, 0.063);
    node(g, 0, h / 2, 0, 0, new K.Mesh(new K.PlaneGeometry(w, h), material));
  }

  yield;
  // Ground outside and the building floor: one large slab with a repeating 1 m stone tile.
  const ground = node(scene, 0, -0.34, 0, 0, new K.Mesh(new K.PlaneGeometry(260, 260), new K.MeshStandardMaterial({ color: 0xd8dde0, roughness: 0.9 })));
  ground.rotation.x = -pi / 2;
  ground.receiveShadow = true;
  const tileCanvas = document.createElement("canvas");
  tileCanvas.width = tileCanvas.height = 512;
  const tc = tileCanvas.getContext("2d");
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      tc.fillStyle = ["#dfd8cd", "#dcd9d0", "#e1ddd4", "#ded9ce"][Math.floor(rnd() * 4)];
      tc.fillRect(i * 128, j * 128, 128, 128);
      for (let k = 0; k < 60; k++) {
        tc.fillStyle = rnd() > 0.5 ? "#ffffff14" : "#8a7c6a12";
        tc.fillRect(i * 128 + rnd() * 110, j * 128 + rnd() * 124, 14 + rnd() * 4, 2);
      }
      tc.strokeStyle = "#c8c0b3";
      tc.lineWidth = 2;
      tc.strokeRect(i * 128, j * 128, 128, 128);
    }
  const tileMap = new K.CanvasTexture(tileCanvas);
  tileMap.colorSpace = K.SRGBColorSpace;
  tileMap.anisotropy = 8;
  tileMap.wrapS = tileMap.wrapT = 1000; // RepeatWrapping
  const OW = OUTER.x1 - OUTER.x0, OD = OUTER.z1 - OUTER.z0, OX = (OUTER.x0 + OUTER.x1) / 2, OZ = (OUTER.z0 + OUTER.z1) / 2;
  tileMap.repeat.set(OW / 4, OD / 4);
  const hall = node(scene, OX, -0.012, OZ, 0, new K.Mesh(new K.PlaneGeometry(OW, OD), new K.MeshStandardMaterial({ map: tileMap, roughness: 0.76 })));
  hall.rotation.x = -pi / 2;
  hall.receiveShadow = true;
  yield;
  const base = node(scene, 0, 0, 0);
  const FX = (FLOOR.x0 + FLOOR.x1) / 2, FZ = (FLOOR.z0 + FLOOR.z1) / 2, FW = FLOOR.x1 - FLOOR.x0, FD = FLOOR.z1 - FLOOR.z0;
  box(base, steel2, FX, -0.2, FZ, FW, 0.24, FD);
  box(base, ivory, FX, -0.07, FZ, FW, 0.12, FD);
  for (let x = FLOOR.x0; x < FLOOR.x1; x++)
    for (let z = FLOOR.z0; z < FLOOR.z1; z++) box(base, [0xefe6da, 0xebe8de, 0xf0ece2, 0xeee9df][Math.floor(rnd() * 4)], x + 0.5, -0.006, z + 0.5, 0.99, 0.012, 0.99).userData.finish = "stone";
  yield;
  pack(base);
  yield;
  // Zone floors: carpet with a wooden edge; walnut boards in the room of the lead.
  for (const { id, color, rect: [x0, z0, x1, z1] } of zones) {
    const p = node(scene, (x0 + x1) / 2, 0, (z0 + z1) / 2), director = id === "director";
    const inset = director ? 0.06 : 0.32, w = x1 - x0 - inset * 2, d = z1 - z0 - inset * 2;
    if (director) {
      for (let i = 0; i < Math.floor(d / 0.216); i++) {
        const zz = -d / 2 + 0.108 + i * 0.216, joint = rnd() * 3 - 1.5;
        for (const sign of [-1, 1]) {
          const ww = w / 2 - joint * sign;
          box(p, [0x8a5f43, 0x7a523a, 0x936649, 0x845a3f][Math.floor(rnd() * 4)], joint + (sign * ww) / 2, 0.012, zz, ww - 0.009, 0.02, 0.209);
        }
      }
      box(p, 0x8d908b, 0, 0.026, -0.3, 5.2, 0.008, 4.6).userData.finish = "linen";
    } else {
      box(p, 0xb98d66, 0, 0.01, 0, w + 0.12, 0.016, d + 0.12);
      box(p, color, 0, 0.02, 0, w, 0.016, d).userData.finish = "linen";
    }
    reachable(pack(p), { zone: id });
    yield;
  }
  for (const { kind, rect: [x0, z0, x1, z1] } of partitions) {
    const p = node(scene, (x0 + x1) / 2, 0, (z0 + z1) / 2), w = x1 - x0, d = z1 - z0;
    if (kind === "credenza") {
      const doors = Math.round(w / 0.9);
      shade(p, 0, 0.03, 0, w + 0.6, 1.1, 0.5);
      box(p, 0x916d55, 0, 0.4, 0, w, 0.8, d);
      for (let i = 0; i < doors; i++) box(p, honey, -w / 2 + 0.45 + (i * w) / doors, 0.43, d / 2 + 0.012, w / doors - 0.02, 0.66, 0.02);
      box(p, ivory, 0, 0.83, 0, w + 0.04, 0.06, d + 0.06);
      // The inner shelves carry a name board, so their top stays empty.
      if (Math.abs((x0 + x1) / 2) >= 7) {
        books(p, -w / 2 + 0.25, 0.86, 0, 5, 0.3);
        plant(p, w / 2 - 0.42, 0.86, 0, 0.26, ink);
      }
    } else if (kind === "planter") {
      shade(p, 0, 0.03, 0, w + 0.5, 1.1, 0.45);
      box(p, 0xd9d3c8, 0, 0.26, 0, w, 0.52, d, 0.02).userData.finish = "stone";
      box(p, 0x3b3027, 0, 0.5, 0, w - 0.08, 0.04, d - 0.08);
      for (let x = -w / 2 + 0.4; x < w / 2 - 0.2; x += 0.62) shrub(p, x, 0.5, 0, 0.62 + rnd() * 0.25);
    } else {
      shade(p, 0, 0.03, 0, 1.1, d + 0.6, 0.45);
      for (const y of [0.06, 0.56, 1.06]) box(p, honey, 0, y, 0, w, 0.05, d);
      for (const zz of [-d / 2, -d / 6, d / 6, d / 2]) box(p, steel, 0, 0.56, zz, w, 1.1, 0.04);
      for (let zz = -d / 2 + 0.3; zz < d / 2 - 0.6; zz += 1.3) {
        const row = node(p, 0, 0, zz, pi / 2);
        books(row, 0, 0.085, 0, 4, 0.32);
        books(row, 0.2, 0.585, 0, 3, 0.32);
      }
      // The end next to the aisle stays empty so it does not hide a name board.
      for (const zz of [d / 2 - 3, d / 2 - 0.6]) plant(p, 0, 1.09, zz, 0.24, ivory);
    }
    pack(p);
    yield;
  }
  // Room of the lead: steel and glass, one door to the shared aisle, two visitor chairs.
  const office = node(scene, 0, 0, 0), H = 2.4, [rx0, rz0, rx1, rz1] = zones.find((zone) => zone.id === "director").rect;
  glass(office, rx0, (rz0 + rz1) / 2, rz1 - rz0, H, pi / 2, 6, 0.04, glassInner);
  glass(office, rx1, (rz0 + rz1) / 2, rz1 - rz0, H, pi / 2, 6, 0.04, glassInner);
  glass(office, (rx0 + DOOR.x0) / 2, rz1, DOOR.x0 - rx0, H, 0, 4, 0.04, glassInner);
  glass(office, (DOOR.x1 + rx1) / 2, rz1, rx1 - DOOR.x1, H, 0, 1, 0.04, glassInner);
  box(office, steel, (DOOR.x0 + DOOR.x1) / 2, H - 0.03, rz1, DOOR.x1 - DOOR.x0, 0.07, 0.08);
  const door = node(office, DOOR.x0, 0, rz1, pi / 2);
  glass(door, 0.58, 0, 1.15, H - 0.12, 0, 1, 0.05, glassInner);
  box(door, 0x9aa3a8, 1.02, 1.05, 0.06, 0.03, 0.5, 0.03);
  for (const s of [-1, 1]) {
    const seat = node(office, s * 0.75, 0, -5.1, pi + s * 0.22);
    shade(seat, 0, 0.029, 0, 1.35, 1.24, 0.46);
    for (const k of [-1, 1]) for (const j of [-1, 1]) box(seat, steel, k * 0.287, 0.214, j * 0.241, 0.029, 0.39, 0.034);
    box(seat, 0x986544, 0, 0.418, 0, 0.681, 0.147, 0.652, 0.058);
    box(seat, 0x986544, 0, 0.703, -0.271, 0.68, 0.59, 0.111, 0.054);
    for (const k of [-1, 1]) box(seat, 0x986544, k * 0.312, 0.55, -0.026, 0.088, 0.32, 0.601, 0.037);
    plant(office, s * 3.25, 0, -10.2, 0.62, 0x605b51);
  }
  pack(office);
  yield;
  const feature = node(scene, 0, 0, rz0);
  box(feature, ivory, 0, 1.2, -0.06, rx1 - rx0, 2.4, 0.14);
  for (let x = rx0 + 0.06; x < rx1 - 0.04; x += 0.095) box(feature, 0x986949, x, 1.19, 0.05, 0.084, 2.36, 0.1);
  for (const y of [0.19, 2.26]) box(feature, 0xffe7b0, 0, y, 0.11, 5.6, 0.022, 0.03);
  sticker(feature, 0, 1.48, 0.12, 4.3, 1.37, (ctx) => {
    ctx.shadowBlur = 14;
    ctx.shadowColor = "#241203";
    ctx.font = "600 58px Arial";
    ctx.fillStyle = "#fff9ed";
    ctx.fillText("Agent Studio", 107, 101);
    ctx.translate(9, 34);
    for (const path of ["M44 0L84 21L44 43L4 21Z M44 14L31 21L44 28L57 21Z", "M4 30L40 51V92L4 71Z", "M84 30L48 51V92L84 71Z"]) ctx.fill(new Path2D(path), "evenodd");
  });
  pack(feature);
  yield;
  // Outer walls: tall glass when far from the camera, a low kerb when near.
  const rear = node(scene, 0, 0, OUTER.z0);
  glass(rear, OX, 0, OW, 2.85, 0, 60, 0.063);
  box(rear, steel, 0, 2.85, 0, OW, 0.05, 0.09);
  pack(rear);
  rear.userData.side = "north";
  highWalls.push(rear);
  yield;
  for (const [side, x, z, len, rot] of [["west", OUTER.x0, OZ, OD, pi / 2], ["east", OUTER.x1, OZ, OD, pi / 2], ["south", OX, OUTER.z1, OW, 0]]) {
    const high = node(scene, 0, 0, 0);
    glass(high, x, z, len, 2.85, rot, Math.round(len / 1.6), 0.063);
    pack(high);
    high.userData.side = side;
    highWalls.push(high);
    const low = node(scene, x, 0, z, rot);
    box(low, stone, 0, 0.16, 0, len, 0.32, 0.2).userData.finish = "stone";
    box(low, steel, 0, 0.33, 0, len, 0.03, 0.22);
    pack(low);
    low.userData.side = side;
    lowWalls.push(low);
    yield;
  }
  const lamp = document.createElement("canvas");
  lamp.width = lamp.height = 128;
  const lampCtx = lamp.getContext("2d"), light = lampCtx.createRadialGradient(64, 64, 0, 64, 64, 64);
  light.addColorStop(0, "#fffde5");
  light.addColorStop(1, "#fffde500");
  lampCtx.fillStyle = light;
  lampCtx.fillRect(0, 0, 128, 128);
  const glowPaint = new K.MeshBasicMaterial({ map: new K.CanvasTexture(lamp), color: 0xffc076, transparent: true, depthWrite: false });
  const buildFurniture = {
    "shelf-wall"(p, x) {
      shade(p, 0, 0.024, 0.1, 7, 2.2, 0.55);
      box(p, 0x916d55, 0, 0.39, 0, 5.4, 0.78, 0.58);
      for (let i = 0; i < 6; i++) box(p, honey, -2.25 + i * 0.9, 0.42, 0.3, 0.88, 0.68, 0.04);
      box(p, ivory, 0, 0.81, 0, 5.45, 0.07, 0.64);
      books(p, -2.2, 0.85, 0, 6);
      plant(p, 2, 0.85, 0.05, 0.3, ink);
      box(p, steel, 0, 1.95, -0.25, 2.78, 1.43, 0.08);
      sticker(p, 0, 1.95, -0.2, 2.64, 1.31, (ctx, w, h) => {
        ctx.fillStyle = x < 0 ? "#25495d" : "#f5f5f4";
        ctx.fillRect(0, 0, w, h);
        if (x < 0) {
          ctx.fillStyle = "#94c7cf";
          for (let i = 0; i < 15; i++) ctx.fillRect(i * 30 + 35, h - 27, 19, -(rnd() * 100 + 13 + i * 5));
        } else
          [2, 1, 4, 3, 2].forEach((notes, i) => {
            ctx.fillStyle = ["#f6ca73", "#aecaca", "#e58f6a", "#8eb4dc", "#c2d6c9"][i];
            for (let j = 0; j < notes; j++) ctx.fillRect(35 + i * 92, 30 + j * 52, 66, 40);
          });
      });
      for (const k of [-1, 1]) {
        box(p, 0x907353, k * 2.2, 2.05, -0.2, 0.12, 0.42, 0.12);
        node(p, k * 2.2, 2, -0.27, 0, new K.Mesh(new K.PlaneGeometry(1.8, 2.3), glowPaint));
      }
    },
    meeting(p) {
      shade(p, 0, 0.03, 0, 3.6, 2.6, 0.5);
      box(p, 0xdeb38e, 0, 0.74, 0, 2.4, 0.06, 1.1, 0.02);
      for (const s of [-1, 1]) box(p, steel, s * 0.9, 0.37, 0, 0.06, 0.72, 0.7);
      for (const [sx, sz, r] of [[-0.6, -0.85, 0], [0.6, -0.85, 0], [-0.6, 0.85, pi], [0.6, 0.85, pi]]) chair(node(p, sx, 0, sz, r), 0x4a5951);
      plant(p, 1.6, 0, -0.9, 0.5, ivory);
    },
    sofa(p) {
      box(p, 0xc9bfae, 0, 0.012, 0, 3.1, 0.02, 2.4).userData.finish = "linen";
      shade(p, 0, 0.03, 0.6, 3.4, 1.4, 0.5);
      box(p, 0x5d6e73, 0, 0.25, 0.75, 2.5, 0.34, 0.8, 0.06);
      box(p, 0x5d6e73, 0, 0.55, 1.08, 2.5, 0.5, 0.2, 0.06);
      for (const s of [-1, 1]) box(p, 0x5d6e73, s * 1.2, 0.42, 0.75, 0.18, 0.36, 0.8, 0.05);
      box(p, 0xdeb38e, 0, 0.36, -0.35, 1.2, 0.05, 0.7, 0.02);
      for (const s of [-1, 1]) pole(p, steel, s * 0.5, 0.17, -0.35, 0.02, 0.34);
      plant(p, -1.55, 0, 0.85, 0.48, 0x605b51);
    },
    bench(p) {
      shade(p, 0, 0.03, 0, 3.8, 1.6, 0.5);
      box(p, ivory, 0, 0.42, 0, 3.2, 0.84, 0.62);
      for (let i = 0; i < 4; i++) box(p, i % 2 ? stone : ivory, -1.2 + i * 0.8, 0.42, 0.315, 0.78, 0.74, 0.02);
      box(p, honey, 0, 0.86, 0, 3.24, 0.05, 0.66);
      box(p, 0xdedfe0, -0.8, 1.03, 0, 0.62, 0.3, 0.48, 0.03);
      box(p, ink, -0.8, 1.19, 0.05, 0.5, 0.03, 0.3);
      books(p, 0.2, 0.88, 0, 5, 0.3);
      plant(p, 1.35, 0.88, 0, 0.26, ink);
    },
    lounge(p) {
      box(p, 0xb7c2c4, 0, 0.012, 0, 3.2, 0.02, 2.6).userData.finish = "linen";
      for (const s of [-1, 1]) {
        const c = node(p, s * 0.95, 0, 0.2, -s * 0.5);
        shade(c, 0, 0.03, 0, 1.3, 1.2, 0.45);
        box(c, 0xb07a52, 0, 0.3, 0, 0.8, 0.24, 0.78, 0.08);
        box(c, 0xb07a52, 0, 0.58, -0.33, 0.8, 0.4, 0.16, 0.07);
        for (const k of [-1, 1]) box(c, 0xb07a52, k * 0.36, 0.45, 0, 0.12, 0.22, 0.74, 0.05);
      }
      pole(p, ivory, 0, 0.27, -0.2, 0.42, 0.04, 0.42, 32);
      pole(p, steel, 0, 0.13, -0.2, 0.04, 0.26);
      plant(p, 1.5, 0, -1, 0.55, ivory);
    },
    pantry(p) {
      shade(p, 0, 0.03, 0, 7.6, 1.8, 0.5);
      box(p, ivory, 0, 0.45, 0, 6.8, 0.9, 0.64);
      for (let i = 0; i < 8; i++) box(p, i % 3 ? stone : honey, -3 + i * 0.86, 0.44, 0.325, 0.84, 0.8, 0.02);
      box(p, 0xe9e4dc, 0, 0.92, 0, 6.86, 0.05, 0.7).userData.finish = "stone";
      box(p, steel, -2.2, 1.12, -0.05, 0.4, 0.36, 0.34, 0.03);
      box(p, ink, -2.2, 1.12, 0.12, 0.3, 0.22, 0.02);
      for (let i = 0; i < 4; i++) pole(p, [white, 0x2f5d60, 0xd0ab65, white][i], -1.4 + i * 0.16, 1, 0.05, 0.045, 0.12);
      for (const x of [-1.4, 0, 1.4]) {
        const stool = node(p, x, 0, 1.05);
        pole(stool, steel, 0, 0.33, 0, 0.03, 0.66);
        pole(stool, 0x7a523a, 0, 0.68, 0, 0.2, 0.05, 0.2, 24);
        pole(stool, steel, 0, 0.02, 0, 0.18, 0.03, 0.18, 24);
      }
      plant(p, 3, 0.95, 0, 0.3, ink);
    },
    "shelf-side"(p, x) {
      const r = node(p, 0, 0, 0, x < 0 ? pi / 2 : -pi / 2);
      shade(r, 0, 0.03, 0, 4.6, 1.3, 0.5);
      for (const y of [0.05, 0.62, 1.19, 1.76]) box(r, honey, 0, y, 0, 4, 0.05, 0.42);
      for (const xx of [-2, -0.67, 0.67, 2]) box(r, steel, xx, 0.9, 0, 0.04, 1.8, 0.44);
      for (const y of [0.08, 0.65, 1.22]) for (const xx of [-1.9, -0.55, 0.8]) books(r, xx, y, 0, 5, 0.32);
      plant(r, 1.4, 1.79, 0, 0.24, ivory);
      plant(p, 0, 0, x < 0 ? 2.9 : -2.9, 0.6, 0x605b51);
    },
  };
  for (const [kind, x, z] of furniture) {
    const p = node(scene, x, 0, z);
    buildFurniture[kind](p, x);
    pack(p);
    yield;
  }

  // Shared area around the six zones: each kind is built once and its merged mesh is reused.
  function sofaSet(p, x, z, turn, c, len = 2.4) {
    const g = node(p, x, 0, z, turn);
    box(g, c, 0, 0.24, 0, len, 0.32, 0.8, 0.06);
    box(g, c, 0, 0.54, -0.32, len, 0.46, 0.2, 0.06);
    for (const s of [-1, 1]) box(g, c, s * (len / 2 - 0.08), 0.42, 0, 0.17, 0.34, 0.8, 0.05);
  }
  const buildAnnex = {
    salon(p) {
      box(p, 0xb98d66, 0, 0.004, 0, 6.1, 0.012, 5.1);
      box(p, 0xc7c3ba, 0, 0.012, 0, 6, 0.012, 5).userData.finish = "linen";
      shade(p, 0, 0.03, 0, 6.6, 5.4, 0.3);
      sofaSet(p, 0, -1.6, 0, 0x6b7a7e);
      sofaSet(p, -2.2, 0.4, pi / 2, 0xa98663, 1.1);
      sofaSet(p, 2.2, 0.4, -pi / 2, 0xa98663, 1.1);
      box(p, 0xdeb38e, 0, 0.34, 0.1, 1.5, 0.05, 0.8, 0.02);
      for (const s of [-1, 1]) box(p, steel, s * 0.6, 0.17, 0.1, 0.04, 0.32, 0.6);
      plant(p, -2.4, 0, -1.9, 0.6, 0x605b51);
      plant(p, 2.4, 0, -1.9, 0.5, ivory);
    },
    garden(p) {
      shade(p, 0, 0.03, 0, 6.2, 3.4, 0.45);
      box(p, 0xd9d3c8, 0, 0.26, 0, 5, 0.52, 1.7, 0.03).userData.finish = "stone";
      box(p, 0x3b3027, 0, 0.5, 0, 4.86, 0.05, 1.56);
      for (let x = -2.1; x <= 2.1; x += 0.7) for (const z of [-0.42, 0.42]) shrub(p, x, 0.5, z, 0.8 + rnd() * 0.3);
      plant(p, -1.3, 0.2, 0, 1.15, 0x605b51);
      plant(p, 1.35, 0.2, 0, 1.3, 0x605b51);
      box(p, honey, 0, 0.42, 1.35, 3.6, 0.08, 0.5, 0.02);
      for (const s of [-1, 1]) box(p, steel, s * 1.5, 0.2, 1.35, 0.06, 0.4, 0.42);
    },
    cafe(p) {
      box(p, 0xe4c3a6, 0, 0.004, 0, 6, 0.012, 5.2);
      shade(p, 0, 0.03, 0, 6.4, 5.4, 0.25);
      for (const [x, z] of [[-1.5, -1.1], [1.5, -1.1], [-1.5, 1.3], [1.5, 1.3]]) {
        pole(p, ivory, x, 0.74, z, 0.52, 0.05, 0.52, 28);
        pole(p, steel, x, 0.37, z, 0.04, 0.72);
        pole(p, steel, x, 0.02, z, 0.26, 0.03, 0.26, 20);
        for (const s of [-1, 1]) {
          pole(p, 0x7a523a, x + s * 0.85, 0.45, z, 0.21, 0.06, 0.21, 20);
          pole(p, steel, x + s * 0.85, 0.22, z, 0.03, 0.44);
        }
      }
      plant(p, 0, 0, 0.1, 0.75, 0x605b51);
    },
    waiting(p) {
      shade(p, 0, 0.03, 0, 5.6, 3.6, 0.35);
      for (const s of [-1, 1]) {
        box(p, 0x5d6e73, 0, 0.42, s * 0.55, 4.4, 0.12, 0.62, 0.04);
        box(p, 0x5d6e73, 0, 0.74, s * 0.2, 4.4, 0.5, 0.1, 0.04);
        for (const x of [-1.9, 0, 1.9]) box(p, steel, x, 0.18, s * 0.55, 0.06, 0.36, 0.5);
      }
      plant(p, -2.8, 0, 0, 0.7, ivory);
      plant(p, 2.8, 0, 0, 0.7, ivory);
    },
    reception(p) {
      box(p, 0xb98d66, 0, 0.004, 0, 11.1, 0.012, 5.1);
      box(p, 0xbfc4c4, 0, 0.012, 0, 11, 0.012, 5).userData.finish = "linen";
      shade(p, 0, 0.03, -0.6, 7, 2.2, 0.5);
      box(p, 0x916d55, 0, 0.52, -0.8, 5.4, 1.04, 0.8, 0.03);
      for (let x = -2.6; x < 2.65; x += 0.13) box(p, 0x986949, x, 0.52, -0.38, 0.09, 0.98, 0.05);
      box(p, ivory, 0, 1.07, -0.8, 5.6, 0.07, 0.95, 0.02);
      plant(p, -2.2, 1.1, -0.8, 0.28, ink);
      books(p, 1.5, 1.1, -0.8, 4, 0.3);
      sofaSet(p, -4.2, 1.2, pi / 2, 0x6b7a7e, 1.8);
      sofaSet(p, 4.2, 1.2, -pi / 2, 0x6b7a7e, 1.8);
      plant(p, -4.6, 0, -1.6, 0.8, 0x605b51);
      plant(p, 4.6, 0, -1.6, 0.8, 0x605b51);
    },
    column(p) {
      shade(p, 0, 0.03, 0, 1.5, 1.5, 0.45);
      pole(p, ivory, 0, 1.4, 0, 0.34, 2.8, 0.34, 24);
      pole(p, steel, 0, 0.08, 0, 0.4, 0.16, 0.4, 24);
    },
  };
  const annexModels = {};
  for (const { kind, x, z, turn } of annex) {
    if (!annexModels[kind]) {
      annexModels[kind] = new K.Group();
      buildAnnex[kind](annexModels[kind]);
      pack(annexModels[kind]).castShadow = false;
      yield;
    }
    node(scene, x, 0, z, (turn * pi) / 2, annexModels[kind].clone());
  }

  // Name boards: oak core, steel frame, two sloped faces back to back. The name is painted on the face with Inter.
  const signFaces = [], signArms = [];
  function signTexture(lines, len, height, on) {
    const px = 256, cv = document.createElement("canvas");
    cv.width = Math.round(len * px);
    cv.height = Math.round(height * px);
    const c = cv.getContext("2d");
    c.fillStyle = on ? "#2563eb" : "#edcfac";
    c.fillRect(0, 0, cv.width, cv.height);
    if (!on)
      for (let y = 0; y < cv.height; y += 3) {
        c.fillStyle = rnd() > 0.5 ? "#b98d6622" : "#fff4e226";
        c.fillRect(0, y + rnd() * 2, cv.width, 1 + rnd() * 2);
      }
    c.fillStyle = on ? "#ffffff" : "#1d2930";
    c.textAlign = "center";
    c.textBaseline = "middle";
    let size = BOARD.em * px;
    const font = () => (c.font = "700 " + size + "px Inter, Arial, sans-serif");
    font();
    const widest = Math.max(...lines.map((line) => c.measureText(line).width)), room = cv.width - px * 0.22;
    if (widest > room) {
      size *= room / widest;
      font();
    }
    lines.forEach((line, i) => c.fillText(line, cv.width / 2, cv.height / 2 + (i - (lines.length - 1) / 2) * size * 1.12 + size * 0.03));
    const map = new K.CanvasTexture(cv);
    map.colorSpace = K.SRGBColorSpace;
    map.anisotropy = 8;
    return { map, em: size / px };
  }
  for (const { id: zone, label } of zones) {
    // The long name of the lead's room takes two lines: its first word, then the rest.
    const lines = zone === "director" ? label.split(/ (.*)/, 2) : [label];
    for (const { x, z, axis, len, y, mount, wall } of signs[zone]) {
      const height = lines.length > 1 ? 1.28 : BOARD.height, arm = node(scene, x, 0, z, axis === "x" ? 0 : pi / 2);
      const w = len - 0.12, h = height - 0.12, off = signTexture(lines, w, h, false), on = signTexture(lines, w, h, true);
      const slope = height * Math.cos(BOARD.tilt), half = (height * Math.sin(BOARD.tilt)) / 2 + 0.05, mid = y + slope / 2;
      for (const turn of [0, pi]) {
        const panel = node(node(arm, 0, 0, 0, turn), 0, mid, half);
        panel.rotation.x = -BOARD.tilt;
        box(panel, 0xdcb88f, 0, 0, -0.02, len - 0.06, height - 0.06, 0.05);
        for (const e of [-1, 1]) {
          box(panel, steel, 0, e * (height / 2 - 0.03), 0, len, 0.06, 0.09);
          box(panel, steel, e * (len / 2 - 0.03), 0, 0, 0.06, height, 0.09);
        }
        const face = node(panel, 0, 0, 0.012, 0, new K.Mesh(new K.PlaneGeometry(w, h), new K.MeshStandardMaterial({ map: off.map, roughness: 0.7 })));
        face.receiveShadow = true;
        reachable(face, { zone, within: arm });
        signFaces.push({ zone, face, arm, off: off.map, on: on.map, em: off.em, w, h });
      }
      for (const e of [-1, 1]) {
        box(arm, steel, e * (len / 2 - 0.04), mid, 0, 0.05, slope, half * 1.1);
        const foot = e * (len / 2 - 0.35);
        if (wall) box(arm, steel, foot, y + slope * 0.86, 0, 0.07, 0.09, 0.2); // Clamped to the glass wall.
        else {
          box(arm, steel, foot, (mount + y + 0.1) / 2, 0, 0.07, y + 0.1 - mount, 0.07);
          box(arm, steel, foot, mount + 0.02, 0, 0.12, 0.04, 0.4);
        }
      }
      box(arm, steel, 0, y + slope + 0.01, 0, len, 0.05, 0.16);
      if (!wall) shade(arm, 0, mount + 0.035, 0, len + 0.4, 1.1, 0.5);
      reachable(pack(arm), { zone, within: arm });
      signArms.push({ arm, axis });
      yield;
    }
  }
  for (const role of Object.keys(desks)) yield* desk(role);

  // Ring on the floor under the selected person.
  const ringCanvas = document.createElement("canvas");
  ringCanvas.width = ringCanvas.height = 256;
  const rc = ringCanvas.getContext("2d");
  rc.fillStyle = "rgba(37,99,235,.18)";
  rc.beginPath();
  rc.arc(128, 128, 118, 0, 2 * pi);
  rc.fill();
  rc.strokeStyle = "#2563eb";
  rc.lineWidth = 16;
  rc.beginPath();
  rc.arc(128, 128, 108, 0, 2 * pi);
  rc.stroke();
  const ringMap = new K.CanvasTexture(ringCanvas);
  ringMap.colorSpace = K.SRGBColorSpace;
  const ring = node(scene, 0, 0.05, 0, 0, new K.Mesh(new K.PlaneGeometry(1.9, 1.9), new K.MeshBasicMaterial({ map: ringMap, transparent: true, depthWrite: false, depthTest: false })));
  ring.rotation.x = -pi / 2;
  ring.visible = false;
  ring.renderOrder = 10;

  // A person who can walk has separate shoulders, elbows, hips and knees. Built on first use, one per role.
  // The rig of the lead is also the lead sitting at the desk.
  const rigs = {};
  function packJoint(part, data) {
    const joints = part.children.filter((child) => child.userData.tint === undefined);
    joints.forEach((joint) => joint.removeFromParent());
    reachable(pack(part), data).castShadow = false;
    joints.forEach((joint) => part.add(joint));
  }
  function walkingRig(role) {
    if (rigs[role]) return;
    const id = looks.indexOf(role), { shirt, skin, hair } = appearance(id), legs = [], arms = [];
    const walker = node(scene, 0, 0, 0), body = node(walker, 0, 0, 0);
    walker.name = "walking:" + role;
    jacket(body, id, shirt, skin);
    const head = face(body, id, skin, hair);
    for (const s of [-1, 1]) {
      const hip = node(body, 0.099 * s, 0, 0);
      pole(hip, steel, 0, -0.212, 0, 0.093, 0.425, 0.073);
      const knee = node(hip, 0, -0.417, 0);
      bulb(knee, steel, 0, 0, 0, 0.075);
      pole(knee, steel, 0, -0.203, 0, 0.072, 0.413, 0.049);
      const foot = node(knee, 0, -0.418, 0);
      box(foot, ink, 0, -0.027, 0.056, 0.123, 0.111, 0.239, 0.046);
      box(foot, 0x141c20, 0, -0.076, 0.056, 0.125, 0.028, 0.24, 0.011);
      legs.push({ hip, knee, foot, s });
      const arm = node(body, s * 0.193, 0.463, 0.024);
      bulb(arm, shirt, 0, 0, 0, 0.072, 0.056, 0.074);
      contour(arm, shirt, [[-0.302, 0.051, 0.051], [-0.27, 0.055, 0.055], [-0.243, 0.058, 0.059], [-0.216, 0.054, 0.059], [-0.11, 0.069, 0.071], [0, 0.072, 0.074], [0.041, 0.051, 0.058], [0.058, 0.006, 0.006]]);
      const elbow = node(arm, 0, -0.281, 0);
      bulb(elbow, shirt, 0, 0, 0, 0.053);
      pole(elbow, shirt, 0, -0.12, 0, 0.052, 0.245, 0.04);
      pole(elbow, white, 0, -0.25, 0, 0.039, 0.024);
      bulb(elbow, skin, 0, -0.304, 0, 0.04, 0.066, 0.039);
      arms.push({ arm, elbow, s, hand: node(elbow, 0, -0.325, 0) });
    }
    for (const part of [...legs.flatMap((l) => [l.foot, l.knee, l.hip]), ...arms.flatMap((a) => [a.elbow, a.arm]), head, body]) packJoint(part, { role, within: walker });
    rigs[role] = { walker, body, head, legs, arms };
  }
  const parcel = node(scene, 0, 0, 0);
  box(parcel, blue, 0, 0, 0, 0.312, 0.214, 0.026, 0.011);
  pack(parcel).castShadow = false;
  sticker(parcel, 0, 0, 0.016, 0.302, 0.207, (ctx, w, h) => {
    ctx.fillStyle = "#1459eb";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "white";
    ctx.font = "700 157px Arial";
    ctx.fillText("TASK", 45, 231);
  });
  const floorShadow = node(scene, 0, 0, 0);
  shade(floorShadow, 0, 0.055, 0, 1.371, 0.954, 0.54);

  const clamp = (n) => Math.max(0, Math.min(1, n)), ease = (n) => clamp(n) ** 2 * (3 - 2 * clamp(n));
  const near = (angle, reference) => reference + Math.atan2(Math.sin(angle - reference), Math.cos(angle - reference));
  // One handoff: stand up, walk, stay at the desk, walk back, sit down. Never longer than 21 seconds.
  const UP = 840, STAY = 1600, LONGEST = 8860;
  function planWalk(actor, recipient) {
    const path = route(actor, recipient), lengths = [0];
    for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const distance = lengths.at(-1), pace = Math.min(LONGEST, Math.round(distance * 430));
    const arrive = UP + pace, leave = arrive + STAY, back = leave + pace;
    return { actor, recipient, path, lengths, distance, pace, arrive, leave, back, duration: back + UP, ms: 0, heading: 0, free: false };
  }
  function pointAt({ path, lengths }, d) {
    let i = 1;
    while (i < path.length - 1 && lengths[i] < d) i++;
    const r = clamp((d - lengths[i - 1]) / (lengths[i] - lengths[i - 1]));
    return path[i - 1].map((x, k) => x + (path[i][k] - x) * r);
  }
  // Places every moving part for one moment of a walk; at 0 ms the person sits at the desk.
  function pose(w, ms) {
    const { body, head, legs, arms, walker } = rigs[w.actor], { distance, pace, arrive, leave, back, duration } = w;
    const up = ease(ms / UP) * ease((duration - ms) / UP), forward = ms < (arrive + leave) / 2;
    const progress = ms < arrive ? clamp((ms - UP) / pace) : ms < leave ? 1 : clamp(1 - (ms - leave) / pace);
    const d = distance * progress, [x, z] = pointAt(w, d), a = pointAt(w, d - 0.26), b = pointAt(w, d + 0.26);
    const phase = d * 5.08, travel = clamp(d / 0.28) * clamp((distance - d) / 0.28) * (ms > UP && ms < back ? 1 : 0);
    const reaching = ease((ms - arrive + 100) / 500) * ease((leave - 250 - ms) / 500);
    const delivered = ease((ms - arrive - 450) / 425);
    const greeting = ease((ms - arrive + 900) / 900) * ease((leave + 500 - ms) / 800);
    w.heading = near(forward ? Math.atan2(b[0] - a[0], b[1] - a[1]) : Math.atan2(a[0] - b[0], a[1] - b[1]), w.heading);
    const facing = ease((ms - arrive + 350) / 450) * ease((leave + 150 - ms) / 400), turn = near(-pi / 2, w.heading) - w.heading;
    const host = w.recipient === "lead" ? rigs.lead : seated[w.recipient];
    if (w.recipient === "lead") host.body.rotation.y = greeting * 0.3; // This body carries the legs, so it turns less.
    else {
      host.upper.rotation.y = greeting * 0.84;
      host.arm.rotation.x = -greeting * 0.44;
    }
    host.head.rotation.y = greeting * 0.65 - 0.09;
    host.head.rotation.x = 0.1 - 0.53 * greeting;
    head.rotation.x = 0.08 + 0.35 * greeting;
    head.rotation.y = -0.09 - 0.39 * greeting;
    seated[w.actor].stool.position.z = -0.533 * up;
    walker.position.set(x, 0, z);
    walker.rotation.y = (w.heading + turn * facing) * ease(d / 0.49);
    floorShadow.position.set(x, 0, z);
    body.position.y = 0.53 + 0.409 * up - 0.041 * travel * Math.sin(phase) ** 2;
    body.rotation.x = (1 - up) * 0.109 + 0.106 * reaching + 0.045 * travel;
    body.rotation.z = 0.03 * travel * Math.sin(phase);
    for (const { hip, knee, foot, s } of legs) {
      const swing = Math.sin(phase) * s * travel;
      hip.rotation.x = (1 - up) * -1.487 + up * (0.374 * swing - 0.166 * travel);
      knee.rotation.x = (1 - up) * 1.387 + up * (0.081 + 0.51 * travel * Math.max(0, Math.cos(phase) * s));
      hip.rotation.z = s * 0.09 * up * (1 - travel);
      foot.rotation.z = -hip.rotation.z;
      foot.rotation.x = -knee.rotation.x - hip.rotation.x;
    }
    for (const { arm, elbow, s } of arms) {
      const hold = s === 1 ? ease((ms - 180) / 630) * (1 - delivered) : 0;
      arm.rotation.x = (1 - up) * -0.574 + up * (-0.251 * hold + Math.sin(phase) * s * travel * (1 - hold) * -0.34) - reaching * (s === 1 ? 0.831 : 0);
      elbow.rotation.x = (1 - up) * -1.018 + up * (-0.24 - 1.09 * hold) + reaching * (s === 1 ? 0.48 : 0);
    }
    parcel.visible = ms > 0;
    if (parcel.visible) {
      walker.updateMatrixWorld(true);
      arms[1].hand.getWorldPosition(parcel.position);
      parcel.position.y += 0.092;
      parcel.position.lerp(new K.Vector3(desks[w.recipient].x + 0.84, 0.78, desks[w.recipient].z + 0.15), delivered);
      parcel.rotation.set(-1.57 * delivered, (walker.rotation.y + 0.33) * (1 - delivered), 0);
    }
    const follow = ease(ms / 1900) * ease((duration - ms) / 1900), close = ease((ms - arrive + 1800) / 1600) * ease((leave + 1800 - ms) / 1600);
    Object.assign(w, { ms, x, z, top: body.position.y + 1, follow, close });
  }
  yield;
  walkingRig("lead");
  yield;
  const atDesk = planWalk("lead", "coder");
  pose(atDesk, 0);

  const AZIMUTH = 0.3;
  let azimuth = AZIMUTH, zoom = 1, want = CENTER, width = 0, height = 0, density = 0, fit = null, walk = null, shadowReady = false;
  const pitch = () => (width < 600 ? 0.86 : 0.8);
  const fitted = (target, level) => fitView({ width, height, azimuth, pitch: pitch(), zoom: level, target });
  function place(target, level) {
    fit = fitted(target, level);
    const { halfX, halfY, target: [tx, tz] } = fit, p = pitch(), R = 60, s = Math.sin(azimuth), c = Math.cos(azimuth);
    Object.assign(camera, { left: -halfX, right: halfX, top: halfY, bottom: -halfY });
    camera.updateProjectionMatrix();
    camera.position.set(tx + s * Math.cos(p) * R, Math.sin(p) * R, tz + c * Math.cos(p) * R);
    camera.lookAt(tx, 0, tz);
    camera.updateMatrixWorld();
    const far = { north: c > 0.1, south: c < -0.1, west: s > 0.1, east: s < -0.1 };
    for (const wall of highWalls) wall.visible = far[wall.userData.side];
    for (const wall of lowWalls) wall.visible = !far[wall.userData.side];
    const axis = Math.abs(c) >= Math.abs(s) ? "x" : "z";
    for (const sign of signArms) sign.arm.visible = sign.axis === axis;
  }
  const listeners = [];
  const following = () => !!walk && !walk.free;
  function draw() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    if (width !== canvas.clientWidth || height !== canvas.clientHeight || density !== ratio()) {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      density = ratio();
      renderer.setPixelRatio(density);
      renderer.setSize(width, height, false);
    }
    if (following()) {
      // The walking person stays a little below the middle, which leaves room for a bubble above the head.
      const k = walk.follow, lift = width < 600 ? 2.8 : 1.2;
      place([want[0] + (walk.x - want[0]) * k, want[1] + (walk.z - lift - want[1]) * k], zoom * (1 + k * 0.45 + walk.close * 0.5));
    } else {
      place(want, zoom);
      ({ target: want, zoom } = fit);
    }
    if (!shadowReady) renderer.shadowMap.needsUpdate = shadowReady = true;
    renderer.render(scene, camera);
    for (const listener of listeners) listener();
  }
  // Moving the view during a walk takes the camera over from the walking person until the walk ends.
  function takeOver() {
    if (!following()) return;
    walk.free = true;
    ({ target: want, zoom } = fit);
  }
  function project([x, y, z]) {
    const v = new K.Vector3(x, y, z).project(camera);
    return { x: ((1 + v.x) * width) / 2, y: ((1 - v.y) * height) / 2, inside: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 };
  }
  const ray = new K.Raycaster();
  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera({ x: ((clientX - r.left) / width) * 2 - 1, y: 1 - ((clientY - r.top) / height) * 2 }, camera);
    const hit = ray.intersectObjects(pickable.filter(({ userData: { within } }) => !within || within.visible), false)[0]?.object.userData;
    return hit ? { zone: hit.zone, role: hit.role } : null;
  }
  // Offset on the screen → offset on the floor in metres.
  function onFloor(dx, dy, scale = fit.scale) {
    const s = Math.sin(azimuth), c = Math.cos(azimuth), deep = dy / Math.sin(pitch());
    return [(dx * c + deep * s) / scale, (-dx * s + deep * c) / scale];
  }
  function fromMiddle(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    return [clientX - r.left - width / 2, clientY - r.top - height / 2];
  }
  function rest() {
    if (walk) {
      pose(walk, 0);
      if (walk.actor !== "lead") {
        rigs[walk.actor].walker.visible = false;
        seated[walk.actor].person.visible = true;
      }
      walk = null;
      shadowReady = false;
    }
    pose(atDesk, 0);
    draw();
  }
  yield;

  // The first frame would wait for every shader and texture at once. So: start all of them, wait without blocking until
  // the GPU has finished, then draw the objects in small groups on a tiny canvas, which uploads their shapes.
  yield* gpuDone();
  [width, height] = [canvas.clientWidth || 1280, canvas.clientHeight || 720]; // No size while the list is open.
  renderer.setSize(64, 64, false);
  place(CENTER, 0);
  renderer.compile(scene, camera);
  yield;
  while (!renderer.info.programs.every((program) => program.isReady())) yield soon();
  const maps = new Set();
  scene.traverse(({ material }) => material?.map && maps.add(material.map));
  for (const map of maps) renderer.initTexture(map);
  yield* gpuDone();
  const hidden = scene.children.filter((child) => child.visible && !child.isLight);
  for (const child of hidden) child.visible = false;
  function drawMore(count, shadow = false) {
    for (const child of hidden.splice(0, count)) child.visible = true;
    renderer.shadowMap.needsUpdate = shadow;
    renderer.render(scene, camera);
  }
  // One alone first, then again with the shader for shadows, which is only compiled when it is used.
  drawMore(1);
  yield;
  drawMore(0, true);
  yield* gpuDone();
  for (let count = 1; hidden.length; ) {
    const startedAt = performance.now();
    drawMore(count);
    yield;
    // Without a GPU every frame is slow however little it shows, so the rest comes in one.
    count = performance.now() - startedAt > 100 ? hidden.length : 12;
  }
  yield* gpuDone();
  // The first draw() sets the real size and shadows, because no density has been set yet.

  new ResizeObserver(() => {
    if (width !== canvas.clientWidth || height !== canvas.clientHeight) draw();
  }).observe(canvas);
  return {
    draw, project, pick, rest,
    onDraw: (listener) => listeners.push(listener),
    get walk() { return walk; },
    get following() { return following(); },
    get view() { return fit && { zoom: fit.zoom, min: fit.minZoom, max: fit.maxZoom, target: fit.target, azimuth }; },
    floorAt(clientX, clientY) {
      const [x, z] = onFloor(...fromMiddle(clientX, clientY));
      return [fit.target[0] + x, fit.target[1] + z];
    },
    // Top of the head of the person of a role, sitting or walking.
    headOf(role) {
      if (walk?.actor === role) return [walk.x, walk.top, walk.z];
      const [x, z] = seatOf(role);
      return [x, 1.62, z];
    },
    handoff({ actor, recipient }) {
      rest();
      walkingRig(actor);
      walk = planWalk(actor, recipient);
      if (actor !== "lead") {
        rigs[actor].walker.visible = true;
        seated[actor].person.visible = false;
      }
      shadowReady = false;
      return walk.duration;
    },
    step(ms) {
      pose(walk, ms);
      draw();
    },
    // select and focus only prepare the change; the caller draws once after both.
    // The board of the selected zone turns blue and glows, so a shadow does not dim it. The ring marks a person.
    select(zone, role) {
      ring.visible = !!role;
      if (role) {
        const [x, z] = seatOf(role);
        ring.position.set(x, 0.05, z);
      }
      for (const { zone: own, face: { material }, on, off } of signFaces) {
        material.map = own === zone ? on : off;
        material.emissive.setHex(own === zone ? 0x2563eb : 0);
        material.emissiveIntensity = own === zone ? 0.55 : 0;
      }
    },
    // The board face turned most to the camera: its box on screen and the real letter size in pixels.
    signBox(zone) {
      const p = pitch(), toCamera = new K.Vector3(Math.sin(azimuth) * Math.cos(p), Math.sin(p), Math.cos(azimuth) * Math.cos(p));
      let best, facing = -1;
      for (const sign of signFaces) {
        if (sign.zone !== zone || !sign.arm.visible) continue;
        sign.face.updateWorldMatrix(true, false);
        const d = new K.Vector3(0, 0, 1).transformDirection(sign.face.matrixWorld).dot(toCamera);
        if (d > facing + 1e-3) [facing, best] = [d, sign];
      }
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => project(new K.Vector3((a * best.w) / 2, (b * best.h) / 2, 0).applyMatrix4(best.face.matrixWorld).toArray()));
      const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
      return { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys), font: best.em * fit.scale };
    },
    pan(dx, dy) {
      takeOver();
      const [x, z] = onFloor(dx, dy);
      want = [want[0] - x, want[1] - z];
      draw();
    },
    // Keeps the floor under the pointer in place. In a pinch the floor between the fingers follows from (fromX, fromY).
    zoomAt(factor, clientX, clientY, fromX = clientX, fromY = clientY) {
      takeOver();
      const held = onFloor(...fromMiddle(fromX, fromY)), next = fitted(want, zoom * factor);
      if (Math.abs(next.zoom - zoom) < 1e-6 && fromX === clientX && fromY === clientY) return;
      zoom = next.zoom;
      const moved = onFloor(...fromMiddle(clientX, clientY), next.scale);
      want = [want[0] + held[0] - moved[0], want[1] + held[1] - moved[1]];
      draw();
    },
    zoomBy(direction) {
      takeOver();
      zoom *= direction > 0 ? 1.25 : 0.8;
      draw();
    },
    rotate(direction) {
      takeOver();
      azimuth += (direction * pi) / 2;
      shadowReady = false; // Other walls and boards become visible.
      draw();
    },
    focus(id) {
      takeOver();
      if (id) {
        want = zones.find((zone) => zone.id === id).focus;
        zoom = width < 600 ? 1.25 : 1.7;
      } else {
        [azimuth, zoom, want] = [AZIMUTH, 1, CENTER];
        shadowReady = false;
      }
    },
  };
}
