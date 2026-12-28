/**
 * Đường phố và xe cộ CHUYỂN ĐỘNG quanh công trình, cho trình xem Three.js (r160).
 *
 *   const gt = dungGiaoThong({ hop: {x0,x1,z0,z1}, may: [x,y,z], gioi_han_truoc,
 *                              duong, hat_giong });
 *   canh.add(gt.nhom);                 // toạ độ glTF, mét, Y hướng lên
 *   gt.capNhat(dt_giay);               // gọi mỗi khung hình rồi vẽ lại cảnh
 *   gt.huy();                          // trả lại bộ nhớ
 *
 * `chan` (tuỳ chọn, đi với `duong`): [{x0,x1,z0,z1}] chỗ đường bị cắt; mặc định là `hop`.
 * `duong` (tuỳ chọn): [{diem: [[x,z], ...], rong, mot_chieu}] — dùng thay cho
 * khu phố mặc định (đường chính trước nhà + đường bên + đường sau).
 *
 * Mọi hình khối và vân bề mặt đều sinh bằng mã, không tải thêm tệp nào.
 * Ánh phản chiếu trên sơn, kính lấy từ `scene.environment` của trình xem.
 *
 * Bóng đổ: nếu trình xem để `renderer.shadowMap.autoUpdate = false` thì xe đang
 * chạy KHÔNG đổ bóng thật (tránh bóng "đóng băng" một chỗ), chỉ có vệt bóng
 * mềm dưới gầm; vật đứng yên vẫn đổ bóng như thường. Muốn xe đổ bóng thật thì
 * bật autoUpdate (hoặc đặt nhom.userData.bong_dong = true).
 */

import * as THREE from "three";
import { bongDen, vetDen } from "./den-dem.js";

/* Cao độ các lớp mặt đất. Cỏ của trình xem ở 0.014, nền lát ở 0.012. */
const Y_DUONG = 0.03;       // mặt nhựa
const Y_VACH = 0.037;       // vạch sơn
const Y_BONG = 0.043;       // vệt bóng mềm dưới xe
const Y_HE = 0.16;          // mặt vỉa hè
const Y_BO = 0.175;         // mặt bó vỉa

const G = 9.81;
const BUOC = 1 / 60;        // bước mô phỏng cố định (giây)
const UP = new THREE.Vector3(0, 1, 0);

/* ═══════════════════════ Số ngẫu nhiên có hạt giống ═══════════════════════ */

function taoNgauNhien(hat) {
  let a = (Math.floor(hat) >>> 0) || 1;
  const r = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.khoang = (lo, hi) => lo + (hi - lo) * r();
  r.chon = ds => ds[Math.floor(r() * ds.length)];
  r.theoTrong = ds => {                       // [[giá trị, trọng số], ...]
    let tong = 0;
    for (const [, w] of ds) tong += w;
    let x = r() * tong;
    for (const [v, w] of ds) if ((x -= w) <= 0) return v;
    return ds[ds.length - 1][0];
  };
  return r;
}

const kep = (x, a, b) => (x < a ? a : x > b ? b : x);
const pha = (a, b, t) => a + (b - a) * t;

/* ═════════════════════════════ Gom hình khối ══════════════════════════════ */

/* "Vật liệu" theo đỉnh: màu, mặt nạ tô màu riêng từng xe (1, 2, 3), độ nhám,
 * độ kim loại, lớp sơn bóng (clearcoat), phát sáng. Một lưới, một draw call. */
function vat(mau, { mn = 0, ro = 0.5, kl = 0, cc = 0, em = 0 } = {}) {
  const c = new THREE.Color(mau);
  return { r: c.r, g: c.g, b: c.b, mn, ro, kl, cc, em };
}

const V = {
  son: vat("#ffffff", { mn: 1, ro: 0.24, kl: 0.55, cc: 1 }),    // sơn thân xe
  son2: vat("#ffffff", { mn: 2, ro: 0.82 }),                    // áo
  son3: vat("#ffffff", { mn: 3, ro: 0.22, kl: 0.2, cc: 1 }),    // mũ bảo hiểm
  kinh: vat("#32475c", { ro: 0.03, kl: 0.9, cc: 1 }),          // kính phủ phim, vẫn soi được trời
  den: vat("#17191d", { ro: 0.55 }),
  den_bong: vat("#0c0d10", { ro: 0.18, kl: 0.3, cc: 1 }),
  lop: vat("#141516", { ro: 0.92 }),
  mam: vat("#e3e7ec", { ro: 0.28, kl: 0.82, em: 0.02 }),
  mam_toi: vat("#62676f", { ro: 0.35, kl: 0.85 }),
  crom: vat("#d6dade", { ro: 0.14, kl: 1 }),
  den_pha: vat("#f2f6ff", { ro: 0.08, kl: 0.35, cc: 1, em: 0.3 }),
  den_hau: vat("#b80f14", { ro: 0.16, kl: 0.15, cc: 1, em: 0.55 }),
  xi_nhan: vat("#e98a12", { ro: 0.2, cc: 1, em: 0.25 }),
  bien: vat("#e6e9ec", { ro: 0.45 }),
  chu_den: vat("#ffb21c", { ro: 0.4, em: 1.1 }),
  da: vat("#c58a66", { ro: 0.7 }),
  toc: vat("#1b1412", { ro: 0.6 }),
  quan: vat("#232a3a", { ro: 0.85 }),
  quan2: vat("#3a3733", { ro: 0.85 }),
  giay: vat("#1c1a1a", { ro: 0.55 }),
  non_la: vat("#d9c58f", { ro: 0.75 }),
  cot: vat("#a4abb2", { ro: 0.4, kl: 0.75 }),            // thép mạ kẽm
  den_duong: vat("#fff1cf", { ro: 0.2, em: 0.45 }),
};

class Khoi {
  constructor() { this.p = []; this.n = []; this.c = []; this.vl = []; this.em = []; }

  dinh(px, py, pz, nx, ny, nz, v) {
    this.p.push(px, py, pz);
    this.n.push(nx, ny, nz);
    this.c.push(v.r, v.g, v.b);
    this.vl.push(v.mn, v.ro, v.kl, v.cc);
    this.em.push(v.em);
  }

  /** Thêm một hình Three.js (đã có pháp tuyến), biến đổi bởi ma trận m. */
  hinh(geo, v, m) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (m) g.applyMatrix4(m);
    const P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++)
      this.dinh(P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), v);
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  }

  /** Lưới tam giác thô [[a,b,c,vat]]: tự làm mượt pháp tuyến, giữ cạnh sắc. */
  luoi(tam, goc = 42) {
    const nguong = Math.cos(goc * Math.PI / 180);
    const khoa = q => `${Math.round(q[0] * 2000)},${Math.round(q[1] * 2000)},${Math.round(q[2] * 2000)}`;
    const nhom = new Map(), phap = [];
    for (const t of tam) {
      const [a, b, c] = t;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      const f = l < 1e-9 ? null : { x: nx, y: ny, z: nz, ux: nx / l, uy: ny / l, uz: nz / l };
      phap.push(f);
      if (f) for (let k = 0; k < 3; k++) {
        const s = khoa(t[k]);
        if (!nhom.has(s)) nhom.set(s, []);
        nhom.get(s).push(f);
      }
    }
    tam.forEach((t, i) => {
      const f = phap[i];
      if (!f) return;
      for (let k = 0; k < 3; k++) {
        let x = 0, y = 0, z = 0;
        for (const g of nhom.get(khoa(t[k])))
          if (g.ux * f.ux + g.uy * f.uy + g.uz * f.uz > nguong) { x += g.x; y += g.y; z += g.z; }
        const l = Math.hypot(x, y, z) || 1;
        this.dinh(t[k][0], t[k][1], t[k][2], x / l, y / l, z / l, t[3]);
      }
    });
    return this;
  }

  xong() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("aVl", new THREE.Float32BufferAttribute(this.vl, 4));
    g.setAttribute("aEm", new THREE.Float32BufferAttribute(this.em, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const M4 = () => new THREE.Matrix4();

function hop(K, v, x, y, z, sx, sy, sz, rz = 0, ry = 0, rx = 0) {
  const m = M4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
  return K.hinh(new THREE.BoxGeometry(sx, sy, sz), v, m);
}

/** Thanh tròn thuôn từ p1 (bán kính r1) tới p2 (r2); sx, sz bóp tiết diện. */
function tru(K, v, p1, p2, r1, r2 = r1, canh = 8, sx = 1, sz = 1) {
  const a = new THREE.Vector3(...p1), b = new THREE.Vector3(...p2);
  const d = b.clone().sub(a), l = d.length();
  const geo = new THREE.CylinderGeometry(r2, r1, l, canh, 1, false);
  geo.scale(sx, 1, sz);
  const m = M4().makeRotationFromQuaternion(
    new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  m.setPosition(a.add(b).multiplyScalar(0.5));
  return K.hinh(geo, v, m);
}

function cau(K, v, c, rx, ry = rx, rz = rx, ngang = 10, doc = 7, phi = Math.PI, m0 = null) {
  const geo = new THREE.SphereGeometry(1, ngang, doc, 0, Math.PI * 2, 0, phi);
  geo.scale(rx, ry, rz);
  if (m0) geo.applyMatrix4(m0);
  return K.hinh(geo, v, M4().makeTranslation(...c));
}

/** Bọc các tiết diện bầu dục dọc trục x: [{x, y, ry, rz}], bịt hai đầu. */
function bocBauDuc(K, v, tram, canh = 10) {
  const vong = tram.map(t => Array.from({ length: canh }, (_, j) => {
    const a = j / canh * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    // Siêu elip: tiết diện vuông bo, giống ốp nhựa xe máy hơn hình tròn.
    return [t.x, t.y + Math.sign(c) * Math.pow(Math.abs(c), 0.7) * t.ry,
            Math.sign(s) * Math.pow(Math.abs(s), 0.7) * t.rz];
  }));
  const tam = [];
  for (let i = 0; i + 1 < vong.length; i++)
    for (let j = 0; j < canh; j++) {
      const k = (j + 1) % canh;
      const A = vong[i][j], B = vong[i + 1][j], C = vong[i + 1][k], D = vong[i][k];
      tam.push([A, C, B, v], [A, D, C, v]);
    }
  for (const [i, chieu] of [[0, 1], [vong.length - 1, -1]]) {
    const t = tram[i], o = [t.x, t.y, 0];
    for (let j = 0; j < canh; j++) {
      const A = vong[i][j], B = vong[i][(j + 1) % canh];
      tam.push(chieu > 0 ? [o, B, A, v] : [o, A, B, v]);
    }
  }
  return K.luoi(tam, 55);
}

/* Hàm tuyến tính từng khúc qua các điểm [x, y]. */
function khuc(diem) {
  const d = [...diem].sort((a, b) => a[0] - b[0]);
  return x => {
    if (x <= d[0][0]) return d[0][1];
    for (let i = 1; i < d.length; i++)
      if (x <= d[i][0])
        return pha(d[i - 1][1], d[i][1], (x - d[i - 1][0]) / (d[i][0] - d[i - 1][0] || 1));
    return d[d.length - 1][1];
  };
}

/* Như ``khuc`` nhưng uốn mượt (Hermite đơn điệu): không gãy góc, không vọt quá điểm mốc. */
function khucMuot(diem) {
  const d = [...diem].sort((a, b) => a[0] - b[0]).filter((p, i, a) => i === 0 || p[0] - a[i - 1][0] > 1e-4);
  const h = [], doc = [];
  for (let i = 0; i + 1 < d.length; i++) {
    h.push(d[i + 1][0] - d[i][0]);
    doc.push((d[i + 1][1] - d[i][1]) / h[i]);
  }
  const m = d.map((_, i) => (i === 0 ? doc[0] : i === d.length - 1 ? doc[i - 1]
    : doc[i - 1] * doc[i] <= 0 ? 0 : 2 / (1 / doc[i - 1] + 1 / doc[i])));
  return x => {
    if (x <= d[0][0]) return d[0][1];
    if (x >= d[d.length - 1][0]) return d[d.length - 1][1];
    let i = 0;
    while (x > d[i + 1][0]) i++;
    const t = (x - d[i][0]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * d[i][1] + (t3 - 2 * t2 + t) * h[i] * m[i]
         + (3 * t2 - 2 * t3) * d[i + 1][1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

/* Chia đôi mỗi đoạn của nửa tiết diện theo đường cong; điểm trong ``gay`` giữ cạnh sắc. */
function chiaDoi(diem, gay) {
  const ra = [], n = diem.length - 1;
  for (let j = 0; j < n; j++) {
    const p1 = diem[j], p2 = diem[j + 1];
    const p0 = gay.has(j) || j === 0 ? p1 : diem[j - 1];
    const p3 = gay.has(j + 1) ? p2 : j + 2 <= n ? diem[j + 2] : [-p1[0], p1[1]];   // soi qua tim xe
    ra.push(p1, [0, 1].map(k => (-p0[k] + 9 * p1[k] + 9 * p2[k] - p3[k]) / 16));
  }
  ra.push(diem[n]);
  return ra;
}

/**
 * Bọc thân xe từ các vòng tiết diện (nửa phải 9 điểm, soi gương sang trái).
 * trams: [{x, diem: [[z,y] x9]}] theo x tăng dần; vatCua(i, j) cho vật liệu.
 */
function bocThan(K, trams, vatCua, vatDau, vatDuoi) {
  const tam = [], so = trams[0].diem.length - 1;
  const P = (i, j, s) => [trams[i].x, trams[i].diem[j][1], trams[i].diem[j][0] * s];
  for (let i = 0; i + 1 < trams.length; i++)
    for (let j = 0; j < so; j++) {
      const v = vatCua(i, j);
      for (const s of [1, -1]) {
        const A = P(i, j, s), B = P(i + 1, j, s), C = P(i + 1, j + 1, s), D = P(i, j + 1, s);
        if (s > 0) tam.push([A, B, C, v], [A, C, D, v]);
        else tam.push([A, C, B, v], [A, D, C, v]);
      }
    }
  const n = trams.length - 1;
  for (const [i, truoc, v] of [[n, true, vatDau], [0, false, vatDuoi]]) {
    const d = trams[i].diem;
    const O = [trams[i].x, (d[0][1] + d[so][1]) / 2, 0];
    for (let j = 0; j < so; j++)
      for (const s of [1, -1]) {
        const A = P(i, j, s), B = P(i, j + 1, s);
        tam.push((s > 0) === truoc ? [O, B, A, v] : [O, A, B, v]);
      }
  }
  return K.luoi(tam, 40);
}

/* ═════════════════════════════════ Ô tô ═══════════════════════════════════ */

/* x = đầu xe, y = lên, z = bên phải. Kích thước bằng mét. */
const OTO = {
  sedan: { L: 4.55, W: 1.8, truc: 2.68, r: 0.32, gam: 0.2, vaiSau: 1.02, vai: 0.93, capo: 0.93,
           mui: 0.75, noc: 1.46, xr0: -1.5, xr1: -0.72, xk1: 0.3, xk0: 1.14, cot: [-0.18] },
  hatch: { L: 3.95, W: 1.74, truc: 2.5, r: 0.3, gam: 0.19, vaiSau: 1.0, vai: 0.92, capo: 0.9,
           mui: 0.72, noc: 1.52, xr0: -1.89, xr1: -1.52, xk1: 0.28, xk0: 1.05, cot: [-0.25, -1.15] },
  suv:   { L: 4.62, W: 1.88, truc: 2.76, r: 0.36, gam: 0.26, vaiSau: 1.16, vai: 1.09, capo: 1.08,
           mui: 0.9, noc: 1.76, xr0: -2.23, xr1: -1.9, xk1: 0.3, xk0: 1.08, cot: [-0.22, -1.22],
           gia_noc: true, op: true },
  mpv:   { L: 4.72, W: 1.83, truc: 2.76, r: 0.34, gam: 0.22, vaiSau: 1.1, vai: 1.01, capo: 0.99,
           mui: 0.8, noc: 1.79, xr0: -2.3, xr1: -2.02, xk1: 0.55, xk0: 1.5, cot: [-0.05, -1.2],
           gia_noc: true },
  pickup:{ L: 5.2, W: 1.85, truc: 3.1, r: 0.38, gam: 0.28, vaiSau: 1.12, vai: 1.09, capo: 1.07,
           mui: 0.9, noc: 1.82, xr0: -0.55, xr1: -0.36, xk1: 0.66, xk0: 1.42, cot: [0.12],
           thung: true, op: true },
};
OTO.taxi = { ...OTO.sedan, taxi: true };

function taoOto(t) {
  const K = new Khoi();
  const { L, W, truc, r, gam, vaiSau, vai, capo, mui, noc, xr0, xr1, xk1, xk0 } = t;
  const xb = [truc / 2, -truc / 2];                       // tâm bánh
  const rv = r + 0.06;                                    // bán kính hốc bánh
  const duoi = -L / 2, dau = L / 2;

  const yv = khucMuot([[duoi, vaiSau - 0.14], [duoi + 0.025, vaiSau - 0.07], [duoi + 0.07, vaiSau - 0.02], [duoi + 0.2, vaiSau],
                   [Math.max(xr0, duoi + 0.22), vaiSau], [0, vai], [xk0, capo],
                   [dau - 0.45, mui + 0.09], [dau - 0.1, mui + 0.005], [dau - 0.025, mui - 0.05], [dau, mui - 0.11]]);
  const mui_xe = khucMuot([[xr0, yv(xr0) + 0.045], [xr1, noc - 0.05], [(xr1 + xk1) / 2, noc],
                       [xk1, noc - 0.055], [xk0, yv(xk0) + 0.045]]);
  const yr = x => (x > xr0 && x < xk0 ? Math.max(mui_xe(x), yv(x) + 0.045) : yv(x) + 0.045);
  const w_ = khucMuot([[duoi, 0.8], [duoi + 0.025, 0.87], [duoi + 0.09, 0.93], [duoi + 0.45, 0.985], [-0.2, 1],
                               [dau - 0.9, 0.985], [dau - 0.3, 0.94], [dau - 0.07, 0.88],
                               [dau - 0.025, 0.83], [dau, 0.75]]);
  const w = x => W / 2 * w_(x);
  const yb = x => {
    let y = gam + (x > dau - 0.22 || x < duoi + 0.22 ? 0.07 : 0);
    for (const c of xb) {
      const d = Math.abs(x - c);
      if (d < rv) y = Math.max(y, r + Math.sqrt(rv * rv - d * d) - 0.01);
    }
    return Math.min(y, yv(x) - 0.12);
  };

  let xs = [duoi, duoi + 0.07, duoi + 0.22, xr0, (xr0 + xr1) / 2, xr1, (xr1 + xk1) / 2, xk1,
            (xk1 + xk0) / 2, xk0, dau - 0.45, dau - 0.22, dau - 0.07, dau];
  for (const c of t.cot) xs.push(c - 0.045, c + 0.045);
  xs.push(xr1 + 0.11, dau - 0.025, duoi + 0.025);
  for (let x = duoi; x < dau; x += 0.17) xs.push(x);         // đủ lát để mui và capô cong đều
  for (const c of xb) {
    for (let k = 0; k <= 8; k++) xs.push(c + Math.cos(Math.PI * k / 8) * rv);
    xs.push(c - rv - 0.02, c + rv + 0.02);
  }
  xs = xs.filter(x => x >= duoi && x <= dau).sort((a, b) => a - b)
    .filter((x, i, a) => i === 0 || x - a[i - 1] > 0.018);
  xs[xs.length - 1] = dau;

  const trams = xs.map(x => {
    const a = yb(x), s = yv(x), m = yr(x), n = w(x), h = m - s;
    const k = kep((h - 0.045) / 0.3, 0, 1);                // mức "là khoang kính"
    const y5 = s + 0.012 + 0.018 * k;
    const g1 = n * 0.865 - Math.max(0, h - 0.045) * 0.17;
    const y6 = Math.max(y5 + 0.004, m - (0.008 + 0.062 * k));
    const vom = Math.max(...xb.map(c => kep((rv + 0.14 - Math.abs(x - c)) / 0.14, 0, 1)));  // 1 = trên hốc bánh
    const hong = Math.max(gam + (s - gam) * 0.56, a + (s - a) * 0.25);
    return { x, diem: [[0, a], [n * (0.82 + 0.145 * vom), a], [n * (0.975 + 0.02 * vom), a + 0.085 - 0.05 * vom],
                       [n, hong],
                       [n * 0.958, s], [n * 0.905, y5], [g1, y6],
                       [g1 * 0.9, Math.max(y6 + 0.002, m - 0.002 - 0.012 * k)], [0, m + 0.012]] };
  });

  const loai = xs.slice(0, -1).map((x, i) => {
    const xm = (x + xs[i + 1]) / 2;
    if (xm > xk1 && xm < xk0) return "kinh_truoc";
    if (xm > xr0 && xm < xr1) return "kinh_sau";
    if (xm >= xr1 && xm <= xk1) {
      if (xm < xr1 + 0.11) return "cot_son";                  // trụ sau cùng
      const c = t.cot.find(c => Math.abs(xm - c) < 0.05);
      return c === undefined ? "khoang" : c < -0.9 ? "cot_son" : "cot";
    }
    return "than";
  });

  const bo = trams.map(({ x, diem }) => ({ x, diem: chiaDoi(diem, new Set([1, 4])) }));
  bocThan(K, bo, (i, j2) => {
    const l = loai[i], j = j2 >> 1;
    if (j === 0) return V.den;
    if (j === 1) return t.op || Math.abs((xs[i] + xs[i + 1]) / 2) > L / 2 - 0.3 ? V.den : V.son;
    if (j === 4) return l === "than" ? V.son : V.den;
    if (j === 5) return l === "khoang" || l === "kinh_truoc" || (l === "kinh_sau" && !t.thung)
      ? V.kinh : l === "cot" ? V.den : V.son;
    if (j === 7) return l === "kinh_truoc" || l === "kinh_sau" ? V.kinh : V.son;
    return V.son;
  }, V.son, V.son);

  /* Viền crôm chân kính, cột kính trước, đường ghép cửa, ốp sườn và vòm bánh */
  for (const s of [1, -1]) {
    const vien = [xr0 + 0.05];
    for (let x = xr0 + 0.55; x < xk0 - 0.3; x += 0.5) vien.push(x);
    vien.push(xk0 - 0.04);
    for (let i = 0; i + 1 < vien.length; i++)
      tru(K, V.crom, [vien[i], yv(vien[i]) + 0.018, s * w(vien[i]) * 0.945],
        [vien[i + 1], yv(vien[i + 1]) + 0.018, s * w(vien[i + 1]) * 0.945], 0.011, 0.011, 5);
    tru(K, V.den_bong, [xk0 - 0.03, yv(xk0) + 0.05, s * w(xk0) * 0.885],
      [xk1 + 0.02, noc - 0.085, s * (w(xk1) * 0.865 - (noc - 0.1 - yv(xk1)) * 0.17)], 0.028, 0.026, 6);
    const cua = [xk0 - 0.2, ...t.cot.map(c => c - 0.01), Math.max(xr0 + 0.12, t.cot[t.cot.length - 1] - 0.85)];
    for (const x of cua)
      if (x > xr0 && !xb.some(c => Math.abs(x - c) < rv))
        hop(K, V.den, x, (yv(x) + gam + 0.14) / 2, s * (w(x) + 0.001), 0.011, yv(x) - gam - 0.18, 0.004);
    hop(K, V.den_bong, 0, gam + 0.1, s * (w(0) - 0.012), truc - rv * 2, 0.085, 0.05);
    for (const c of xb)
      K.hinh(new THREE.TorusGeometry(rv - 0.005, t.op ? 0.045 : 0.022, 5, 18, Math.PI), V.den,
        M4().makeTranslation(c, r, s * (w(c) - 0.02)));
    tru(K, V.crom, [duoi + 0.14, gam + 0.09, s * W * 0.27], [duoi - 0.02, gam + 0.09, s * W * 0.27], 0.045, 0.045, 10);
  }
  hop(K, V.den_hau, duoi + 0.004, vaiSau - 0.135, 0, 0.02, 0.028, W * 0.5);        // dải đèn hậu
  if (!t.taxi) hop(K, V.son, xr1 + 0.22, noc + 0.028, 0, 0.2, 0.065, 0.028, -0.28);  // vây ăng-ten

  /* Mặt trước */
  hop(K, V.den_bong, dau - 0.006, mui - 0.2, 0, 0.03, 0.15, W * 0.36);        // lưới tản nhiệt
  for (const y of [mui - 0.14, mui - 0.195]) hop(K, V.crom, dau + 0.012, y, 0, 0.012, 0.016, W * 0.34);
  hop(K, V.den, dau - 0.012, gam + 0.14, 0, 0.05, 0.12, W * 0.62);             // hốc gió dưới
  hop(K, V.bien, dau + 0.022, gam + 0.27, 0, 0.012, 0.105, 0.34);              // biển số
  for (const s of [1, -1]) {
    /* Đèn pha dẹt ôm theo góc đầu xe: nửa trên mặt trước, nửa vuốt ra hông */
    const zg_ = s * (w(dau) - 0.12), zc = s * (w(dau) + 0.035), goc = -s * 0.45;    // đầu ngoài vuốt về sau
    hop(K, V.den_bong, dau - 0.008, mui - 0.145, zg_, 0.03, 0.09, 0.22, 0, -s * 0.08);
    hop(K, V.den_bong, dau - 0.032, mui - 0.145, zc, 0.045, 0.085, 0.13, 0, goc);
    hop(K, V.den_pha, dau + 0.008, mui - 0.15, zg_, 0.012, 0.048, 0.14, 0, -s * 0.08);
    hop(K, V.den_pha, dau + 0.008, mui - 0.108, zg_, 0.012, 0.016, 0.22, 0, -s * 0.08);   // đèn ban ngày
    hop(K, V.den_pha, dau - 0.007, mui - 0.108, zc, 0.012, 0.016, 0.125, 0, goc);
    hop(K, V.xi_nhan, dau - 0.008, mui - 0.162, zc, 0.012, 0.038, 0.06, 0, goc);
    hop(K, V.crom, dau + 0.004, mui - 0.212, zg_, 0.012, 0.012, 0.2, 0, -s * 0.08);
    hop(K, V.den_hau, duoi + 0.03, vaiSau - 0.18, s * W * 0.315, 0.09, 0.12, 0.25, 0, s * 0.2);
    /* Gương chiếu hậu */
    const xg = xk0 - 0.14, yg = yv(xg) + 0.09, zg = w(xg);
    cau(K, V.son, [xg, yg + 0.01, s * (zg + 0.1)], 0.072, 0.064, 0.11, 10, 7);
    hop(K, V.kinh, xg - 0.062, yg + 0.01, s * (zg + 0.1), 0.02, 0.082, 0.15);
    hop(K, V.den, xg + 0.01, yg - 0.05, s * (zg - 0.01), 0.07, 0.03, 0.08);
    /* Tay nắm cửa */
    for (const x of [t.cot[0] + 0.14, t.cot[0] - 0.72])
      if (x > xr0) hop(K, V.crom, x, yv(x) - 0.1, s * (w(x) * 0.985), 0.16, 0.028, 0.012);
    if (t.gia_noc) {                                        // thanh nóc bám theo đường mui
      const doan = [0, 1, 2, 3, 4].map(i => xr1 + 0.16 + (xk1 - xr1 - 0.34) * i / 4);
      for (let i = 0; i < 4; i++)
        tru(K, V.den, [doan[i], mui_xe(doan[i]) + 0.008, s * W * 0.3],
          [doan[i + 1], mui_xe(doan[i + 1]) + 0.008, s * W * 0.3], 0.022, 0.022, 6);
    }
  }
  hop(K, V.bien, duoi - 0.01, vaiSau - 0.31, 0, 0.012, 0.105, 0.34);
  hop(K, V.den, duoi + 0.012, gam + 0.14, 0, 0.05, 0.11, W * 0.64);
  /* Gầm và hốc bánh tối để không nhìn xuyên qua xe */
  hop(K, V.den, 0, gam + 0.07, 0, truc - rv * 2, 0.14, W * 0.82);
  for (const c of xb) hop(K, V.den, c, r + 0.05, 0, rv * 1.6, rv * 1.25, W - 0.56);
  if (t.thung) {                                            // bán tải: nắp thùng + thanh thể thao
    hop(K, V.den, (duoi + xr0) / 2 - 0.02, vaiSau + 0.05, 0, xr0 - duoi - 0.16, 0.035, W * 0.84);
    for (const s of [1, -1]) tru(K, V.crom, [xr0 - 0.45, vaiSau + 0.04, s * W * 0.37], [xr0 - 0.12, noc - 0.2, s * W * 0.35], 0.035);
    tru(K, V.crom, [xr0 - 0.12, noc - 0.2, -W * 0.35], [xr0 - 0.12, noc - 0.2, W * 0.35], 0.035);
  }
  if (t.taxi) {
    hop(K, V.chu_den, -0.16, noc + 0.11, 0, 0.2, 0.13, 0.5);
    hop(K, V.den, -0.16, noc + 0.035, 0, 0.26, 0.035, 0.56);
  }
  return { geo: K.xong(), dai: L, rong: W, r, truc, zBanh: W / 2 - 0.15, rongLop: 0.22 };
}

/* Xe khách 16 chỗ: thân hộp, mũi ngắn, kính lái nghiêng, một dải kính hông. */
function taoXe16() {
  const K = new Khoi();
  const L = 5.8, W = 2.04, r = 0.36, rv = 0.44, xb = [1.92, -1.76], gam = 0.3;
  const duoi = -L / 2, dau = L / 2;
  const noc = khuc([[duoi, 2.34], [duoi + 0.1, 2.42], [duoi + 0.4, 2.46], [0.6, 2.46], [1.05, 2.4],
                    [1.3, 2.28], [2.2, 1.36], [2.3, 1.29], [2.72, 1.11], [2.86, 0.99], [dau, 0.86]]);
  const w = khuc([[duoi, 0.93], [duoi + 0.08, 0.98], [duoi + 0.3, 1], [1.7, 1], [2.35, 0.97],
                  [2.7, 0.91], [2.85, 0.84], [dau, 0.74]]);
  const cot = [[1.03, 0.07], [0.02, 0.045], [-0.9, 0.045], [-1.82, 0.045]];      // [vị trí, nửa bề rộng]
  const dau_kinh = -2.66, chan_lai = 2.2, dinh_lai = 1.3, het_hong = 1.96;
  let xs = [duoi, duoi + 0.04, duoi + 0.1, dau_kinh, duoi + 0.4, 0.6, 1.05, dinh_lai, 1.6, het_hong,
            chan_lai, 2.3, 2.5, 2.72, 2.86, dau];
  for (const [c, n] of cot) xs.push(c - n, c + n);
  for (const c of xb) {
    for (let k = 0; k <= 8; k++) xs.push(c + Math.cos(Math.PI * k / 8) * rv);
    xs.push(c - rv - 0.02, c + rv + 0.02);
  }
  xs = xs.filter(x => x >= duoi && x <= dau).sort((a, b) => a - b)
    .filter((x, i, a) => i === 0 || x - a[i - 1] > 0.018);
  xs[xs.length - 1] = dau;

  const trams = xs.map(x => {
    let a = gam + (x > dau - 0.2 || x < duoi + 0.15 ? 0.07 : 0);
    for (const c of xb) {
      const d = Math.abs(x - c);
      if (d < rv) a = Math.max(a, r + Math.sqrt(rv * rv - d * d) - 0.01);
    }
    const n = W / 2 * w(x), m = noc(x);
    const eo = Math.min(1.3, m - 0.08);                      // chân kính hông
    const tren = Math.max(eo + 0.03, Math.min(1.98, m - 0.05));   // mép trên kính hông
    return { x, diem: [[0, a], [n * 0.93, a], [n, a + 0.09], [n, Math.max(a + 0.13, 0.82)],
                       [n * 0.992, eo], [n * 0.984, eo + 0.03], [n * 0.95, tren],
                       [n * 0.875, Math.max(tren + 0.004, m - 0.08)], [0, m]] };
  });
  bocThan(K, trams, (i, j) => {
    const xm = (xs[i] + xs[i + 1]) / 2;
    if (j <= 1) return V.den;
    if (j === 5) {                                           // dải kính hông
      if (xm < dau_kinh || xm > het_hong) return V.son;
      return cot.some(([c, n]) => Math.abs(xm - c) < n) ? V.den : V.kinh;
    }
    if (j === 7 && xm > dinh_lai && xm < chan_lai) return V.kinh;      // kính lái
    return V.son;
  }, V.son, V.son);

  /* Mặt trước: lưới tản nhiệt, đèn, cản, biển số, cần gạt nước */
  hop(K, V.den_bong, dau - 0.004, 0.68, 0, 0.03, 0.2, W * 0.34);
  for (const y of [0.73, 0.68, 0.63]) hop(K, V.crom, dau + 0.014, y, 0, 0.012, 0.016, W * 0.31);
  hop(K, V.den, dau - 0.012, 0.47, 0, 0.06, 0.18, W * 0.72);
  hop(K, V.bien, dau + 0.024, 0.5, 0, 0.012, 0.11, 0.36);
  for (const s of [1, -1]) {
    const z = s * W * 0.29, zc = s * W * 0.375;
    hop(K, V.den_bong, dau - 0.008, 0.72, z, 0.03, 0.17, 0.2, 0, -s * 0.08);
    hop(K, V.den_bong, dau - 0.03, 0.72, zc, 0.045, 0.16, 0.1, 0, -s * 0.45);
    hop(K, V.den_pha, dau + 0.008, 0.74, z, 0.012, 0.08, 0.14, 0, -s * 0.08);
    hop(K, V.xi_nhan, dau - 0.006, 0.7, zc, 0.012, 0.08, 0.06, 0, -s * 0.45);
    tru(K, V.den, [chan_lai + 0.02, 1.37, s * 0.08], [chan_lai - 0.3, 1.68, s * 0.55], 0.012, 0.012, 5);
    /* Gương lớn trên tay đỡ */
    tru(K, V.den, [2.1, 1.36, s * (W / 2 - 0.02)], [2.18, 1.5, s * (W / 2 + 0.13)], 0.022, 0.022, 6);
    hop(K, V.den_bong, 2.18, 1.52, s * (W / 2 + 0.15), 0.1, 0.3, 0.13);
    hop(K, V.kinh, 2.126, 1.52, s * (W / 2 + 0.15), 0.012, 0.25, 0.1);
    /* Vòm bánh, bậc lên xuống, đèn hậu đứng */
    for (const c of xb)
      K.hinh(new THREE.TorusGeometry(rv - 0.004, 0.035, 5, 18, Math.PI), V.den,
        M4().makeTranslation(c, r, s * (W / 2 - 0.022)));
    hop(K, V.den, (xb[0] + xb[1]) / 2, gam + 0.07, s * (W / 2 - 0.01), xb[0] - xb[1] - rv * 2, 0.09, 0.05);
    hop(K, V.den_hau, duoi + 0.02, 1.02, s * W * 0.415, 0.07, 0.46, 0.11);
    /* Cửa lái và tay nắm */
    for (const x of [2.02, 1.03]) hop(K, V.den, x, 0.83, s * (W / 2 + 0.001), 0.012, 0.9, 0.004);
    hop(K, V.den_bong, 1.14, 1.15, s * (W / 2 + 0.006), 0.15, 0.035, 0.016);
  }
  /* Cửa trượt bên phải, ray cửa trượt phía sau */
  for (const x of [0.93, -0.12]) hop(K, V.den, x, 1.25, W / 2 - 0.004, 0.014, 1.66, 0.016);
  hop(K, V.den_bong, -0.02, 1.15, W / 2 + 0.008, 0.16, 0.04, 0.018);
  hop(K, V.den, -1.15, 1.2, W / 2 - 0.002, 1.9, 0.035, 0.012);
  /* Đuôi xe: kính sau, khe cửa, cản, biển số */
  hop(K, V.kinh, duoi - 0.004, 1.68, 0, 0.014, 0.56, W * 0.72);
  hop(K, V.son, duoi - 0.01, 1.68, 0, 0.012, 0.6, 0.05);
  hop(K, V.den, duoi - 0.002, 1.1, 0, 0.008, 1.3, 0.012);
  hop(K, V.den, duoi - 0.01, 0.46, 0, 0.08, 0.18, W * 0.86);
  hop(K, V.bien, duoi - 0.015, 0.78, -W * 0.2, 0.012, 0.11, 0.36);
  hop(K, V.den_hau, duoi - 0.006, 2.22, 0, 0.012, 0.05, 0.3);              // đèn phanh trên cao
  hop(K, V.son, -0.5, 2.49, 0, 1.2, 0.09, 1.05);                           // cục lạnh trên nóc
  /* Gầm và hốc bánh tối để không nhìn xuyên qua xe */
  hop(K, V.den, (xb[0] + xb[1]) / 2, gam + 0.08, 0, xb[0] - xb[1] - rv * 2, 0.16, W * 0.82);
  for (const c of xb) hop(K, V.den, c, r + 0.06, 0, rv * 1.6, rv * 1.25, W - 0.6);
  return { geo: K.xong(), dai: L, rong: W, r, truc: xb[0] - xb[1], lechTruc: (xb[0] + xb[1]) / 2,
           zBanh: W / 2 - 0.16, rongLop: 0.24 };
}

/* Bánh xe: trục theo z, bán kính chuẩn = 1 đơn vị r0. */
function taoBanhOto() {
  const K = new Khoi();
  const r = 0.32, h = 0.11;
  const lop = new THREE.LatheGeometry([
    [r * 0.68, -h * 0.9], [r * 0.82, -h], [r * 0.95, -h * 0.86], [r, -h * 0.5], [r, h * 0.5],
    [r * 0.95, h * 0.86], [r * 0.82, h], [r * 0.68, h * 0.9]].map(p => new THREE.Vector2(...p)), 24);
  K.hinh(lop, V.lop, M4().makeRotationX(Math.PI / 2));
  for (const s of [1, -1]) {
    const z = s * h * 0.62, quay = M4().makeRotationY(s > 0 ? 0 : Math.PI);
    K.hinh(new THREE.CircleGeometry(r * 0.69, 24), V.den, M4().makeTranslation(0, 0, z).multiply(quay));
    K.hinh(new THREE.RingGeometry(r * 0.2, r * 0.5, 20), V.mam_toi,       // đĩa phanh
      M4().makeTranslation(0, 0, s * h * 0.68).multiply(quay));
    K.hinh(new THREE.RingGeometry(r * 0.6, r * 0.7, 24), V.mam,           // vành ngoài
      M4().makeTranslation(0, 0, s * h * 0.99).multiply(quay));
    for (let i = 0; i < 10; i++) {
      const a = (Math.floor(i / 2) / 5 + (i % 2 ? 0.028 : -0.028)) * Math.PI * 2;
      const nan = new THREE.PlaneGeometry(r * 0.5, r * 0.085);            // nan hoa đôi
      const m = M4().makeRotationZ(a).multiply(M4().makeTranslation(r * 0.37, 0, 0));
      K.hinh(nan, V.mam, M4().makeTranslation(0, 0, s * h * 0.93).multiply(m).multiply(quay));
    }
    K.hinh(new THREE.CircleGeometry(r * 0.17, 12), V.mam, M4().makeTranslation(0, 0, s * h * 0.97).multiply(quay));
    K.hinh(new THREE.CircleGeometry(r * 0.06, 8), V.crom, M4().makeTranslation(0, 0, s * h * 1.0).multiply(quay));
  }
  return { geo: K.xong(), r0: r, h0: h * 2 };
}

/* ═══════════════════════════ Xe máy và người ══════════════════════════════ */

const R_XM = 0.29, TRUC_XM = 0.63;

function taoBanhXeMay() {
  const K = new Khoi();
  const lop = new THREE.TorusGeometry(R_XM - 0.048, 0.048, 5, 16);
  K.hinh(lop, V.lop);
  K.hinh(new THREE.TorusGeometry(R_XM - 0.1, 0.018, 3, 16), V.mam);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    hop(K, V.mam_toi, Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0, 0.18, 0.024, 0.02, a);
  }
  tru(K, V.crom, [0, 0, -0.06], [0, 0, 0.06], 0.045, 0.045, 6);
  return { geo: K.xong(), r0: R_XM };
}

/* Người ngồi xe: màu áo theo mn=2, mũ theo mn=3. */
function nguoiNgoi(K, dx, ao, mu, la_cho) {
  const hong = [dx - 0.25, 0.87, 0], vaiN = [dx - 0.13, 1.34, 0];
  tru(K, ao, hong, vaiN, 0.11, 0.135, 9, 0.82, 1.2);
  cau(K, ao, [vaiN[0] - 0.002, vaiN[1] - 0.004, 0], 0.118, 0.092, 0.19, 10, 6);
  cau(K, ao, hong, 0.12, 0.09, 0.15, 8, 5);
  const dau = [vaiN[0] + 0.05, 1.54, 0];
  cau(K, V.da, dau, 0.09, 0.11, 0.09, 9, 7);
  cau(K, mu, [dau[0] - 0.008, dau[1] + 0.028, 0], 0.132, 0.125, 0.128, 12, 6, Math.PI * 0.6,
      M4().makeRotationZ(0.22));
  hop(K, V.den_bong, dau[0] + 0.086, dau[1] + 0.018, 0, 0.014, 0.026, 0.1);    // kính mũ
  for (const s of [1, -1]) {
    const vai_ = [vaiN[0] + 0.01, vaiN[1] - 0.03, s * 0.19];
    const khuyu = la_cho ? [dx - 0.02, 1.08, s * 0.24] : [0.12, 1.11, s * 0.26];
    const tay = la_cho ? [dx + 0.17, 1.04, s * 0.14] : [0.42, 1.03, s * 0.29];
    tru(K, ao, vai_, khuyu, 0.056, 0.047, 7);
    tru(K, ao, khuyu, tay, 0.045, 0.032, 7);
    cau(K, V.da, tay, 0.037, 0.034, 0.037, 6, 4);
    const goi = [dx + 0.16 - (la_cho ? 0.06 : 0), 0.8, s * (la_cho ? 0.21 : 0.15)];
    const chan = [dx + 0.2 - (la_cho ? 0.12 : 0), 0.4, s * (la_cho ? 0.23 : 0.16)];
    tru(K, V.quan, [hong[0] + 0.02, 0.86, s * 0.085], goi, 0.085, 0.064, 7);
    tru(K, V.quan, goi, chan, 0.06, 0.044, 7);
    hop(K, V.giay, chan[0] + 0.055, chan[1] - 0.035, chan[2], 0.19, 0.07, 0.09);
  }
}

function taoXeMay(kieu, cho = false, co_nguoi = true) {
  const K = new Khoi();
  const ga = kieu === "ga";
  /* Phuộc, chắn bùn, tay lái */
  for (const s of [1, -1]) tru(K, V.crom, [TRUC_XM, R_XM, s * 0.068], [0.46, 0.83, s * 0.068], 0.022, 0.022, 6);
  tru(K, V.den, [0.47, 0.78, 0], [0.43, 0.99, 0], 0.035, 0.03, 7);
  for (let a = 35; a <= 140; a += 21) {
    const g = a * Math.PI / 180;
    hop(K, V.son, TRUC_XM + Math.cos(g) * 0.33, R_XM + Math.sin(g) * 0.33, 0, 0.13, 0.028, 0.14, g - Math.PI / 2);
  }
  tru(K, V.den, [0.42, 1.0, -0.34], [0.42, 1.0, 0.34], 0.019, 0.019, 6);
  cau(K, V.son, [0.455, 0.965, 0], 0.1, 0.082, 0.135, 10, 7);
  cau(K, V.den_pha, [0.535, 0.96, 0], 0.035, 0.046, 0.075, 8, 6);
  for (const s of [1, -1]) {
    tru(K, V.den, [0.42, 1.01, s * 0.2], [0.38, 1.15, s * 0.32], 0.008, 0.008, 5);
    cau(K, V.kinh, [0.38, 1.16, s * 0.33], 0.022, 0.045, 0.07, 8, 5);
    cau(K, V.xi_nhan, [0.5, 0.9, s * 0.13], 0.03, 0.025, 0.03, 6, 4);
  }
  if (ga) {
    bocBauDuc(K, V.son, [{ x: 0.36, y: 0.34, ry: 0.04, rz: 0.12 }, { x: 0.46, y: 0.45, ry: 0.13, rz: 0.19 }, { x: 0.53, y: 0.62, ry: 0.1, rz: 0.17 }]);
    hop(K, V.son, 0.49, 0.72, 0, 0.09, 0.42, 0.28, 0.14);                     // yếm trước
    hop(K, V.son, 0.19, 0.29, 0, 0.5, 0.07, 0.3);                              // sàn để chân
    hop(K, V.den, 0.19, 0.33, 0, 0.42, 0.02, 0.24);
    bocBauDuc(K, V.son, [{ x: -0.83, y: 0.72, ry: 0.035, rz: 0.045 }, { x: -0.7, y: 0.66, ry: 0.11, rz: 0.13 },
      { x: -0.46, y: 0.57, ry: 0.19, rz: 0.175 }, { x: -0.16, y: 0.52, ry: 0.18, rz: 0.165 }, { x: -0.02, y: 0.4, ry: 0.09, rz: 0.13 }]);
  } else {
    bocBauDuc(K, V.son, [{ x: 0.5, y: 0.82, ry: 0.06, rz: 0.11 }, { x: 0.28, y: 0.7, ry: 0.09, rz: 0.13 },
      { x: 0.02, y: 0.62, ry: 0.07, rz: 0.11 }]);
    for (const s of [1, -1]) hop(K, V.son, 0.37, 0.57, s * 0.12, 0.09, 0.4, 0.05, -0.38);   // yếm
    bocBauDuc(K, V.son, [{ x: -0.86, y: 0.73, ry: 0.025, rz: 0.04 }, { x: -0.68, y: 0.68, ry: 0.075, rz: 0.1 },
      { x: -0.35, y: 0.62, ry: 0.11, rz: 0.12 }, { x: -0.02, y: 0.58, ry: 0.08, rz: 0.1 }]);
    hop(K, V.crom, 0.07, 0.34, 0, 0.3, 0.2, 0.2, 0.12);                        // lốc máy
    tru(K, V.mam_toi, [0.15, 0.38, 0], [0.3, 0.44, 0], 0.08, 0.07, 8);
    tru(K, V.den, [0.25, 0.68, 0], [0.02, 0.42, 0], 0.03, 0.03, 6);
  }
  hop(K, V.den, -0.2, 0.36, 0, 0.45, 0.14, 0.17);
  bocBauDuc(K, V.den_bong, [{ x: -0.72, y: 0.79, ry: 0.025, rz: 0.075 }, { x: -0.56, y: 0.8, ry: 0.05, rz: 0.125 },
    { x: -0.22, y: 0.775, ry: 0.045, rz: 0.12 }, { x: 0.04, y: 0.7, ry: 0.018, rz: 0.065 }]);   // yên
  tru(K, V.mam_toi, [-0.12, 0.29, 0.16], [-0.78, 0.36, 0.17], 0.04, 0.052, 8);                  // ống xả
  for (const s of [1, -1]) tru(K, V.crom, [-TRUC_XM, R_XM, s * 0.075], [-0.52, 0.66, s * 0.11], 0.018, 0.018, 5);
  tru(K, V.crom, [-0.52, 0.85, -0.13], [-0.86, 0.85, -0.02], 0.013, 0.013, 5);
  tru(K, V.crom, [-0.52, 0.85, 0.13], [-0.86, 0.85, 0.02], 0.013, 0.013, 5);
  hop(K, V.den_hau, -0.84, 0.72, 0, 0.05, 0.07, 0.11);
  hop(K, V.den, -0.83, 0.57, 0, 0.12, 0.03, 0.14, 0.55);
  hop(K, V.bien, -0.885, 0.53, 0, 0.012, 0.13, 0.17, -0.2);
  if (co_nguoi) nguoiNgoi(K, 0, V.son2, V.son3, false);
  if (cho) nguoiNgoi(K, -0.3, vat("#d7d2cc", { ro: 0.85 }), V.son3, true);
  return { geo: K.xong(), dai: cho ? 1.92 : 1.86, rong: 0.72, r: R_XM, truc: TRUC_XM * 2, zBanh: 0 };
}

/* Người đi bộ: thân (mn=2 là áo) và một chân (xoay quanh khớp hông ở gốc). */
function taoNguoi(non) {
  const K = new Khoi();
  tru(K, V.son2, [0, 0.86, 0], [0.01, 1.4, 0], 0.125, 0.15, 9, 0.72, 1.18);
  cau(K, V.son2, [0.01, 1.4, 0], 0.11, 0.08, 0.18, 10, 6);
  cau(K, V.quan2, [0, 0.87, 0], 0.11, 0.08, 0.15, 8, 5);
  tru(K, V.da, [0.01, 1.43, 0], [0.01, 1.52, 0], 0.045, 0.045, 7);
  cau(K, V.da, [0.015, 1.6, 0], 0.095, 0.115, 0.095, 10, 8);
  cau(K, V.toc, [0.0, 1.625, 0], 0.108, 0.108, 0.108, 10, 5, Math.PI * 0.58, M4().makeRotationZ(0.45));
  if (non) K.hinh(new THREE.ConeGeometry(0.25, 0.15, 16, 1, false), V.non_la, M4().makeTranslation(0.015, 1.745, 0));
  for (const s of [1, -1]) {
    tru(K, V.son2, [0.01, 1.37, s * 0.2], [0.02, 1.1, s * 0.235], 0.052, 0.042, 7);
    tru(K, V.da, [0.02, 1.1, s * 0.235], [0.06, 0.84, s * 0.235], 0.036, 0.028, 6);
  }
  return K.xong();
}

function taoChan() {
  const K = new Khoi();
  tru(K, V.quan2, [0, 0, 0], [0.01, -0.42, 0], 0.082, 0.058, 8);
  tru(K, V.quan2, [0.01, -0.42, 0], [0, -0.82, 0], 0.056, 0.042, 8);
  hop(K, V.giay, 0.05, -0.845, 0, 0.22, 0.075, 0.1);
  return K.xong();
}

/* ══════════════════════════════ Vật liệu ══════════════════════════════════ */

function vatLieuXe(toi) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.5, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.035,
    envMapIntensity: 1.6,
  });
  m.onBeforeCompile = sh => {
    sh.uniforms.uToi = toi;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
attribute vec4 aVl; attribute float aEm;
attribute vec3 iMau; attribute vec3 iMauB; attribute vec3 iMauC;
varying vec4 vVl; varying float vEm;`)
      .replace("#include <color_vertex>", `#include <color_vertex>
vVl = aVl; vEm = aEm;
if (aVl.x > 2.5) vColor.rgb *= iMauC;
else if (aVl.x > 1.5) vColor.rgb *= iMauB;
else if (aVl.x > 0.5) vColor.rgb *= iMau;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vVl; varying float vEm; uniform float uToi;")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = vVl.y;")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = vVl.z;")
      // Trời tối thì đèn xe, đèn đường sáng lên; chỗ tự sáng rất nhẹ (vành bánh) thì tắt đi.
      .replace("#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * mix(vEm, vEm > 0.2 ? min(vEm * 7.0, 3.0) : vEm * 0.2, uToi);")
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoat *= vVl.w;
#endif`);
  };
  m.customProgramCacheKey = () => "gt-xe-1";
  return m;
}

function canvasMoi(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}

function vanAnh(c, mau = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  if (mau) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Nhiễu mịn lặp liền mảnh. */
function nhieu(ng, n, o) {
  const g = new Float32Array(o * o);
  for (let i = 0; i < g.length; i++) g[i] = ng();
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const fy = y / n * o, y0 = fy | 0, ty = fy - y0, y1 = (y0 + 1) % o;
    for (let x = 0; x < n; x++) {
      const fx = x / n * o, x0 = fx | 0, tx = fx - x0, x1 = (x0 + 1) % o;
      const a = pha(g[y0 * o + x0], g[y0 * o + x1], tx), b = pha(g[y1 * o + x0], g[y1 * o + x1], tx);
      out[y * n + x] = pha(a, b, ty);
    }
  }
  return out;
}

/* Nhựa đường: hạt đá, mảng đậm nhạt; bản đồ độ nhám cho vài mảng bóng ẩm. */
function vanNhua(ng) {
  const n = 512;
  const [c, g] = canvasMoi(n, n), [cr, gr] = canvasMoi(n, n);
  const anh = g.createImageData(n, n), nham = gr.createImageData(n, n);
  const to = nhieu(ng, n, 5), vua = nhieu(ng, n, 23), nho = nhieu(ng, n, 170);
  for (let i = 0; i < n * n; i++) {
    const hat = ng();
    let v = 66 + (to[i] - 0.5) * 16 + (vua[i] - 0.5) * 12 + (nho[i] - 0.5) * 16 + (hat - 0.5) * 20;
    if (hat > 0.985) v += 34;
    anh.data[i * 4] = v; anh.data[i * 4 + 1] = v + 1; anh.data[i * 4 + 2] = v + 4; anh.data[i * 4 + 3] = 255;
    const r = kep(215 - Math.max(0, to[i] - 0.45) * 210 + (nho[i] - 0.5) * 50, 105, 245);
    nham.data[i * 4] = nham.data[i * 4 + 1] = nham.data[i * 4 + 2] = r; nham.data[i * 4 + 3] = 255;
  }
  g.putImageData(anh, 0, 0);
  gr.putImageData(nham, 0, 0);
  g.strokeStyle = "rgba(20,20,22,.45)";                    // vài vết nứt vá
  g.lineWidth = 1.2;
  for (let k = 0; k < 7; k++) {
    let x = ng() * n, y = ng() * n;
    g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 12; s++) { x += (ng() - 0.5) * 38; y += (ng() - 0.3) * 20; g.lineTo(x, y); }
    g.stroke();
  }
  return [vanAnh(c), vanAnh(cr, false)];
}

/* Gạch vỉa hè 40 x 40 cm, tám viên mỗi cạnh ảnh (3.2 m). */
function vanGach(ng) {
  const n = 512, o = n / 8;
  const [c, g] = canvasMoi(n, n);
  g.fillStyle = "#77716a";
  g.fillRect(0, 0, n, n);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const do_ = (x % 4 === 0 && y % 4 === 0) || (x % 4 === 2 && y % 4 === 2);
      const v = (ng() - 0.5) * 16;
      g.fillStyle = do_ ? `rgb(${162 + v},${104 + v},${88 + v})` : `rgb(${168 + v},${162 + v},${153 + v})`;
      g.fillRect(x * o + 1.5, y * o + 1.5, o - 3, o - 3);
      g.fillStyle = "rgba(255,255,255,.08)";
      g.fillRect(x * o + 4, y * o + 4, o - 8, 3);
    }
  for (let i = 0; i < 4200; i++) {
    g.fillStyle = ng() > 0.5 ? "rgba(255,255,255,.14)" : "rgba(40,35,30,.14)";
    g.fillRect(ng() * n, ng() * n, 2, 2);
  }
  return vanAnh(c);
}

/* Sơn vạch hơi mòn. */
function vanVach(ng) {
  const n = 128;
  const [c, g] = canvasMoi(n, n);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, n, n);
  for (let i = 0; i < 1400; i++) {
    const v = 150 + ng() * 80 | 0;
    g.fillStyle = `rgba(${v},${v},${v},.55)`;
    g.fillRect(ng() * n, ng() * n, 1 + ng() * 3, 1 + ng() * 3);
  }
  return vanAnh(c);
}

/* Vệt bóng mềm hình chữ nhật bo góc. */
function vanBong() {
  const [c, g] = canvasMoi(128, 128);
  for (let i = 0; i < 16; i++) {
    const l = 4 + i * 2.6;
    g.fillStyle = "rgba(0,0,0,.13)";
    g.beginPath();
    if (g.roundRect) g.roundRect(l, l, 128 - 2 * l, 128 - 2 * l, Math.max(4, 40 - i * 2));
    else g.rect(l, l, 128 - 2 * l, 128 - 2 * l);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  return t;
}

/* ═════════════════════════════ Mạng đường ═════════════════════════════════ */

/* Đường gấp khúc: [[x,z]] kèm chiều dài cộng dồn. */
function duongGap(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, len: cum[cum.length - 1] };
}

/* Điểm và hướng tại chiều dài s: ghi vào o = {x, z, tx, tz}. */
function tai(d, s, o) {
  const { pts, cum } = d;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= s) lo = m; else hi = m;
  }
  const a = pts[lo], b = pts[hi], l = cum[hi] - cum[lo] || 1, t = (s - cum[lo]) / l;
  o.tx = (b[0] - a[0]) / l; o.tz = (b[1] - a[1]) / l;
  o.x = a[0] + (b[0] - a[0]) * t; o.z = a[1] + (b[1] - a[1]) * t;
  return o;
}

/* Lấy mẫu đoạn [a, b] cách nhau tối đa `buoc`, giữ các đỉnh gốc. */
function mau(d, a, b, buoc) {
  const ss = [a];
  for (let i = 0; i < d.pts.length; i++) if (d.cum[i] > a + 0.05 && d.cum[i] < b - 0.05) ss.push(d.cum[i]);
  ss.push(b);
  const ra = [];
  for (let i = 0; i + 1 < ss.length; i++) {
    const n = Math.max(1, Math.ceil((ss[i + 1] - ss[i]) / buoc));
    for (let k = 0; k < n; k++) ra.push(ss[i] + (ss[i + 1] - ss[i]) * k / n);
  }
  ra.push(b);
  return ra;
}

/* Dịch ngang một đoạn đường: dương = bên phải hướng đi. */
function dichNgang(d, a, b, lech, buoc = 2) {
  const o = {}, p = {};
  return mau(d, a, b, buoc).map(s => {
    tai(d, Math.max(0, s - 0.6), o);
    tai(d, Math.min(d.len, s + 0.6), p);
    let tx = o.tx + p.tx, tz = o.tz + p.tz;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    tai(d, s, o);
    return [o.x - tz * lech, o.z + tx * lech];
  });
}

/* Bo tròn các góc gãy của một polyline bằng cung bậc hai. */
function boGoc(pts, R) {
  if (pts.length < 3) return pts;
  const ra = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const cos = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (l1 * l2 || 1);
    if (cos > 0.97) { ra.push(b); continue; }
    const r1 = Math.min(R, l1 * 0.45), r2 = Math.min(R, l2 * 0.45);
    const p = [b[0] + (a[0] - b[0]) * r1 / l1, b[1] + (a[1] - b[1]) * r1 / l1];
    const q = [b[0] + (c[0] - b[0]) * r2 / l2, b[1] + (c[1] - b[1]) * r2 / l2];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8, u = 1 - t;
      ra.push([u * u * p[0] + 2 * u * t * b[0] + t * t * q[0], u * u * p[1] + 2 * u * t * b[1] + t * t * q[1]]);
    }
  }
  ra.push(pts[pts.length - 1]);
  return ra;
}

/* Khu phố mặc định: đường chính trước nhà, hai đường bên, đường sau. */
function duongMacDinh(h, may, truoc) {
  const cx = (h.x0 + h.x1) / 2;
  const dem = truoc + 0.4;                    // mép sau vỉa hè phải nằm ngoài hàng cây
  let hw = 6.5, he = 3.0;
  let zT = Math.min(truoc + 10, may[2] - 25);
  if (zT - hw - he < dem) {
    const con = may[2] - 25 - dem;
    if (con >= 4.6) { he = kep(con * 0.3, 1.4, 3); hw = Math.min(6.5, con - he); zT = dem + he + hw; }
    else { hw = 4; he = 1.6; zT = dem + he + hw; }   // hết chỗ: ưu tiên không đè lên cây
  }
  const xT = h.x0 - 16, xP = h.x1 + 16, zS = h.z0 - 15;
  const rongSau = Math.max(140, (h.x1 - h.x0) / 2 + 90);
  return [
    { pts: [[cx - 175, zT], [cx + 175, zT]], hw, he, chinh: true },
    { pts: [[xT, zT], [xT, zS]], hw: 5, he: 2.6, do_: [-1] },     // đỗ xe phía ngoài
    { pts: [[xP, zT], [xP, zS]], hw: 5, he: 2.6, do_: [1] },
    { pts: [[cx - rongSau, zS], [cx + rongSau, zS]], hw: 4.5, he: 2.6 },
  ];
}

/* Đường do người gọi đưa vào: chuẩn hoá và cắt bỏ đoạn xuyên qua công trình. */
function duongNgoai(duong, chan) {
  const trong = (x, z) => chan.some(h => x > h.x0 - 1 && x < h.x1 + 1 && z > h.z0 - 1 && z < h.z1 + 1);
  const ra = [];
  for (const d of duong) {
    const hw = kep((+d.rong || 7) / 2, 1.4, 15);
    let khuc_ = [], le = null;                    // le: điểm ngoài nhà xa nhất chưa ghi
    const them = q => {
      const c = khuc_[khuc_.length - 1];
      if (!c || Math.hypot(c[0] - q[0], c[1] - q[1]) > 0.3) khuc_.push(q);
    };
    const dong = () => {
      if (le) them(le);
      if (khuc_.length > 1) ra.push({ pts: khuc_, hw, he: hw >= 3.5 ? 2.6 : 1.2, motChieu: !!d.mot_chieu, chinh: hw >= 5.5, vong: !!d.vong });
      khuc_ = []; le = null;
    };
    const p = (d.diem || []).map(q => [+q[0], +q[1]]).filter(q => Number.isFinite(q[0] + q[1]));
    for (let i = 0; i < p.length; i++) {
      /* Dò dọc đoạn để cắt đúng chỗ đường chạm công trình. */
      const a = p[Math.max(0, i - 1)], b = p[i];
      const n = i ? Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.8)) : 1;
      for (let k = 1; k <= n; k++) {
        const q = [pha(a[0], b[0], k / n), pha(a[1], b[1], k / n)];
        if (trong(...q)) { dong(); continue; }
        if (!khuc_.length) them(q);
        else if (k === n) { them(q); le = null; }
        else le = q;
      }
    }
    dong();
  }
  return ra;
}

/* Hình chiếu của điểm lên polyline: {d, s}. */
function chieu(d, x, z) {
  let tot = { d: Infinity, s: 0 };
  for (let i = 0; i + 1 < d.pts.length; i++) {
    const [ax, az] = d.pts[i], [bx, bz] = d.pts[i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = kep(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
    const k = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (k < tot.d) tot = { d: k, s: d.cum[i] + Math.sqrt(l2) * t };
  }
  return tot;
}

/* Tìm nút giao và chia đường thành các cạnh nút-nút. */
function phanTich(ds) {
  const duong = ds.map(d => ({ ...d, ...duongGap(boGoc(d.pts, d.hw * 2)), do_: d.do_ || [] }));
  const nut = [], moc = duong.map(() => []);
  const themNut = (x, z) => {
    for (const n of nut) if (Math.hypot(n.x - x, n.z - z) < 2.5) return n;
    const n = { x, z, id: nut.length, dau: [] };
    nut.push(n);
    return n;
  };
  const ghi = (i, s, n) => moc[i].push({ s, n });
  duong.forEach((d, i) => {
    const dau = d.pts[0], cuoi = d.pts[d.pts.length - 1];
    const kin = Math.hypot(dau[0] - cuoi[0], dau[1] - cuoi[1]) < 2.5;    // vòng kín: thêm nút giữa
    for (const s of kin ? [0, d.len / 2, d.len] : [0, d.len]) {
      const p = tai(d, s, {});
      ghi(i, s, themNut(p.x, p.z));
    }
  });
  for (let i = 0; i < duong.length; i++)
    for (let j = i + 1; j < duong.length; j++) {
      const A = duong[i], B = duong[j];
      for (let a = 0; a + 1 < A.pts.length; a++)
        for (let b = 0; b + 1 < B.pts.length; b++) {
          const [p1, p2, p3, p4] = [A.pts[a], A.pts[a + 1], B.pts[b], B.pts[b + 1]];
          const rx = p2[0] - p1[0], rz = p2[1] - p1[1], sx = p4[0] - p3[0], sz = p4[1] - p3[1];
          const m = rx * sz - rz * sx;
          if (Math.abs(m) < 1e-6) continue;
          const t = ((p3[0] - p1[0]) * sz - (p3[1] - p1[1]) * sx) / m;
          const u = ((p3[0] - p1[0]) * rz - (p3[1] - p1[1]) * rx) / m;
          if (t < -0.001 || t > 1.001 || u < -0.001 || u > 1.001) continue;
          const n = themNut(p1[0] + rx * t, p1[1] + rz * t);
          ghi(i, chieu(A, n.x, n.z).s, n);
          ghi(j, chieu(B, n.x, n.z).s, n);
        }
      for (const [X, Y, ix, iy] of [[A, B, i, j], [B, A, j, i]])      // đầu đường chạm chữ T
        for (const s of [0, X.len]) {
          const p = tai(X, s, {}), c = chieu(Y, p.x, p.z);
          if (c.d < 2.5) {
            const n = themNut(p.x, p.z);
            ghi(ix, s, n); ghi(iy, c.s, n);
          }
        }
    }
  const canh = [];
  duong.forEach((d, i) => {
    const m = moc[i].sort((a, b) => a.s - b.s);
    let truoc = m[0];
    for (let k = 1; k < m.length; k++) {
      if (m[k].n === truoc.n || m[k].s - truoc.s < 1.2) continue;
      const c = { d, a: truoc.s, b: m[k].s, nA: truoc.n, nB: m[k].n };
      canh.push(c);
      c.nA.dau.push({ c, dau: 0 });
      c.nB.dau.push({ c, dau: 1 });
      truoc = m[k];
    }
  });
  /* Phạm vi chiếm chỗ của nút giao trên từng đầu cạnh. */
  const o = {};
  for (const n of nut) {
    for (const e of n.dau) {
      tai(e.c.d, e.dau ? e.c.b - 0.3 : e.c.a + 0.3, o);
      e.tx = e.dau ? -o.tx : o.tx; e.tz = e.dau ? -o.tz : o.tz;    // hướng rời nút
    }
    for (const e of n.dau) {
      let L = 0, goc = 0;
      for (const f of n.dau) {
        if (f === e) continue;
        const sin = Math.abs(e.tx * f.tz - e.tz * f.tx);
        if (sin > 0.3) L = Math.max(L, f.c.d.hw / Math.max(sin, 0.5) + 1.0);
        goc = Math.max(goc, Math.PI - Math.acos(kep(e.tx * f.tx + e.tz * f.tz, -1, 1)));
      }
      const bac = n.dau.length, dai = e.c.b - e.c.a;
      let cat = 0;
      if (bac >= 3) cat = L + 4.6;
      else if (bac === 2) cat = goc < 0.14 ? 0.6 : e.c.d.hw + 3.5;
      /* Nút trên vòng xoay: đường đâm vào chỉ lùi khỏi mép vòng, đoạn vòng gần như không cắt. */
      const vong = bac >= 3 ? n.dau.find(f => f.c.d.vong) : null;
      if (vong) { L = e.c.d.vong ? 1.5 : vong.c.d.hw + 1.5; cat = L + 1.5; }
      e.L = vong ? L : bac >= 3 ? L : bac === 2 && goc > 0.4 ? e.c.d.hw + 0.6 : 0;
      e.bac = bac;
      e.cat = Math.min(cat, dai * 0.45);
      if (e.dau) { e.c.cB = e.cat; e.c.eB = e; } else { e.c.cA = e.cat; e.c.eA = e; }
    }
  }
  return { duong, nut, canh };
}

/* ═════════════════════ Mặt đường, bó vỉa, vỉa hè ══════════════════════════ */

/* Trường khoảng cách có dấu tới mép đường (hợp mượt giữa các đường nên góc
 * giao lộ tự bo tròn), rồi cắt lưới thành ba dải: nhựa, bó vỉa, vỉa hè. */
function dungNen(duong, loai_tru) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const d of duong)
    for (const [x, z] of d.pts) {
      const m = d.hw + d.he + 2;
      x0 = Math.min(x0, x - m); x1 = Math.max(x1, x + m); z0 = Math.min(z0, z - m); z1 = Math.max(z1, z + m);
    }
  const o = Math.max(0.45, Math.sqrt((x1 - x0) * (z1 - z0)) / 800);
  const nx = Math.ceil((x1 - x0) / o) + 1, nz = Math.ceil((z1 - z0) / o) + 1;
  const F = new Float32Array(nx * nz).fill(99), W = new Float32Array(nx * nz);
  const tam = new Float32Array(nx * nz);

  /* Đầu đường "cụt phẳng" khi đâm vào đường khác (chữ T), còn lại thì tròn. */
  const phang = (d, i) => {
    const p = d.pts[i];
    let trong = false;
    for (const k of duong) {
      if (k === d) continue;
      for (const q of [k.pts[0], k.pts[k.pts.length - 1]])
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 2.5) return false;
      if (chieu(k, p[0], p[1]).d < k.hw - 0.3) trong = true;
    }
    return trong;
  };

  for (const d of duong) {
    const phangDau = phang(d, 0), phangCuoi = phang(d, d.pts.length - 1);
    const bien = d.hw + d.he + 3;
    tam.fill(99);
    let gx0 = nx, gx1 = 0, gz0 = nz, gz1 = 0;
    for (let s = 0; s + 1 < d.pts.length; s++) {
      const [ax, az] = d.pts[s], [bx, bz] = d.pts[s + 1];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 1e-4) continue;
      const ux = (bx - ax) / l, uz = (bz - az) / l;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - bien - x0) / o)), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx) + bien - x0) / o));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - bien - z0) / o)), j1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz) + bien - z0) / o));
      gx0 = Math.min(gx0, i0); gx1 = Math.max(gx1, i1); gz0 = Math.min(gz0, j0); gz1 = Math.max(gz1, j1);
      const catA = s === 0 && phangDau, catB = s === d.pts.length - 2 && phangCuoi;
      for (let j = j0; j <= j1; j++) {
        const pz = z0 + j * o - az;
        for (let i = i0; i <= i1; i++) {
          const px = x0 + i * o - ax;
          const t = px * ux + pz * uz, q = Math.abs(px * uz - pz * ux);
          let v;
          if (t < 0) v = catA ? Math.max(q - d.hw, -t) : Math.hypot(q, t) - d.hw;
          else if (t > l) v = catB ? Math.max(q - d.hw, t - l) : Math.hypot(q, t - l) - d.hw;
          else v = q - d.hw;
          const k = j * nx + i;
          if (v < tam[k]) tam[k] = v;
        }
      }
    }
    for (let j = gz0; j <= gz1; j++)
      for (let i = gx0; i <= gx1; i++) {
        const k = j * nx + i, a = F[k], b = tam[k];
        if (b >= 99) continue;
        W[k] = pha(W[k], d.he, kep(0.5 + (a - b) / 5, 0, 1));
        const h = Math.max(4.5 - Math.abs(a - b), 0) / 4.5;
        F[k] = Math.min(a, b) - h * h * 4.5 / 4;
      }
  }

  const luoi = () => ({ p: [], n: [], uv: [], c: [] });
  const nhua = luoi(), bo = luoi(), he = luoi();
  const dinh = (L, x, y, z, nx_, ny, nz_, ti, mauD) => {
    L.p.push(x, y, z); L.n.push(nx_, ny, nz_); L.uv.push(x / ti, z / ti);
    if (mauD) L.c.push(mauD.r, mauD.g, mauD.b);
  };
  const boSang = new THREE.Color("#c9c6bd"), boTrang = new THREE.Color("#d8d6cf"), boToi = new THREE.Color("#3b3a39");
  const mauBo = (x, z, gan) => (gan ? (Math.floor((x + z) / 0.9) & 1 ? boTrang : boToi) : boSang);
  const ganNut = (x, z) => loai_tru.nut.some(n => n.dau.length >= 3 && Math.hypot(n.x - x, n.z - z) < 15);

  /* Ba dải: [lưới, độ cao, tỉ lệ vân, các điều kiện g >= 0 theo (f, w)] */
  const dai = [
    [nhua, Y_DUONG, 7, [(f) => -f]],
    [bo, Y_BO, 2, [f => f, f => 0.22 - f]],
    [he, Y_HE, 3.2, [f => f - 0.22, (f, w) => w - f]],
  ];
  const h = loai_tru.h;
  const bich = (x, z) => x > h.x0 - 0.8 && x < h.x1 + 0.8 && z > h.z0 - 0.8 && z < h.z1 + 0.8;

  const xen = (da, g) => {
    const ra = [];
    for (let i = 0; i < da.length; i++) {
      const a = da[i], b = da[(i + 1) % da.length];
      const ga = g(a[2], a[3]), gb = g(b[2], b[3]);
      if (ga >= 0) ra.push(a);
      if ((ga >= 0) !== (gb >= 0)) {
        const t = ga / (ga - gb);
        ra.push([pha(a[0], b[0], t), pha(a[1], b[1], t), pha(a[2], b[2], t), pha(a[3], b[3], t)]);
      }
    }
    return ra;
  };
  const phatDa = (L, da, y, ti, coMau) => {
    for (let k = 1; k + 1 < da.length; k++) {
      const c = coMau ? mauBo(da[0][0], da[0][1], ganNut(da[0][0], da[0][1])) : null;
      for (const q of [da[0], da[k], da[k + 1]]) dinh(L, q[0], y, q[1], 0, 1, 0, ti, c);
    }
  };
  /* Mặt đứng dọc đường đẳng trị: huong = +1 thì quay về phía f giảm. */
  const matDung = (L, goc, muc, y0_, y1_, huong, ti) => {
    const diem = [];
    for (let i = 0; i < 4; i++) {
      const a = goc[i], b = goc[(i + 1) % 4];
      const fa = muc(a), fb = muc(b);
      if ((fa < 0) !== (fb < 0)) { const t = fa / (fa - fb); diem.push([pha(a[0], b[0], t), pha(a[1], b[1], t)]); }
    }
    if (diem.length !== 2) return;
    let [A, B] = diem;
    const gx = muc(goc[3]) + muc(goc[2]) - muc(goc[0]) - muc(goc[1]);      // gradient theo x
    const gz = muc(goc[1]) + muc(goc[2]) - muc(goc[0]) - muc(goc[3]);      // gradient theo z
    const l = Math.hypot(gx, gz) || 1, mx = -gx / l * huong, mz = -gz / l * huong;
    if (-(B[1] - A[1]) * mx + (B[0] - A[0]) * mz < 0) [A, B] = [B, A];
    const c = L === bo ? mauBo(A[0], A[1], ganNut(A[0], A[1])) : null;
    const q = [[A, y0_], [B, y0_], [B, y1_], [A, y0_], [B, y1_], [A, y1_]];
    for (const [p, y] of q) dinh(L, p[0], y, p[1], mx, 0, mz, ti, c);
  };

  for (let j = 0; j + 1 < nz; j++) {
    const za = z0 + j * o, zb = za + o;
    const chay = [null, null, null];          // dải ô đầy đang gom theo hàng
    const xa_ = k => {
      const c = chay[k];
      if (!c) return;
      const [L, y, ti] = dai[k];
      phatDa(L, [[c[0], za], [c[0], zb], [c[1], zb], [c[1], za]], y, ti, false);
      chay[k] = null;
    };
    for (let i = 0; i + 1 < nx; i++) {
      const xa = x0 + i * o, xb = xa + o;
      const i00 = j * nx + i, i01 = i00 + nx, i11 = i01 + 1, i10 = i00 + 1;
      const fmin = Math.min(F[i00], F[i01], F[i11], F[i10]);
      if (fmin > 6 || bich(xa + o / 2, za + o / 2)) { xa_(0); xa_(1); xa_(2); continue; }
      const goc = [[xa, za, F[i00], W[i00]], [xa, zb, F[i01], W[i01]], [xb, zb, F[i11], W[i11]], [xb, za, F[i10], W[i10]]];
      for (let k = 0; k < 3; k++) {
        const [L, y, ti, dk] = dai[k];
        const day = k !== 1 && dk.every(g => goc.every(q => g(q[2], q[3]) >= 0));
        if (day) {
          if (chay[k] && xb - chay[k][0] <= 8) chay[k][1] = xb;
          else { xa_(k); chay[k] = [xa, xb]; }
          continue;
        }
        xa_(k);
        let da = goc;
        for (const g of dk) { da = xen(da, g); if (da.length < 3) break; }
        if (da.length >= 3) phatDa(L, da, y, ti, k === 1);
      }
      matDung(bo, goc, q => q[2], 0, Y_BO, 1, 2);                 // mặt đứng bó vỉa
      matDung(he, goc, q => q[2] - q[3], 0, Y_HE, -1, 3.2);       // mép ngoài vỉa hè
    }
    xa_(0); xa_(1); xa_(2);
  }
  return { nhua, bo, he };
}

function thanhHinh(L) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(L.p, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(L.n, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(L.uv, 2));
  if (L.c.length) g.setAttribute("color", new THREE.Float32BufferAttribute(L.c, 3));
  g.computeBoundingSphere();
  return g;
}

/* Vạch tim, vạch làn, vạch mép, vạch dừng, vạch người đi bộ. */
function dungVach(mang) {
  const L = { p: [], n: [], uv: [], c: [] };
  const trang = new THREE.Color("#dcdfe2"), vang = new THREE.Color("#e7ad1a");
  const tu = (a, b, c, d, m) => {                        // a-b trái, d-c phải
    let q = [a, b, c, d];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) q = [a, d, c, b];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      L.p.push(q[k][0], Y_VACH, q[k][1]); L.n.push(0, 1, 0); L.uv.push(q[k][0] / 2, q[k][1] / 2);
      L.c.push(m.r, m.g, m.b);
    }
  };
  const vet = (d, a, b, lech, rong, m, net = 0, ho = 0) => {
    if (b - a < 0.4) return;
    const dv = (s0, s1) => {
      const t = dichNgang(d, s0, s1, lech - rong / 2), p = dichNgang(d, s0, s1, lech + rong / 2);
      for (let i = 0; i + 1 < t.length; i++) tu(t[i], t[i + 1], p[i + 1], p[i], m);
    };
    if (!net) return dv(a, b);
    for (let s = a; s < b - 0.5; s += net + ho) dv(s, Math.min(b, s + net));
  };
  const o = {};
  for (const c of mang.canh) {
    const d = c.d, hw = d.hw;
    const lui = e => (e.bac >= 3 ? e.L + 4.3 : e.L);
    const a = c.a + lui(c.eA), b = c.b - lui(c.eB);
    if (b - a > 1) {
      const lan = cauTrucLan(d);
      if (!d.motChieu && hw >= 2.75) {
        if (hw >= 5) { vet(d, a, b, -0.11, 0.11, vang); vet(d, a, b, 0.11, 0.11, vang); }
        else vet(d, a, b, 0, 0.12, vang, 3, 3);
      }
      for (const v of lan.vach) vet(d, a, b, v.lech, 0.11, trang, v.lien ? 0 : 2.6, 3.4);
      if (hw >= 3) for (const s of [-1, 1]) vet(d, a, b, s * (hw - 0.28), 0.12, trang);
    }
    /* Vạch đi bộ và vạch dừng ở các nhánh giao lộ */
    for (const [e, goc, chieuS] of [[c.eA, c.a, 1], [c.eB, c.b, -1]]) {
      /* Đoạn ngắn kẹp giữa hai giao lộ thì không vẽ, khỏi chồng vạch lên nhau. */
      if (e.bac < 3 || c.b - c.a < e.L + 6 || (c.eA.bac >= 3 && c.eB.bac >= 3 && c.b - c.a < c.eA.L + c.eB.L + 10)) continue;
      const s0 = goc + chieuS * (e.L + 0.4), s1 = goc + chieuS * (e.L + 3.2);
      const n = Math.max(2, Math.floor((2 * hw - 0.8) / 0.95));
      for (let k = 0; k < n; k++) {
        const z = -(n - 1) * 0.95 / 2 + k * 0.95;
        vet(d, Math.min(s0, s1), Math.max(s0, s1), z, 0.48, trang);
      }
      const sd = goc + chieuS * (e.L + 4.0);
      /* Nửa đường đi VÀO nút: với đầu A là chiều ngược, đầu B là chiều thuận. */
      const [l0, l1] = d.motChieu ? (chieuS < 0 ? [-hw + 0.3, hw - 0.3] : [0, 0])
        : chieuS < 0 ? [0.2, hw - 0.3] : [-hw + 0.3, -0.2];
      if (l1 - l0 > 0.5) {
        tai(d, sd, o);
        const P = (l, s) => [o.x - o.tz * l + o.tx * s, o.z + o.tx * l + o.tz * s];
        tu(P(l0, -0.18), P(l0, 0.18), P(l1, 0.18), P(l1, -0.18), trang);
      }
    }
  }
  return L;
}

/* Chia làn cho một đường: các làn theo chiều +1/-1 và vị trí vạch chia. */
function cauTrucLan(d) {
  const lan = [], vach = [];
  const hw = d.hw;
  if (d.motChieu) {
    const n = Math.floor((2 * hw - 0.6) / 3.1);
    if (n >= 2) {
      const r = (2 * hw - 0.6) / n;
      for (let i = 0; i < n; i++) {
        const lech = -hw + 0.3 + r * (i + 0.5);
        if (i === n - 1) lan.push({ chieu: 1, lech: lech - 0.55, loai: "xe_may" }, { chieu: 1, lech: lech + 0.6, loai: "xe_may" });
        else lan.push({ chieu: 1, lech, loai: "oto" });
        if (i) vach.push({ lech: -hw + 0.3 + r * i });
      }
    } else if (2 * hw >= 3.4) lan.push({ chieu: 1, lech: 0, loai: "chung", xm: Math.min(1.1, hw - 0.6) });
    else lan.push({ chieu: 1, lech: 0, loai: "xe_may" });
    return { lan, vach };
  }
  for (const chieu of [1, -1]) {
    const le = d.do_.includes(chieu) ? 2.15 : 0;
    const C = hw - le - 0.1;
    if (le) vach.push({ lech: chieu * (hw - le), lien: true });
    if (C >= 5.6) {
      lan.push({ chieu, lech: 1.75, loai: "oto" });
      const giua = (3.45 + C) / 2;
      if (C - 3.45 >= 2.0) lan.push({ chieu, lech: giua - 0.6, loai: "xe_may" }, { chieu, lech: giua + 0.6, loai: "xe_may" });
      else lan.push({ chieu, lech: giua, loai: "xe_may" });
      vach.push({ lech: chieu * 3.42 });
    } else if (C >= 2.4) {
      const lech = 0.1 + kep(C * 0.5, 1.2, 1.8);
      const xe_may = Math.min(C - 0.45, lech + 1.25);
      lan.push({ chieu, lech, loai: "chung", xm: Math.max(0, xe_may - lech) });
    } else lan.push({ chieu, lech: Math.max(0.55, C * 0.55), loai: "xe_may" });
  }
  return { lan, vach };
}

/* Đồ thị làn xe: làn (lan) nối nhau bằng cung rẽ (noi) trong mỗi nút giao. */
const MEP = 12;                        // đầu đường cách mép bản đồ dưới ngần này là đã ra tới mép
const trongBanDo = (vung, x, z) => !!vung && Math.hypot(x - vung.x, z - vung.z) < vung.r - MEP;

/*
 * Đường hẹp một chiều nhập vào từ bên phải một đường rộng hơn: xe của nó giữ làn ngoài cùng bên
 * phải, không cắt ngang các làn của đường chính. Trả về [đường nhập, đường đi tiếp], không thì null.
 */
function nhapTuPhai(n) {
  if (n.dau.length !== 3) return null;
  const vao = [...new Set(n.vao.map(a => a.canh))], ra = [...new Set(n.ra.map(b => b.canh))];
  if (vao.length !== 2 || ra.length !== 1 || [...vao, ...ra].some(c => !c.d.motChieu)) return null;
  const goc = {}, q = {};
  tai(n.ra[0], 0, goc);
  const phia = c => {                               // dương: đi tới từ bên phải
    const a = n.vao.find(x => x.canh === c);
    tai(a, Math.max(0, a.len - 15), q);
    return (q.x - goc.x) * -goc.tz + (q.z - goc.z) * goc.tx;
  };
  vao.sort((a, b) => a.d.hw - b.d.hw);
  const [hep, rong] = vao;
  return hep.d.hw < rong.d.hw - 0.5 && phia(hep) > phia(rong) ? [hep, ra[0]] : null;
}

/* Đường một chiều chẻ ra một nhánh hẹp bên phải: chỉ làn ngoài cùng bên phải được rẽ vào đó. */
function tachSangPhai(n) {
  if (n.dau.length !== 3) return null;
  const vao = [...new Set(n.vao.map(a => a.canh))], ra = [...new Set(n.ra.map(b => b.canh))];
  if (vao.length !== 1 || ra.length !== 2 || [...vao, ...ra].some(c => !c.d.motChieu)) return null;
  ra.sort((a, b) => a.d.hw - b.d.hw);
  const [hep, rong] = ra;
  if (!(hep.d.hw < rong.d.hw - 0.5) || hep.d.hw > 2.6) return null;
  const o = {}, q = {}, q2 = {};
  tai(n.vao[0], n.vao[0].len, o);
  const e = n.ra.find(b => b.canh === hep), f = n.ra.find(b => b.canh === rong);
  tai(e, Math.min(e.len, 15), q); tai(f, Math.min(f.len, 15), q2);
  const phia = p => (p.x - o.x) * -o.tz + (p.z - o.z) * o.tx;
  if (!(phia(q) > phia(q2))) return null;
  const giu = new Set();
  for (const lop of ["oto", "xe_may"]) {
    const ds = n.vao.filter(a => a.lop.includes(lop)).sort((a, b) => a.thu - b.thu);
    if (ds.length) giu.add(ds[ds.length - 1]);
  }
  return [hep, giu];
}

/* Đi tiếp từ đầu đường theo hướng (ux, uz) thì sau bao nhiêu mét vào trong nhà; null: không vào. */
function toiNha(x, z, ux, uz, khoi) {
  for (let t = 0; t <= 14; t += 0.5) {
    const px = x + ux * t, pz = z + uz * t;
    if (khoi.some(k => px > k.x0 && px < k.x1 && pz > k.z0 && pz < k.z1)) return t;
  }
  return null;
}

/*
 * Xe chỉ được hiện ra hoặc mất đi ở đầu đường đâm vào toà nhà ("nha"), ở mép bản đồ ("mep") hay
 * chỗ nối lên cầu ("cau"). Đầu đường cụt còn lại không là cổng: tới đó xe quay đầu. Không biết bản
 * đồ rộng tới đâu (``vung`` trống) thì mọi đầu đường không đâm vào nhà đều là mép.
 */
function timCong(mang, { vung, khoi = [], cong_cau = [] } = {}) {
  for (const n of mang.nut) {
    n.cong = {};
    if (n.dau.length !== 1) continue;
    const { tx, tz, c } = n.dau[0];                        // hướng từ đầu đường đi vào trong
    const lech = c.d.hw * 0.5;
    const sau = [-lech, 0, lech].map(l => toiNha(n.x - tz * l, n.z + tx * l, -tx, -tz, khoi));
    let cong = null;
    if (sau.every(t => t !== null)) cong = { kieu: "nha", sau: Math.max(...sau) };
    else if (!trongBanDo(vung, n.x, n.z)) cong = { kieu: "mep" };
    if (cong) n.cong = { oto: cong, xe_may: cong };
    const cau = cong_cau.find(q => Math.hypot(q.x - n.x, q.z - n.z) < 8);
    if (cau) n.cong.oto = { kieu: "cau", cau };            // trên cầu chỉ có ô tô
  }
}

function dungDoThi(mang, ban_do) {
  timCong(mang, ban_do);
  const lan = [], noi = [];
  const lopCua = l => (l === "chung" ? ["oto", "xe_may"] : [l]);
  const taoCung = (pts, th) => ({ ...duongGap(pts), ...th, chiem: [] });
  for (const n of mang.nut) { n.vao = []; n.ra = []; n.cho = []; n.giu = []; }

  for (const c of mang.canh) {
    const d = c.d;
    let dem = { oto: 0, xe_may: 0, chung: 0 }, chieuTruoc = 0;
    for (const l of cauTrucLan(d).lan) {
      if (l.chieu !== chieuTruoc) { dem = { oto: 0, xe_may: 0, chung: 0 }; chieuTruoc = l.chieu; }
      let pts = dichNgang(d, c.a + c.cA, c.b - c.cB, l.chieu * l.lech);
      if (d.motChieu) pts = dichNgang(d, c.a + c.cA, c.b - c.cB, l.lech);
      else if (l.chieu < 0) pts.reverse();
      const e = taoCung(pts, {
        kieu: "lan", loai: l.loai, lop: lopCua(l.loai), thu: dem[l.loai]++, canh: c,
        lechXM: l.xm || 0, hw: d.hw,
        v: d.chinh || d.hw >= 5.5 ? 10.5 : d.hw >= 3 ? 7 : 4.5, noiRa: [],
        nutDau: l.chieu > 0 ? c.nA : c.nB, nutCuoi: l.chieu > 0 ? c.nB : c.nA,
      });
      if (e.len < 0.5) continue;
      e.nutDau.ra.push(e);
      e.nutCuoi.vao.push(e);
      lan.push(e);
    }
  }

  const noiHai = (a, b, n, quayDau) => {
    const A = a.pts[a.pts.length - 1], B = b.pts[0], o = {}, p = {};
    tai(a, a.len, o); tai(b, 0, p);
    const day = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const goc = Math.atan2(o.tx * p.tz - o.tz * p.tx, o.tx * p.tx + o.tz * p.tz);   // + = rẽ phải
    const tay = quayDau ? Math.max(day, 3) * 0.9 : day * (Math.abs(goc) < 0.3 ? 0.33 : 0.4);
    const P1 = [A[0] + o.tx * tay, A[1] + o.tz * tay], P2 = [B[0] - p.tx * tay, B[1] - p.tz * tay];
    const so = Math.max(4, Math.ceil(day / 0.8));
    const pts = [];
    for (let i = 0; i <= so; i++) {
      const t = i / so, u = 1 - t;
      pts.push([0, 1].map(k => u * u * u * A[k] + 3 * u * u * t * P1[k] + 3 * u * t * t * P2[k] + t * t * t * B[k]));
    }
    const e = taoCung(pts, {
      kieu: "noi", nut: n, tu: a, den: b, lop: a.lop.filter(x => b.lop.includes(x)),
      re: Math.abs(goc) < 0.6 ? "thang" : goc > 0 ? "phai" : "trai",
      xung: new Map(),        // cung xung đột -> hết đoạn này (m) thì hai bên không còn chạm
    });
    const R = Math.abs(goc) < 0.15 ? 1e4 : e.len / Math.abs(goc);
    e.v = kep(Math.sqrt(4.5 * R), 6, Math.max(6, Math.min(a.v, b.v)));
    a.noiRa.push(e);
    noi.push(e);
  };

  for (const n of mang.nut) {
    const [ben_phai, dich] = nhapTuPhai(n) || [], nhanh = tachSangPhai(n);
    for (const a of n.vao) {
      for (const lop of a.lop) {
        const ung = n.ra.filter(b => b.lop.includes(lop) && !(b.canh === a.canh && n.dau.length > 1));
        /* Mỗi hướng ra (mỗi cạnh) chọn đúng một làn cùng thứ tự. */
        const theoCanh = new Map();
        for (const b of ung) {
          if (!theoCanh.has(b.canh)) theoCanh.set(b.canh, []);
          theoCanh.get(b.canh).push(b);
        }
        for (const ds of theoCanh.values()) {
          if (ds.some(b => b.canh === a.canh)) continue;
          const rieng = ds.filter(b => b.loai === lop);
          if (nhanh && ds[0].canh === nhanh[0] && !nhanh[1].has(a)) continue;
          const chon = !rieng.length ? ds[0]
            : a.canh === ben_phai && ds[0].canh === dich ? rieng[rieng.length - 1]
              : rieng[Math.min(a.thu, rieng.length - 1)];
          if (!a.noiRa.some(e => e.den === chon)) noiHai(a, chon, n);
        }
      }
    }
  }
  /* Hai giao lộ quá sát nhau (đoạn giữa không đủ chỗ đỗ một xe) được điều
   * khiển chung: xe xin qua cả hai một lần, không dừng ở đoạn giữa. */
  const goc = new Map(mang.nut.map(n => [n, n]));
  const tim = n => (goc.get(n) === n ? n : tim(goc.get(n)));
  for (const e of lan) {
    e.ngan = e.len < 8 && e.nutDau.dau.length >= 3 && e.nutCuoi.dau.length >= 3;
    if (e.ngan) goc.set(tim(e.nutDau), tim(e.nutCuoi));
  }
  for (const e of noi) e.cumNut = tim(e.nut);
  /* Hết đường mà không phải cổng thì quay đầu. */
  for (const a of lan)
    for (const lop of a.lop) {
      if (a.nutCuoi.cong[lop] || a.noiRa.some(e => e.lop.includes(lop))) continue;
      const b = a.nutCuoi.ra.find(x => x.lop.includes(lop));
      if (b) { noiHai(a, b, a.nutCuoi, true); noi[noi.length - 1].cumNut = tim(a.nutCuoi); }
    }
  /* Làn dẫn vào ngõ không có lối ra thì loại xe ấy không được rẽ vào. */
  for (const e of lan) e.tac = {};
  for (const lop of ["oto", "xe_may"])
    for (let doi = true; doi;) {
      doi = false;
      for (const e of lan) {
        if (e.tac[lop] || !e.lop.includes(lop) || e.nutCuoi.cong[lop]) continue;
        if (e.noiRa.some(k => k.lop.includes(lop) && !k.den.tac[lop])) continue;
        e.tac[lop] = doi = true;
      }
    }
  /* Lối vào: làn bắt đầu từ cổng ở nhà hoặc ở mép bản đồ. */
  const loiVao = lan.filter(e => e.lop.some(l => !e.tac[l] && e.nutDau.cong[l] && e.nutDau.cong[l].kieu !== "cau"));

  /* Hai cung trong cùng nút xung đột nếu có lúc đến quá gần nhau. */
  const nua = e => Math.max(...[e.tu, e.den].map(l => (l.loai === "xe_may" ? 0.45 : l.loai === "chung" ? 1.3 : l.hw >= 5.5 ? 1.35 : 1.15)));
  for (const n of mang.nut) {
    const cung = noi.filter(e => e.nut === n);
    const diem = cung.map(e => {
      const o = {};
      return mau(e, 0, e.len, 0.6).map(s => { tai(e, s, o); return [o.x, o.z, s]; });
    });
    for (let i = 0; i < cung.length; i++)
      for (let j = i + 1; j < cung.length; j++) {
        const g = nua(cung[i]) + nua(cung[j]) + 0.15;
        let hetI = -1, hetJ = -1;
        for (const a of diem[i])
          for (const b of diem[j])
            if (Math.abs(a[0] - b[0]) < g && Math.hypot(a[0] - b[0], a[1] - b[1]) < g) {
              hetI = Math.max(hetI, a[2]);
              hetJ = Math.max(hetJ, b[2]);
            }
        if (hetI < 0) continue;
        /* Cùng nhập vào một làn: chỉ thoát khi đã ra khỏi cung. */
        const nhap = cung[i].den === cung[j].den;
        cung[i].xung.set(cung[j], nhap ? cung[i].len : hetI);
        cung[j].xung.set(cung[i], nhap ? cung[j].len : hetJ);
      }
  }
  return { lan, noi, loiVao };
}

/* ═══════════════════════════════ Mô phỏng ═════════════════════════════════ */

const KIEU_LAI = {
  oto: { a: 3.2, b: 4.0, s0: 1.4, T: 0.8 },
  xe_may: { a: 3.8, b: 4.5, s0: 0.6, T: 0.5 },
};

function chonNoi(xe, lan, ng) {
  const ds = lan.noiRa.filter(e => e.lop.includes(xe.lop) && !e.den.tac[xe.lop]);
  if (!ds.length) return null;
  return ng.theoTrong(ds.map(e => [e, (e.re === "thang" ? 0.7 : e.re === "phai" ? 0.22 : 0.08) / (1 + (e.den.un || 0))]));
}

function keHoach(xe, ng) {
  xe.sap = [];
  let lan = xe.e;
  for (let k = 0; k < 12; k++) {                     // qua hết cụm nút sát nhau trong một lượt
    const c = chonNoi(xe, lan, ng);
    if (!c) break;
    xe.sap.push(c, c.den);
    if (!c.den.ngan) break;
    lan = c.den;
  }
}

class MoPhong {
  constructor(do_thi, nut, ng) {
    this.do_thi = do_thi;
    this.nut = nut.filter(n => n.vao.length || n.ra.length);
    this.ng = ng;
    this.xe = [];
    this.tu_cuu = 0;
  }

  /* Ghi chỗ mỗi xe đang chiếm trên từng cung (kể cả đuôi còn ở cung trước). */
  _chiem() {
    for (const e of this.do_thi.lan) e.chiem.length = 0;
    for (const e of this.do_thi.noi) e.chiem.length = 0;
    for (const x of this.xe) {
      if (x.an) continue;
      const sau = x.s - x.dai / 2, truoc = x.s + x.dai / 2;
      x.e.chiem.push({ x, sau, truoc, tam: x.s });
      let lui = 0;
      for (let k = 0; k < x.truoc.length && sau + lui < 0; k++) {
        const e = x.truoc[k];
        lui += e.len;
        e.chiem.push({ x, sau: sau + lui, truoc: truoc + lui, tam: x.s + lui });
      }
      let toi = x.e.len;
      for (let k = 0; k < x.sap.length && truoc - toi > 0; k++) {
        const e = x.sap[k];
        e.chiem.push({ x, sau: sau - toi, truoc: truoc - toi, tam: x.s - toi });
        toi += e.len;
      }
    }
  }

  /* Khoảng trống tới đuôi xe phía trước, dọc theo lộ trình của mình. */
  _truoc(x) {
    let khe = 1e9, v = 0;
    const dau = x.s + x.dai / 2;
    for (const c of x.e.chiem) {
      if (c.x === x || !(c.tam > x.s || (c.tam === x.s && c.x.id < x.id))) continue;
      if (c.sau - dau < khe) { khe = c.sau - dau; v = c.x.v; }
    }
    if (khe < 1e9) return [khe, v];
    let cach = x.e.len - dau;
    for (const e of x.sap) {
      for (const c of e.chiem) {
        if (c.x === x) continue;
        if (cach + c.sau < khe) { khe = cach + c.sau; v = c.x.v; }
      }
      if (khe < 1e9 || cach > 40) break;
      cach += e.len;
    }
    return [khe, v];
  }

  _capQuyen() {
    for (const n of this.nut) {
      if (!n.cho.length) continue;
      const uu = x => (x.e.len < 40 ? 15 : 0) + x.t_cho + 2 * (x.e.ap || 0);
      n.cho.sort((a, b) => uu(b) - uu(a));
      const hoan = [];                  // yêu cầu đến trước đang chờ vì xung đột
      for (let i = 0; i < n.cho.length; i++) {
        const x = n.cho[i];
        const chuoi = x.sap.filter(e => e.kieu === "noi");          // các cung phải xin
        const ra = chuoi[chuoi.length - 1].den;
        let trong = ra.len;
        for (const o of ra.chiem) if (o.x !== x) trong = Math.min(trong, o.sau);
        for (const g of n.giu)
          if (g.c.den === ra && !ra.chiem.some(k => k.x === g.x)) trong -= g.x.dai + 1.2;
        const du = trong >= Math.min(x.dai + 1.0, ra.len - 0.3);
        const cung_doan = n.giu.filter(g => g.c === chuoi[0] && g.x !== x).length;
        const nhuong = cung_doan && cung_doan < 6 && !n.cho.some(y => y !== x && y.e !== x.e && y.t_cho > 10) ? [] : hoan;
        const ban = chuoi.some(c =>
          n.giu.some(g => g.x !== x && c.xung.has(g.c) && !this._daQua(g, c))
            || nhuong.some(([k, lop]) => c.xung.has(k)));
        if (du && !ban) {
          for (const c of chuoi) this._giu(x, c);
          n.cho.splice(i--, 1);
          x.cho_nut = null;
        } else if (du || x.t_cho > 12) hoan.push(...chuoi.map(k => [k, x.lop]));    // chờ lâu thì được giữ lượt
      }
    }
  }

  /* Quyền đi qua một cung trong nút. Một xe dài có thể giữ hai quyền cùng lúc. */
  _giu(x, c) {
    x.giu.push(c);
    c.cumNut.giu.push({ x, c });
  }

  _tra(x, c) {
    const g = c.cumNut.giu, i = g.findIndex(k => k.x === x && k.c === c);
    if (i >= 0) g.splice(i, 1);
    x.giu.splice(x.giu.indexOf(c), 1);
  }

  /* Xe đang giữ g.c đã đi quá chỗ giao với cung `c` chưa? */
  _daQua(g, c) {
    const { x } = g;
    let vt = x.e === g.c ? x.s : null;
    if (vt === null) {
      let qua = x.s;
      for (const e of x.truoc) {
        qua += e.len;
        if (e === g.c) { vt = qua; break; }
      }
    }
    return vt !== null && vt - x.dai / 2 > g.c.xung.get(c) + 0.3;
  }

  /* Trả quyền khi đuôi xe đã ra khỏi cung. */
  _traDaQua(x) {
    for (let k = x.giu.length - 1; k >= 0; k--) {
      const c = x.giu[k];
      let qua = x.s - x.dai / 2;
      for (const e of x.truoc) {
        if (e === c) { if (qua > 0.3) this._tra(x, c); break; }
        qua += e.len;
      }
    }
  }

  _roi(x) {
    if (x.cho_nut) {
      const i = x.cho_nut.cho.indexOf(x);
      if (i >= 0) x.cho_nut.cho.splice(i, 1);
      x.cho_nut = null;
    }
    while (x.giu.length) this._tra(x, x.giu[0]);
    x.an = true;
    x.hen = this.ng.khoang(0.5, 4);
  }

  /* Xe trên làn cuối: chạy khuất hẳn vào nhà, ra khỏi mép bản đồ, hoặc lên cầu. */
  _toiCuoi(x) {
    const c = x.e.nutCuoi.cong[x.lop];
    if (c?.kieu === "cau") {
      if (x.s < x.e.len) return;
      const p = this.diem(x, 0, {});
      if (c.cau.len({ loai: x.loai, mau: x.mau, v: x.v, x: p.x, z: p.z })) this._roi(x);
      else { x.s = x.e.len; x.v = 0; }                     // cầu đang kín chỗ: đứng đợi ở chân cầu
    } else if (c) {
      const het = c.kieu === "nha" ? x.e.len + c.sau + x.dai / 2 + 0.5 : x.e.len - x.dai / 2 - 0.05;
      if (x.s >= het) this._roi(x);
    }
  }

  /* Đầu làn ``e`` có đủ chỗ cho xe đặt tâm ở ``s``? */
  _conCho(x, e, s) {
    return !e.chiem.some(o => o.sau < s + x.dai / 2 + 6);
  }

  _datXe(x, e, s, v) {
    Object.assign(x, { an: false, e, s, v, truoc: [], t_cho: 0, moi: true, du: null });
    keHoach(x, this.ng);
    e.chiem.push({ x, sau: s - x.dai / 2, truoc: s + x.dai / 2, tam: s });
  }

  /* Cho xe đã ra khỏi cảnh vào lại: từ trong toà nhà đi ra, hoặc từ mép bản đồ đi vào. */
  _vaoLai(x, h, thieu) {
    x.hen -= h;
    if (x.hen > 0 || !thieu) return false;
    const ds = this.do_thi.loiVao.filter(e => e.lop.includes(x.lop) && !e.tac[x.lop]
      && e.nutDau.cong[x.lop] && e.nutDau.cong[x.lop].kieu !== "cau");
    if (!ds.length) { x.hen = 5; return false; }
    const e = this.ng.chon(ds), c = e.nutDau.cong[x.lop];
    const s = c.kieu === "nha" ? -(c.sau + x.dai / 2 + 0.5) : x.dai / 2 + 0.05;
    if (!this._conCho(x, e, s) || e.un > 4 || (e.noiRa.length && e.noiRa.every(k => k.den.un > 4))) { x.hen = 2; return false; }
    this._datXe(x, e, s, e.v * x.he_so * (c.kieu === "nha" ? 0.3 : 0.8));
    return true;
  }

  buoc(h) {
    this._chiem();
    /* Giữ số xe đang chạy như lúc đầu (``can``), kể cả khi xe qua lại với cầu. */
    const dang = { oto: 0, xe_may: 0 };
    for (const x of this.xe) if (!x.an) dang[x.lop]++;
    if ((this.nhip = (this.nhip || 0) + h) >= 1) {
      this.nhip = 0;
      for (const e of this.do_thi.lan) e.un = 0;
      for (const x of this.xe) if (!x.an && x.v < 1 && x.e.kieu === "lan") x.e.un++;
      for (const e of this.do_thi.lan) e.ap = e.un;
      for (const k of this.do_thi.noi) if (k.tu.len < 40 || k.den.len < 40) k.den.ap = Math.max(k.den.ap, k.den.un + k.tu.un);
    }
    for (const x of this.xe)
      if (x.an && this._vaoLai(x, h, dang[x.lop] < this.can[x.lop])) dang[x.lop]++;

    /* Chỉ xe ĐẦU HÀNG (xe trước nó đã được cấp quyền) mới được xin vào nút. */
    for (const x of this.xe) {
      if (x.an || x.cho_nut || x.e.kieu !== "lan" || !x.sap.length) continue;
      const c = x.sap[0];
      if (x.giu.includes(c)) continue;
      const cach = x.e.len - x.s - x.dai / 2;
      if (cach > (c.cumNut.giu.some(g => g.c === c) ? 30 : x.v * x.v / 8 + 5)) continue;   // cả đoàn cùng lối đi liền
      if (x.e.chiem.some(o => o.x !== x && o.tam > x.s && o.x.e === x.e && !o.x.giu.includes(o.x.sap[0]))) continue;
      const chuoi = x.sap.filter(e => e.kieu === "noi");
      if (chuoi.every(k => !k.xung.size)) { for (const k of chuoi) this._giu(x, k); continue; }
      x.cho_nut = c.cumNut;
      c.cumNut.cho.push(x);
    }
    this._capQuyen();

    for (const x of this.xe) {
      if (x.an) continue;
      const k = x.lai;
      let v0 = (x.e.kieu === "noi" ? x.e.v : x.e.v * x.he_so);
      const tiep = x.sap[0];
      if (x.e.kieu === "lan" && tiep)              // giảm tốc trước khi vào cua
        v0 = Math.min(v0, Math.sqrt(tiep.v * tiep.v + 2 * 3.5 * Math.max(0, x.e.len - x.s - x.dai / 2)));
      else if (x.e.kieu === "lan" && x.e.nutCuoi.cong[x.lop]?.kieu === "nha" && x.e.len - x.s < 20)
        v0 = Math.min(v0, 4);                      // chạy chậm khi vào toà nhà
      let [khe, vt] = this._truoc(x);
      let dung = false;
      if (x.e.kieu === "lan" && tiep && !x.giu.includes(tiep)) {
        const cach = x.e.len - x.s - x.dai / 2 + k.s0 * 0.8;
        if (cach < khe) { khe = cach; vt = 0; dung = true; }
      }
      const s = k.s0 + Math.max(0, x.v * k.T + x.v * (x.v - vt) / (2 * Math.sqrt(k.a * k.b)));
      const q = x.v / Math.max(v0, 0.5);
      const gt = k.a * (1 - q * q * q * q - (khe < 1e8 ? (s / Math.max(khe, 0.1)) ** 2 : 0));
      x.v = Math.max(0, x.v + Math.max(-7, gt) * h);
      let ds = x.v * h;
      const tran = Math.max(0, khe - (dung ? k.s0 * 0.8 : 0.25));    // không bao giờ lấn xe trước
      if (ds > tran) { ds = tran; x.v = ds / h; }
      x.s += ds;
      x.di += ds;
      x.t_cho = x.v < 0.15 ? x.t_cho + h : 0;

      while (x.s > x.e.len && x.sap.length) {
        x.s -= x.e.len;
        x.truoc.unshift(x.e);
        if (x.truoc.length > 4) x.truoc.pop();
        x.e = x.sap.shift();
        if (x.e.kieu === "lan" && !x.sap.length) keHoach(x, this.ng);
      }
      if (x.giu.length) this._traDaQua(x);
      if (!x.sap.length && x.e.kieu === "lan") this._toiCuoi(x);
      if (x.t_cho > 60 && x.cho_nut) {             // gỡ kẹt phòng hờ: cho đi, không làm xe biến mất
        this.tu_cuu++;
        for (const k of x.sap.filter(e => e.kieu === "noi")) this._giu(x, k);
        x.cho_nut.cho.splice(x.cho_nut.cho.indexOf(x), 1);
        x.cho_nut = null;
        x.t_cho = 0;
      }
    }
  }

  /* Điểm trên lộ trình cách tâm xe `ds` mét (âm là phía sau), có lệch làn xe máy. */
  diem(x, ds, o) {
    let e = x.e, s = x.s + ds, i = 0;
    if (s > e.len)
      while (s > e.len && i < x.sap.length) { s -= e.len; e = x.sap[i++]; }
    else
      while (s < 0 && i < x.truoc.length) { e = x.truoc[i++]; s += e.len; }
    const sk = kep(s, 0, e.len);
    tai(e, sk, o);
    o.x += o.tx * (s - sk); o.z += o.tz * (s - sk);
    if (x.lop === "xe_may") {
      const l = e.kieu === "lan" ? e.lechXM : pha(e.tu.lechXM, e.den.lechXM, e.len ? sk / e.len : 0);
      o.x -= o.tz * l; o.z += o.tx * l;
    }
    return o;
  }
}

/* ═══════════════════════════ Lưới xe vẽ theo lô ══════════════════════════ */

/* Mỗi loại xe một lưới lặp, bánh gom chung; dùng cho cả đường phố lẫn mặt cầu. */
function doiLuoi(nhom, giu, vlXe, mau_, banhOto, banhXM) {
  const dongMesh = [];                                     // lưới chuyển động có đổ bóng
  const banhDong = [];                                     // bánh xe đang chạy
  const moiLuoi = (geo, so, ten, dong) => {
    const g = geo.clone();                                 // mỗi lưới có thuộc tính riêng
    giu(g);
    for (const a of ["iMau", "iMauB", "iMauC"])
      g.setAttribute(a, new THREE.InstancedBufferAttribute(new Float32Array(so * 3).fill(1), 3));
    const m = new THREE.InstancedMesh(g, vlXe, so);
    m.name = ten;
    m.receiveShadow = true;
    m.castShadow = !dong;                                  // xem chú thích đầu tệp
    m.frustumCulled = false;
    if (dong) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); dongMesh.push(m); }
    nhom.add(m);
    giu(m);
    return m;
  };
  const toMau = (m, i, x) => {
    for (const [a, c] of [["iMau", x.mau], ["iMauB", x.mauB], ["iMauC", x.mauC]])
      if (c) m.geometry.attributes[a].setXYZ(i, c.r, c.g, c.b);
  };
  const chiaLoai = (dsXe, ten, dong) => {
    const nhomL = new Map();
    for (const x of dsXe) {
      if (!nhomL.has(x.loai)) nhomL.set(x.loai, []);
      nhomL.get(x.loai).push(x);
    }
    for (const [loai, l] of nhomL) {
      const m = moiLuoi(mau_[loai].geo, l.length, `gt_${ten}_${loai}`, dong);
      l.forEach((x, i) => { x.luoi = m; x.i = i; toMau(m, i, x); });
    }
    const oto = dsXe.filter(x => x.lop === "oto"), xm = dsXe.filter(x => x.lop === "xe_may");
    const banh = (l, b, so, t) => {
      if (!l.length) return;
      const m = moiLuoi(b.geo, l.length * so, `gt_${ten}_banh_${t}`, dong);
      if (dong) dongMesh.splice(dongMesh.indexOf(m), 1);       // bánh không đổ bóng
      m.castShadow = false;
      if (dong) banhDong.push(m);
      l.forEach((x, i) => { x.banh = m; x.bi = i * so; });
    };
    banh(oto, banhOto, 4, "oto");
    banh(xm, banhXM, 2, "xm");
  };

  const M = new THREE.Matrix4(), T = new THREE.Matrix4();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), vt = new THREE.Vector3(), co = new THREE.Vector3();
  /* Ghi bánh của một xe đã biết ma trận thân ``B``. */
  const datBanh = (x, ti, lai, B) => {
    const m = x.m;
    if (x.lop === "oto") {
      const lech = m.lechTruc || 0;
      let k = 0;
      for (const bx of [m.truc / 2 + lech, -m.truc / 2 + lech])
        for (const bz of [m.zBanh, -m.zBanh]) {
          const tl = m.r / banhOto.r0;
          q.setFromEuler(e.set(0, k < 2 ? lai : 0, -x.di / m.r, "YXZ"));
          T.compose(vt.set(bx, m.r, bz), q, co.set(tl, tl, m.rongLop / banhOto.h0));
          x.banh.setMatrixAt(x.bi + k++, M.multiplyMatrices(B, T));
        }
    } else {
      [TRUC_XM, -TRUC_XM].forEach((bx, k) => {
        q.setFromEuler(e.set(0, k ? 0 : lai, -x.di / R_XM, "YXZ"));
        T.compose(vt.set(bx, R_XM, 0), q, co.setScalar(1));
        x.banh.setMatrixAt(x.bi + k, M.multiplyMatrices(B, T));
      });
    }
  };
  return { moiLuoi, toMau, chiaLoai, datBanh, dongMesh, banhDong };
}

/* ═════════════════════════════ Điểm vào chính ═════════════════════════════ */

const MAU_OTO = [["#e9ebec", 30], ["#23262d", 16], ["#a9aeb4", 16], ["#55595f", 11], ["#a3141b", 11],
                 ["#1d4f91", 8], ["#5a3b2a", 4], ["#c9b48a", 4]];
const MAU_TAXI = [["#0f7f45", 4], ["#e9ebe8", 3], ["#f0b10c", 3]];
const MAU_XM = [["#23262d", 30], ["#b3141c", 20], ["#e6e8ea", 18], ["#1c4c9c", 12], ["#71767d", 12], ["#6d1020", 5]];
const MAU_AO = ["#d8473b", "#2f6fb8", "#f1f1ee", "#2e8b57", "#e8a33d", "#7a4fa3", "#26303d", "#e58fa6", "#7fb7cf", "#8a8f96", "#c9c2a6"];
const MAU_MU = ["#e8e8e8", "#1a1b1f", "#c4222b", "#2457a6", "#f0b323", "#e28aa0", "#3c7a5a", "#8b9097"];

/** ``duong`` là đường vẽ kỹ quanh công trình; ``duong_xe`` (nếu có) là mọi đường tới mép bản đồ,
 * ``vung`` là ``{x, z, r}`` của bản đồ, ``cong_cau`` là ``dungXeCau(...).cong``. */
export function dungGiaoThong({ hop: hopVao, may = [0, 1.8, 0], gioi_han_truoc, duong, duong_xe, vung,
                                chan, cong_cau, hat_giong = 1 }) {
  const h = {
    x0: Math.min(hopVao.x0, hopVao.x1), x1: Math.max(hopVao.x0, hopVao.x1),
    z0: Math.min(hopVao.z0, hopVao.z1), z1: Math.max(hopVao.z0, hopVao.z1),
  };
  const truoc = Number.isFinite(gioi_han_truoc) ? Math.max(gioi_han_truoc, h.z1) : h.z1 + 3;
  const ng = taoNgauNhien(hat_giong);
  const ngVe = taoNgauNhien(hat_giong * 7919 + 11);       // vân bề mặt

  const nhom = new THREE.Group();
  nhom.name = "giao_thong";
  const kho = new Set();                                  // mọi thứ cần dispose
  const giu = x => (kho.add(x), x);

  const ds = Array.isArray(duong) && duong.length
    ? duongNgoai(duong, chan?.length ? chan : [h]) : duongMacDinh(h, may, truoc);
  const mang = phanTich(ds);

  /* ── Mặt đất ────────────────────────────────────────────── */
  const luoi = (geo, vl, ten, { nhan = true, do_ = false } = {}) => {
    const m = new THREE.Mesh(giu(geo), vl);
    m.name = ten;
    m.receiveShadow = nhan;
    m.castShadow = do_;
    nhom.add(m);
    return m;
  };
  let asphalt = null;
  if (mang.duong.length) {
    const nen = dungNen(mang.duong, { h, nut: mang.nut });
    const [vNhua, vNham] = vanNhua(ngVe).map(giu);
    asphalt = luoi(thanhHinh(nen.nhua), giu(new THREE.MeshStandardMaterial({
      map: vNhua, roughnessMap: vNham, roughness: 0.84, envMapIntensity: 0.9,
    })), "gt_mat_duong");
    luoi(thanhHinh(nen.bo), giu(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.62, envMapIntensity: 0.7,
    })), "gt_bo_via");
    luoi(thanhHinh(nen.he), giu(new THREE.MeshStandardMaterial({
      map: giu(vanGach(ngVe)), roughness: 0.66, envMapIntensity: 0.65,
    })), "gt_via_he");
    const vach = dungVach(mang);
    luoi(thanhHinh(vach), giu(new THREE.MeshStandardMaterial({
      vertexColors: true, map: giu(vanVach(ngVe)), roughness: 0.48, envMapIntensity: 0.8,
    })), "gt_vach_son");
  }

  /* ── Cột đèn ────────────────────────────────────────────── */
  const toi = { value: 0 };
  const vlXe = giu(vatLieuXe(toi));
  const cx = (h.x0 + h.x1) / 2, cz = (h.z0 + h.z1) / 2;
  const trongHop = (x, z, le) => x > h.x0 - le && x < h.x1 + le && z > h.z0 - le && z < h.z1 + le;
  const trenDuong = (x, z, le, tru_) => mang.duong.some(d => d !== tru_ && chieu(d, x, z).d < d.hw + le);
  const oCot = [], dauDen = [];
  {
    const K = new Khoi(), o = {};
    for (const c of mang.canh) {
      const d = c.d;
      if (d.hw < 3 || d.he < 1) continue;
      tai(d, (c.a + c.b) / 2, o);
      /* Cột đèn dọc cả hai bên đường. */
      for (let s = c.a + c.eA.L + 7; s < c.b - c.eB.L - 5; s += 27) for (const ben of [1, -1]) {
        tai(d, s, o);
        const x = o.x - o.tz * ben * (d.hw + 0.5), z = o.z + o.tx * ben * (d.hw + 0.5);
        if (d.chinh && Math.abs(x - cx) < 9 && z > h.z1) continue;          // không chắn giữa mặt tiền
        if (trongHop(x, z, 2.5) || trenDuong(x, z, 0.3, d)) continue;
        const vx = o.tz * ben, vz = -o.tx * ben;                             // hướng ra lòng đường
        tru(K, V.cot, [x, Y_HE, z], [x, Y_HE + 0.35, z], 0.17, 0.14, 10);
        tru(K, V.cot, [x, Y_HE + 0.35, z], [x, 7.0, z], 0.095, 0.062, 10);
        let p = [x, 7.0, z];
        for (const [r, y] of [[0.25, 7.42], [0.75, 7.66], [1.55, 7.72]]) {
          const q = [x + vx * r, y, z + vz * r];
          tru(K, V.cot, p, q, 0.05, 0.045, 7);
          p = q;
        }
        const goc = Math.atan2(-vz, vx);
        hop(K, V.cot, x + vx * 1.82, 7.73, z + vz * 1.82, 0.62, 0.13, 0.27, 0, goc);
        hop(K, V.den_duong, x + vx * 1.86, 7.655, z + vz * 1.86, 0.45, 0.03, 0.2, 0, goc);
        oCot.push([x, z]);
        dauDen.push([x + vx * 1.86, z + vz * 1.86]);
      }
    }
    if (K.p.length) luoi(K.xong(), vlXe, "gt_cot_den", { do_: true });
  }

  /* Vầng sáng dưới mỗi cột đèn, chỉ hiện khi trời tối. */
  let quang = null;
  if (dauDen.length) {
    const [c, g] = canvasMoi(128, 128);
    const tron = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    tron.addColorStop(0, "rgba(255,218,158,1)");
    tron.addColorStop(0.5, "rgba(255,194,120,.5)");
    tron.addColorStop(1, "rgba(255,180,100,0)");
    g.fillStyle = tron;
    g.fillRect(0, 0, 128, 128);
    quang = new THREE.InstancedMesh(giu(new THREE.PlaneGeometry(25, 25).rotateX(-Math.PI / 2)),
      giu(new THREE.MeshBasicMaterial({
        map: giu(vanAnh(c)), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
      })), dauDen.length);
    quang.name = "gt_quang_den";
    const m4 = new THREE.Matrix4();
    dauDen.forEach(([x, z], i) => quang.setMatrixAt(i, m4.makeTranslation(x, Y_HE + 0.03, z)));
    quang.visible = false;
    quang.frustumCulled = false;
    nhom.add(quang);
  }
  const chop = dauDen.length
    ? giu(bongDen(dauDen.flatMap(([x, z]) => [x, 7.6, z]), "#ffe0a4", 1.7)) : null;
  if (chop) nhom.add(chop.nhom);
  /** ``t`` từ 0 (ngày) tới 1 (đêm): đèn xe, đèn đường sáng dần. */
  const datToi = (t) => {
    toi.value = t;
    den_xe.datToi(t);
    chop?.datToi(t);
    if (!quang) return;
    quang.visible = t > 0.01;
    quang.material.opacity = 0.62 * t;
  };

  /* ── Mô hình xe (dựng một lần, dùng nhiều lần) ──────────── */
  const mau_ = {
    sedan: taoOto(OTO.sedan), taxi: taoOto(OTO.taxi), hatch: taoOto(OTO.hatch), suv: taoOto(OTO.suv),
    mpv: taoOto(OTO.mpv), pickup: taoOto(OTO.pickup), xe16: taoXe16(),
    ga: taoXeMay("ga"), so: taoXeMay("so"), cho: taoXeMay("ga", true),
    ga_do: taoXeMay("ga", false, false), so_do: taoXeMay("so", false, false),   // dựng trên hè
  };
  Object.values(mau_).forEach(m => giu(m.geo));
  const banhOto = taoBanhOto(), banhXM = taoBanhXeMay();
  giu(banhOto.geo); giu(banhXM.geo);

  const mauRGB = hex => new THREE.Color(hex);
  const taoXe = (loai, th) => {
    const m = mau_[loai];
    const lop = /^(ga|so|cho)(_do)?$/.test(loai) ? "xe_may" : "oto";
    const mau1 = loai === "taxi" ? ng.theoTrong(MAU_TAXI)
      : lop === "xe_may" ? ng.theoTrong(MAU_XM) : ng.theoTrong(MAU_OTO);
    return {
      loai, lop, m, dai: m.dai, rong: m.rong,
      lai: KIEU_LAI[lop],
      he_so: lop === "xe_may" ? ng.khoang(0.78, 1.02) : ng.khoang(0.85, 1.1),
      mau: mauRGB(mau1), mauB: mauRGB(ng.chon(MAU_AO)), mauC: mauRGB(ng.chon(MAU_MU)),
      v: 0, s: 0, e: null, truoc: [], sap: [], giu: [], cho_nut: null, t_cho: 0, di: ng() * 10,
      an: false, hen: 0, yaw: null, nghieng: 0, ...th,
    };
  };
  const loaiOto = () => ng.theoTrong([["sedan", 24], ["hatch", 17], ["suv", 20], ["mpv", 13], ["taxi", 14], ["pickup", 7], ["xe16", 9]]);
  const loaiXM = () => ng.theoTrong([["ga", 46], ["so", 36], ["cho", 18]]);

  /* ── Rải xe lên các làn ─────────────────────────────────── */
  const khoi = chan?.length ? chan : [h];
  const mang_xe = duong_xe?.length ? phanTich(duongNgoai(duong_xe, khoi)) : mang;
  const do_thi = dungDoThi(mang_xe, { vung, khoi, cong_cau });
  const mp = new MoPhong(do_thi, mang_xe.nut, ng);
  let noiXuong = [];                                       // đầu cầu nối xuống đường
  {
    const choXe = [];                      // {e, s, loai}
    for (const e of do_thi.lan) {
      const lon = e.hw >= 5.5;
      let s = ng.khoang(2, 14);
      while (s < e.len - 4) {
        let loai, gian;
        if (e.loai === "xe_may") { loai = loaiXM(); gian = lon ? ng.khoang(8, 32) : ng.khoang(18, 50); }
        else if (e.loai === "oto") { loai = loaiOto(); gian = ng.khoang(11, 36); }
        else { loai = ng() < 0.62 ? loaiXM() : loaiOto(); gian = ng.khoang(28, 72); }
        const L = mau_[loai].dai;
        const lop_ = mau_[loai].rong > 1 ? "oto" : "xe_may";
        if (s + L / 2 < e.len - 3 && s - L / 2 > 0.5 && !e.tac[lop_]) choXe.push({ e, s, loai });
        s += L + gian;
      }
    }
    /* Trần số xe: bỏ bớt ngẫu nhiên nhưng đều khắp. Quanh công trình đông hơn ngoài xa. */
    const p = {};
    for (const c of choXe) {
      tai(c.e, c.s, p);
      c.xa = Math.hypot(p.x - cx, p.z - cz) > 260;
    }
    for (const [xa, tran] of [[false, { oto: 32, xe_may: 56 }], [true, { oto: 14, xe_may: 20 }]])
      for (const lop of ["oto", "xe_may"]) {
        const nhom_ = choXe.filter(c => c.xa === xa && (mau_[c.loai].rong > 1) === (lop === "oto"));
        while (nhom_.length > tran[lop]) {
          const c = nhom_.splice(Math.floor(ng() * nhom_.length), 1)[0];
          choXe.splice(choXe.indexOf(c), 1);
        }
      }
    for (const c of choXe) {
      const x = taoXe(c.loai, { e: c.e, s: c.s });
      x.v = c.e.v * x.he_so * 0.75;
      mp.xe.push(x);
    }
    /* Xe dự phòng (đang ẩn) để thay cho xe từ trên cầu đi xuống. */
    noiXuong = (cong_cau || []).map(q => ({
      cong: q, e: do_thi.lan.find(e => e.nutDau.cong.oto?.cau === q && e.lop.includes("oto") && !e.tac.oto),
    })).filter(q => q.e);
    if (noiXuong.length)
      for (const loai of Object.keys(OTO).concat("xe16"))
        for (let k = 0; k < 3; k++) mp.xe.push(taoXe(loai, { e: noiXuong[0].e, an: true }));
    mp.xe.forEach((x, i) => { x.id = i; if (!x.an) keHoach(x, ng); });
    mp.can = { oto: 0, xe_may: 0 };
    for (const x of mp.xe) if (!x.an) mp.can[x.lop]++;
  }

  /* ── Xe đỗ (đứng yên) ───────────────────────────────────── */
  const do_ = [];
  const banDem = [];                                       // vùng đã có xe đỗ trên hè
  for (const c of mang.canh) {
    const d = c.d, o = {};
    for (const chieu_ of d.do_) {                          // ô đỗ dọc lề
      for (let s = c.a + c.eA.L + 7; s < c.b - c.eB.L - 7 && do_.length < 12;) {
        const loai = ng.theoTrong([["sedan", 3], ["hatch", 3], ["suv", 2], ["mpv", 2], ["pickup", 1]]);
        const L = mau_[loai].dai;
        tai(d, s + L / 2, o);
        const l = chieu_ * (d.hw - 1.08);
        const x = o.x - o.tz * l, z = o.z + o.tx * l;
        if (ng() < 0.55 && !trongHop(x, z, 3))
          do_.push(taoXe(loai, { x, z, yaw: Math.atan2(-o.tz * chieu_, o.tx * chieu_) }));
        s += L + ng.khoang(1.0, 4);
      }
    }
    /* Xe máy dựng trên vỉa hè, quay đầu vào trong, theo từng cụm. */
    if (d.he >= 2.4) {
      tai(d, (c.a + c.b) / 2, o);
      const phai = [-o.tz, o.tx];
      const ben = Math.abs(o.tx) > Math.abs(o.tz) ? (phai[1] < 0 ? 1 : -1) : (phai[0] * (o.x - cx) < 0 ? 1 : -1);
      for (let s = c.a + c.eA.L + 6 + ng() * 8; s < c.b - c.eB.L - 8; s += ng.khoang(14, 34)) {
        const so = 2 + Math.floor(ng() * 5);
        for (let k = 0; k < so && banDem.length < 34; k++) {
          tai(d, s + k * 0.82, o);
          const l = ben * (d.hw + 1.15);
          const x = o.x - o.tz * l, z = o.z + o.tx * l;
          if (s + k * 0.82 > c.b - c.eB.L - 5 || trongHop(x, z, 2) || trenDuong(x, z, 1.0, d)) continue;
          if (Math.hypot(x - may[0], z - may[2]) < 24 || oCot.some(q => Math.hypot(q[0] - x, q[1] - z) < 0.9)) continue;
          banDem.push(taoXe(ng() < 0.55 ? "ga_do" : "so_do", { x, z, yaw: Math.atan2(-o.tx * ben, -o.tz * ben) }));
        }
      }
    }
  }

  /* ── Người đi bộ ────────────────────────────────────────── */
  const nguoi = [];
  {
    const o = {};
    for (const c of mang.canh) {
      const d = c.d;
      if (d.he < 2.4) continue;
      const a = c.a + c.eA.L + 1, b = c.b - c.eB.L - 1;
      const a2 = Math.max(a, chieu(d, cx, cz).s - 75), b2 = Math.min(b, chieu(d, cx, cz).s + 75);
      if (b2 - a2 < 8) continue;
      for (const ben of [1, -1]) {
        /* Hai chiều đi trên hai vệt riêng, cùng vệt cùng tốc độ nên không đâm nhau. */
        for (const huong of [1, -1]) {
          const lech = ben * (d.hw + Math.min(d.he - 0.3, huong > 0 ? 2.12 : 2.68));
          const tocDo = ng.khoang(0.9, 1.35);
          const vong = 2 * (b2 - a2);
          let u = ng() * vong;
          const het = u + vong - 6;
          while (u < het && nguoi.length < 46) {
            u += ng.khoang(20, 75);
            if (u >= het) break;
            tai(d, (a2 + b2) / 2, o);
            if (trongHop(o.x - o.tz * lech, o.z + o.tx * lech, 1)) break;
            nguoi.push({
              d, a: a2, b: b2, lech, u: u % vong, v: tocDo, non: ng() < 0.3 ? 1 : 0,
              cao: ng.khoang(0.92, 1.05), mauB: mauRGB(ng.chon(MAU_AO)), yaw: null,
            });
          }
        }
      }
    }
  }

  /* ── InstancedMesh ──────────────────────────────────────── */
  const { moiLuoi, toMau, chiaLoai, datBanh, dongMesh, banhDong } = doiLuoi(nhom, giu, vlXe, mau_, banhOto, banhXM);
  chiaLoai(mp.xe, "xe", true);
  for (const { cong, e } of noiXuong)
    cong.xuong = th => {
      const x = mp.xe.find(o => o.an && o.loai === th.loai);
      if (!x || !mp._conCho(x, e, 0)) return false;
      x.mau.copy(th.mau);
      toMau(x.luoi, x.i, x);
      x.luoi.geometry.attributes.iMau.needsUpdate = true;
      mp._datXe(x, e, 0, th.v);
      const p = mp.diem(x, 0, {});
      x.du = [th.x - p.x, th.z - p.z];
      Object.assign(x, { px: th.x, pz: th.z, ti: 1 });        // chỗ đang đứng, trước khung vẽ kế tiếp
      return true;
    };
  chiaLoai([...do_, ...banDem], "do", false);

  const vBong = giu(vanBong());
  const vlBong = giu(new THREE.MeshBasicMaterial({
    color: 0x000000, map: vBong, transparent: true, opacity: 0.62, depthWrite: false, toneMapped: false,
  }));
  const geoBong = giu(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const tong = mp.xe.length + do_.length + banDem.length + nguoi.length;
  const bong = giu(new THREE.InstancedMesh(geoBong, vlBong, Math.max(1, tong)));
  bong.name = "gt_bong_gam";
  bong.frustumCulled = false;
  bong.count = tong;
  bong.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nhom.add(bong);

  const thanNguoi = [], chanNguoi = [];
  for (const non of [0, 1]) {
    const l = nguoi.filter(p => p.non === non);
    if (!l.length) continue;
    const g = giu(taoNguoi(!!non));
    const m = moiLuoi(g, l.length, `gt_nguoi_${non}`, true);
    l.forEach((p, i) => { p.luoi = m; p.i = i; toMau(m, i, p); });
    thanNguoi.push(m);
  }
  if (nguoi.length) {
    const g = giu(taoChan());
    const m = moiLuoi(g, nguoi.length * 2, "gt_nguoi_chan", true);
    nguoi.forEach((p, i) => { p.chan = m; p.ci = i * 2; });
    chanNguoi.push(m);
  }

  /* ── Đặt ma trận ────────────────────────────────────────── */
  const M = new THREE.Matrix4(), B = new THREE.Matrix4(), T = new THREE.Matrix4();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), vt = new THREE.Vector3(), co = new THREE.Vector3();
  const p1 = {}, p2 = {}, p3 = {};
  const dat = (ra, x, y, z, yaw, lan, ti = 1) => {
    q.setFromEuler(e.set(lan, yaw, 0, "YXZ"));
    return ra.compose(vt.set(x, y, z), q, co.setScalar(ti));
  };
  const datBong = (i, x, y, z, yaw, dai, rong) => {
    q.setFromEuler(e.set(0, yaw, 0));
    bong.setMatrixAt(i, M.compose(vt.set(x, y, z), q, co.set(dai, 1, rong)));
  };

  let iBong = 0;
  for (const x of [...do_, ...banDem]) {
    const tren = x.lop === "xe_may";
    const y = tren ? Y_HE : Y_DUONG;
    dat(B, x.x, y, x.z, x.yaw, tren ? ng.khoang(-0.08, -0.03) : 0);
    x.luoi.setMatrixAt(x.i, B);
    if (tren) x.di = 0;
    datBanh(x, 1, 0, B);
    datBong(mp.xe.length + iBong++, x.x, y + 0.012, x.z, x.yaw, x.dai * 1.16, x.rong * (tren ? 0.85 : 1.3));
  }

  /* Đèn pha, đèn hậu của xe đang chạy (xe đỗ thì tắt máy). */
  const den_xe = giu(vetDen(mp.xe.length));
  nhom.add(den_xe.nhom);

  const veXe = (du, dt) => {
    for (let i = 0; i < mp.xe.length; i++) {
      const x = mp.xe[i];
      let ti = x.an ? 0 : 1, yaw = x.yaw || 0, px = 0, pz = 0, lai = 0;
      if (!x.an) {
        const them = x.v * du;                              // nội suy giữa hai bước mô phỏng
        const nua = x.lop === "oto" ? x.m.truc / 2 : 0.6;
        mp.diem(x, them + nua, p1);
        mp.diem(x, them - nua, p2);
        px = (p1.x + p2.x) / 2; pz = (p1.z + p2.z) / 2;
        if (x.du) {                                          // vừa đổi từ cầu sang: nhập làn êm
          px += x.du[0]; pz += x.du[1];
          const con = Math.exp(-1.2 * dt);
          x.du = Math.hypot(...x.du) > 0.05 ? [x.du[0] * con, x.du[1] * con] : null;
        }
        const dx = p1.x - p2.x, dz = p1.z - p2.z;
        const moi = Math.atan2(-dz, dx);
        let dYaw = x.yaw === null || x.moi ? 0 : Math.atan2(Math.sin(moi - x.yaw), Math.cos(moi - x.yaw));
        yaw = x.yaw = moi;
        x.moi = false;
        const omega = dt > 0 ? dYaw / dt : 0;
        if (x.lop === "xe_may") {                           // nghiêng xe vào cua
          const dich = kep(-Math.atan(x.v * omega / G), -0.42, 0.42);
          x.nghieng += (dich - x.nghieng) * kep(dt * 7, 0, 1);
          lai = kep(x.v > 0.5 ? omega * x.m.truc / x.v : 0, -0.4, 0.4);
        } else if (x.v > 0.5) lai = kep(omega * x.m.truc / x.v, -0.5, 0.5);
        /* Chỉ mờ dần ở mép bản đồ; vào nhà thì tường che, giữa đường thì không bao giờ. */
        if (x.e.kieu === "lan") {
          if (!x.sap.length && x.e.nutCuoi.cong[x.lop]?.kieu === "mep")
            ti = Math.min(ti, kep((x.e.len - x.s - x.dai / 2) / 5, 0.01, 1));
          if (x.e.nutDau.cong[x.lop]?.kieu === "mep")
            ti = Math.min(ti, kep((x.s - x.dai / 2) / 5 + 0.02, 0, 1));
        }
      }
      dat(B, px, Y_DUONG, pz, yaw, x.lop === "xe_may" ? x.nghieng : 0, ti);
      x.luoi.setMatrixAt(x.i, B);
      datBanh(x, ti, lai, B);
      datBong(i, px, Y_BONG, pz, yaw, x.dai * 1.2 * ti, x.rong * (x.lop === "xe_may" ? 0.95 : 1.34) * ti);
      den_xe.dat(i, px, Y_DUONG, pz, yaw, 0, x.dai, x.lop === "xe_may", ti);
      x.px = px; x.pz = pz; x.ti = ti;
    }
    for (const m of dongMesh) m.instanceMatrix.needsUpdate = true;
    for (const m of banhDong) m.instanceMatrix.needsUpdate = true;
    den_xe.xong();
  };

  const veNguoi = (t, dt) => {
    const o = p3;
    for (let i = 0; i < nguoi.length; i++) {
      const p = nguoi[i];
      const L = p.b - p.a;
      p.u = (p.u + p.v * dt) % (2 * L);
      const di = p.u < L;
      const s = di ? p.a + p.u : p.b - (p.u - L);
      tai(p.d, s, o);
      const x = o.x - o.tz * p.lech, z = o.z + o.tx * p.lech;
      const moi = Math.atan2(di ? -o.tz : o.tz, di ? o.tx : -o.tx);
      if (p.yaw === null) p.yaw = moi;
      else p.yaw += Math.atan2(Math.sin(moi - p.yaw), Math.cos(moi - p.yaw)) * kep(dt * 5, 0, 1);
      const buoc = p.u / (0.68 * p.cao) * Math.PI;
      const nhun = Math.abs(Math.cos(buoc)) * 0.035;
      dat(B, x, Y_HE - 0.012 + nhun * p.cao, z, p.yaw, 0, p.cao);
      p.luoi.setMatrixAt(p.i, B);
      for (const [k, ben] of [[0, 1], [1, -1]]) {
        q.setFromEuler(e.set(0, 0, Math.sin(buoc) * 0.46 * ben));
        T.compose(vt.set(0, 0.87, ben * 0.085), q, co.setScalar(1));
        p.chan.setMatrixAt(p.ci + k, M.multiplyMatrices(B, T));
      }
      datBong(mp.xe.length + do_.length + banDem.length + i, x, Y_HE + 0.012, z, p.yaw, 0.6, 0.6);
    }
  };

  /* ── Bóng đổ tự thích ứng với trình xem ─────────────────── */
  let bongDong = false;
  if (asphalt)
    asphalt.onBeforeRender = renderer => {
      const muon = nhom.userData.bong_dong ?? renderer.shadowMap.autoUpdate;
      if (muon === bongDong) return;
      bongDong = muon;
      for (const m of dongMesh) m.castShadow = muon;
    };

  /* ── Vòng cập nhật ──────────────────────────────────────── */
  let du = 0, thoiGian = 0;
  let huyRoi = false;
  const capNhat = dt => {
    if (huyRoi || !(dt > 0)) return;
    dt = Math.min(dt, 0.25);                    // thẻ bị ẩn rồi mở lại: không nhảy cóc
    du += dt;
    thoiGian += dt;
    while (du >= BUOC - 1e-9) { mp.buoc(BUOC); du -= BUOC; }
    du = Math.max(0, du);
    veXe(du, dt);
    veNguoi(thoiGian, dt);
    bong.instanceMatrix.needsUpdate = true;
  };

  mp._chiem();
  veXe(0, 0);
  veNguoi(0, 0);
  bong.instanceMatrix.needsUpdate = true;

  const huy = () => {
    if (huyRoi) return;
    huyRoi = true;
    nhom.removeFromParent();
    for (const x of kho) x.dispose();
    kho.clear();
    nhom.clear();
  };

  /* Số liệu cho việc kiểm thử và gỡ lỗi. */
  nhom.userData.kiem = () => ({
    xe: mp.xe.map(x => ({ id: x.id, loai: x.loai, an: x.an, x: x.px, z: x.pz, yaw: x.yaw, dai: x.dai, rong: x.rong,
                          v: x.v, ti: x.ti, cho: x.t_cho, di: x.di })),
    do: [...do_, ...banDem].map(x => ({ loai: x.loai, x: x.x, z: x.z, yaw: x.yaw, dai: x.dai, rong: x.rong })),
    nguoi: nguoi.length, tu_cuu: mp.tu_cuu,
    nut: mang.nut.filter(n => n.dau.length >= 3).map(n => [n.x, n.z]),
    duong: mang.duong.map(d => ({ pts: d.pts, hw: d.hw, he: d.he })),
  });

  return { nhom, capNhat, datToi, huy, so_xe: mp.xe.length + do_.length + banDem.length };
}

/* ═════════════════════════════ Xe trên mặt cầu ════════════════════════════ */

/* Gia tốc theo mô hình bám đuôi IDM; ``khe`` là khoảng trống tới xe trước, ``vt`` tốc độ xe đó. */
function giaToc(lai, v, v0, khe, vt) {
  const s = lai.s0 + Math.max(0, v * lai.T + v * (v - vt) / (2 * Math.sqrt(lai.a * lai.b)));
  return lai.a * (1 - (v / v0) ** 4 - (khe < 1e8 ? (s / Math.max(khe, 0.1)) ** 2 : 0));
}

/*
 * Mỗi chiều cầu là một đoạn có 1–2 làn: làn 0 sát giữa cầu để vượt, làn cuối sát lan can để đi.
 * Xe chỉ sang làn khi trước và sau ở làn ấy đủ trống; đang sang thì giữ cả hai làn, nên không xe
 * nào đi xuyên qua xe nào. Đầu cầu ngoài bản đồ là lối xe đi vào, đi ra; đầu cầu nằm trong bản đồ
 * thì xe lên, xuống đường ở đó (chưa nối được đường thì quay đầu).
 */
class MoPhongCau {
  constructor(chieu, ng) { this.chieu = chieu; this.ng = ng; this.xe = []; }

  /* Xe gần nhất phía trước (``truoc``) hoặc phía sau trong làn ``j``: [khoảng trống, xe]. */
  _gan(x, j, truoc) {
    let cach = Infinity, ai = null;
    for (const o of this.xe) {
      if (o === x || o.an || o.huong !== x.huong || (o.lan !== j && o.cu !== j)) continue;
      const d = truoc ? o.s - x.s : x.s - o.s;
      if (d >= 0 && d < cach) { cach = d; ai = o; }
    }
    return [ai ? cach - (ai.dai + x.dai) / 2 : 1e9, ai];
  }

  /* Gia tốc và khoảng trống nhỏ nhất xét trên mọi làn xe đang chiếm. */
  _bam(x) {
    let a = Infinity, khe = 1e9;
    for (const j of x.cu === null ? [x.lan] : [x.lan, x.cu]) {
      const [k, t] = this._gan(x, j, true);
      a = Math.min(a, giaToc(x.lai, x.v, x.v0, k, t ? t.v : x.v0));
      khe = Math.min(khe, k);
    }
    return [a, khe];
  }

  _xetSangLan(x) {
    const c = this.chieu[x.huong], j = 1 - x.lan;
    if (x.cu !== null || x.cho > 0 || c.lech.length < 2) return;
    const [kt, truoc] = this._gan(x, j, true), [ks, sau] = this._gan(x, j, false);
    if (kt < x.lai.s0 + x.v * 0.8 || (sau && ks < sau.lai.s0 + sau.v * 0.8)) return;
    if (sau && giaToc(sau.lai, sau.v, sau.v0, ks, x.v) < -2) return;     // không ép xe sau phanh gấp
    const [kh, tr] = this._gan(x, x.lan, true);
    const hien = giaToc(x.lai, x.v, x.v0, kh, tr ? tr.v : x.v0);
    const moi = giaToc(x.lai, x.v, x.v0, kt, truoc ? truoc.v : x.v0);
    const vuot = x.lan === c.lech.length - 1 && tr && tr.v < x.v0 - 1 && moi > hien + 0.4;
    const ve = x.lan === 0 && moi > hien - 0.15 && kt > x.v * 2.5;       // thoáng thì trả làn vượt
    if (vuot || ve) { x.cu = x.lan; x.lan = j; x.cho = 4; }
  }

  /* Điểm trên tim làn ngoài cùng ở đầu (``cuoi``: cuối) một chiều cầu. */
  diemDau(c, cuoi) {
    const i = (c.h > 0) === cuoi ? c.d.length - 1 : 0, k = i ? i - 1 : 1;
    const tx = (c.d[i].x - c.d[k].x) * (i ? 1 : -1) * c.h, tz = (c.d[i].z - c.d[k].z) * (i ? 1 : -1) * c.h;
    const n = Math.hypot(tx, tz) || 1, l = c.lech[c.lech.length - 1];
    return [c.d[i].x - tz / n * l, c.d[i].z + tx / n * l];
  }

  /* Đặt xe vào đầu một chiều; trả false nếu chỗ ấy đang có xe. */
  _vao(x, huong, v) {
    const c = this.chieu[huong], lan = c.lech.length - 1;
    if (this.xe.some(o => !o.an && o.huong === huong && (o.lan === lan || o.cu === lan)
      && o.s < (o.dai + x.dai) / 2 + 6)) return false;
    Object.assign(x, { an: false, huong, s: 0, lan, cu: null, ngang: c.lech[lan], lech_v: 0, v, cho: 2, du: null });
    return true;
  }

  /* Xe đã ra khỏi cảnh vào lại từ một đầu cầu ngoài bản đồ. */
  _vaoLai(x, h, thieu) {
    x.hen -= h;
    if (x.hen > 0 || !thieu) return false;
    const ds = this.chieu.map((c, i) => i).filter(i => !this.chieu[i].dau.trong);
    if (ds.length && this._vao(x, this.ng.chon(ds), x.v0 * 0.8)) return true;
    x.hen = ds.length ? 0.5 : 5;
    return false;
  }

  /* Xe từ dưới đường lên cầu ở ``cong``: dùng một xe đang ẩn cùng loại, cùng màu. */
  lenCau(cong, th) {
    const huong = this.chieu.findIndex(c => c.dau === cong);
    const x = this.xe.find(o => o.an && o.loai === th.loai);
    if (huong < 0 || !x || !this._vao(x, huong, th.v)) return false;
    x.mau.copy(th.mau);
    x.to_lai = true;
    const [px, pz] = this.diemDau(this.chieu[huong], false);
    x.du = [th.x - px, th.z - pz];
    Object.assign(x, { px: th.x, pz: th.z, ti: 1 });
    return true;
  }

  _an(x) {
    x.an = true;
    x.hen = this.ng.khoang(0.5, 4);
  }

  _toiCuoi(x) {
    const c = this.chieu[x.huong], cong = c.cuoi;
    const cho = () => { x.s = c.dai; x.v = 0; };
    if (!cong.trong) return this._an(x);                                 // đi khỏi bản đồ
    const [px, pz] = this.diemDau(c, true);
    if (cong.xuong) {
      if (cong.xuong({ loai: x.loai, mau: x.mau, v: x.v, x: px, z: pz })) return this._an(x);
      return cho();
    }
    const nguoc = this.chieu.findIndex(k => k.dau === cong);             // quay đầu
    if (nguoc < 0) return this._an(x);
    if (!this._vao(x, nguoc, Math.min(x.v, 4))) return cho();
    const [qx, qz] = this.diemDau(this.chieu[nguoc], false);
    x.du = [px - qx, pz - qz];
    return undefined;
  }

  buoc(h) {
    let dang = this.xe.filter(x => !x.an).length;
    for (const x of this.xe) if (x.an && this._vaoLai(x, h, dang < this.can)) dang++;
    for (const x of this.xe) if (!x.an) this._xetSangLan(x);
    for (const x of this.xe) {
      if (x.an) continue;
      const c = this.chieu[x.huong];
      const [a, khe] = this._bam(x);
      x.v = Math.max(0, x.v + Math.max(-7, a) * h);
      const ds = Math.min(x.v * h, Math.max(0, khe - 0.5));             // không bao giờ lấn xe trước
      if (ds < x.v * h) x.v = ds / h;
      x.s += ds;
      x.di += ds;
      const dich = c.lech[x.lan], buoc = kep(dich - x.ngang, -1.5 * h, 1.5 * h);
      x.ngang += buoc;
      x.lech_v = buoc / h;
      if (x.cu !== null && Math.abs(dich - x.ngang) < 0.15) x.cu = null;
      x.cho = Math.max(0, x.cho - h);
      if (x.s >= c.dai) this._toiCuoi(x);
    }
  }
}

/** Xe chạy trên các mặt cầu nâng cao: ``cau`` là ``[{diem: [[x, y, z]], rong, mot_chieu}]``,
 * ``vung`` là ``{x, z, r}`` của bản đồ. ``cong`` trả về là các đầu cầu nằm trong bản đồ. */
export function dungXeCau(cau, { vung, hat_giong = 5 } = {}) {
  const ng = taoNgauNhien(hat_giong);
  const nhom = new THREE.Group();
  nhom.name = "giao_thong_cau";
  const kho = new Set();
  const giu = x => (kho.add(x), x);

  const chieu = [], cong = [];
  for (const c of cau || []) {
    const d = c.diem.map(p => new THREE.Vector3(...p)), moc = [0];
    for (let i = 1; i < d.length; i++) moc.push(moc[i - 1] + d[i].distanceTo(d[i - 1]));
    const hai = (c.mot_chieu ? c.rong - 1 : c.rong / 2 - 0.8) >= 6.4;     // đủ chỗ cho hai làn
    const lech = c.mot_chieu ? (hai ? [-1.75, 1.75] : [0]) : (hai ? [1.75, 5.0] : [c.rong / 4]);
    const dau_cau = [d[0], d[d.length - 1]].map(p => ({ x: p.x, z: p.z, trong: trongBanDo(vung, p.x, p.z) }));
    cong.push(...dau_cau.filter(q => q.trong));
    for (const h of c.mot_chieu ? [1] : [1, -1])
      chieu.push({ d, moc, dai: moc.at(-1), h, lech, dau: dau_cau[h > 0 ? 0 : 1], cuoi: dau_cau[h > 0 ? 1 : 0] });
  }

  const mau_ = {
    sedan: taoOto(OTO.sedan), taxi: taoOto(OTO.taxi), hatch: taoOto(OTO.hatch), suv: taoOto(OTO.suv),
    mpv: taoOto(OTO.mpv), pickup: taoOto(OTO.pickup), xe16: taoXe16(),
  };
  Object.values(mau_).forEach(m => giu(m.geo));
  const banhOto = taoBanhOto();
  giu(banhOto.geo);

  const mp = new MoPhongCau(chieu, taoNgauNhien(hat_giong * 31 + 7));
  for (const q of cong) q.len = th => mp.lenCau(q, th);
  const taoXe = (loai, th) => {
    const m = mau_[loai];
    const v0 = loai === "xe16" ? ng.khoang(9, 12) : ng.khoang(9.5, 15.5);
    return {
      huong: 0, s: 0, v0, v: v0 * 0.8, loai, lop: "oto", m, dai: m.dai, rong: m.rong,
      lai: KIEU_LAI.oto, lan: 0, cu: null, ngang: 0, lech_v: 0, cho: 0, di: ng() * 10, an: false, hen: 0,
      mau: new THREE.Color(loai === "taxi" ? ng.theoTrong(MAU_TAXI) : ng.theoTrong(MAU_OTO)), ...th,
    };
  };
  chieu.forEach((c, huong) => {
    const dau = ng() * 30;
    for (let s = dau; s < c.dai - 5; s += 30 + ng() * 55) {
      const loai = ng.theoTrong([["sedan", 24], ["hatch", 15], ["suv", 20], ["mpv", 12], ["taxi", 13],
                                 ["pickup", 7], ["xe16", 10]]);
      const lan = ng() < 0.75 ? c.lech.length - 1 : 0;
      const x = taoXe(loai, { huong, s, lan, ngang: c.lech[lan], cho: ng() * 3 });
      mp.xe.push(x);
    }
  });
  if (cong.length)                                         // xe dự phòng cho xe từ đường lên
    for (const loai of Object.keys(mau_))
      for (let k = 0; k < 3; k++) mp.xe.push(taoXe(loai, { an: true }));

  mp.can = mp.xe.filter(x => !x.an).length;
  const toi = { value: 0 };
  const vlXe = giu(vatLieuXe(toi));
  const doi = doiLuoi(nhom, giu, vlXe, mau_, banhOto, null);
  doi.chiaLoai(mp.xe, "cau", true);
  const vBong = giu(vanBong());
  const vlBong = giu(new THREE.MeshBasicMaterial({
    color: 0x000000, map: vBong, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false,
  }));
  const bong = giu(new THREE.InstancedMesh(giu(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)),
    vlBong, Math.max(1, mp.xe.length)));
  bong.count = mp.xe.length;
  bong.frustumCulled = false;
  const den = giu(vetDen(mp.xe.length));
  nhom.add(bong, den.nhom);

  const B = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const p = new THREE.Vector3(), u = new THREE.Vector3(), co = new THREE.Vector3();
  const ve = (troi = 0) => {
    mp.xe.forEach((x, i) => {
      if (x.an) {
        B.makeScale(0, 0, 0);
        x.luoi.setMatrixAt(x.i, B);
        doi.datBanh(x, 0, 0, B);
        bong.setMatrixAt(i, B);
        den.dat(i, 0, 0, 0, 0, 0, x.dai, false, 0);
        x.ti = 0;
        return;
      }
      if (x.to_lai) {
        doi.toMau(x.luoi, x.i, x);
        x.luoi.geometry.attributes.iMau.needsUpdate = true;
        x.to_lai = false;
      }
      const c = chieu[x.huong];
      const s = Math.min(c.dai, c.h > 0 ? x.s : c.dai - x.s);      // quãng tính từ đầu đường cầu
      let k = 1;
      while (k < c.moc.length - 1 && c.moc[k] < s) k++;
      p.lerpVectors(c.d[k - 1], c.d[k], (s - c.moc[k - 1]) / (c.moc[k] - c.moc[k - 1] || 1));
      u.subVectors(c.d[k], c.d[k - 1]).normalize().multiplyScalar(c.h);
      const n = Math.hypot(u.x, u.z) || 1;
      p.x += -u.z / n * x.ngang;                           // lệch dương là về bên phải chiều chạy
      p.z += u.x / n * x.ngang;
      p.y += 0.02;
      if (x.du) {                                          // vừa đổi từ đường lên: nhập làn êm
        p.x += x.du[0]; p.z += x.du[1];
        const con = Math.exp(-1.2 * troi);
        x.du = Math.hypot(...x.du) > 0.05 ? [x.du[0] * con, x.du[1] * con] : null;
      }
      const yaw = Math.atan2(-u.z, u.x) - Math.atan(x.lech_v / Math.max(x.v, 4));
      const doc = Math.asin(kep(u.y, -1, 1));
      /* Chỉ hiện dần, mờ dần ở đầu cầu ngoài bản đồ. */
      const ti = kep(Math.min(c.dau.trong ? 99 : x.s, c.cuoi.trong ? 99 : c.dai - x.s) / 8, 0.01, 1);
      B.compose(p, q.setFromEuler(e.set(0, yaw, doc, "YZX")), co.setScalar(ti));
      x.luoi.setMatrixAt(x.i, B);
      doi.datBanh(x, ti, kep(-x.lech_v / Math.max(x.v, 4) * 2, -0.4, 0.4), B);
      den.dat(i, p.x, p.y, p.z, yaw, doc, x.dai, false, ti);
      Object.assign(x, { px: p.x, py: p.y, pz: p.z, yaw, ti });
      p.y += 0.012;
      B.compose(p, q, co.set(x.dai * 1.2 * ti, 1, x.rong * 1.34 * ti));
      bong.setMatrixAt(i, B);
    });
    for (const m of [...doi.dongMesh, ...doi.banhDong, bong]) m.instanceMatrix.needsUpdate = true;
    den.xong();
  };

  let du = 0, huyRoi = false;
  ve();
  nhom.userData.kiem = () => ({
    xe: mp.xe.map(x => ({ an: x.an, huong: x.huong, lan: x.lan, sang: x.cu !== null, s: x.s, v: x.v, v0: x.v0,
                          x: x.px, y: x.py, z: x.pz, yaw: x.yaw, dai: x.dai, rong: x.rong, ti: x.ti })),
  });
  return {
    nhom,
    cong,
    so_xe: mp.xe.filter(x => !x.an).length,
    capNhat(dt) {
      if (huyRoi || !(dt > 0)) return;
      du += Math.min(dt, 0.25);
      while (du >= BUOC - 1e-9) { mp.buoc(BUOC); du -= BUOC; }
      du = Math.max(0, du);
      ve(Math.min(dt, 0.25));
    },
    datToi(t) { toi.value = t; den.datToi(t); },
    huy() {
      if (huyRoi) return;
      huyRoi = true;
      nhom.removeFromParent();
      for (const x of kho) x.dispose();
      kho.clear();
      nhom.clear();
    },
  };
}
