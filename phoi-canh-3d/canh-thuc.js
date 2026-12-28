/**
 * Cảnh 3D "như thật" cho trang "Dựng từ ảnh".
 *
 * Máy chủ gửi khối hình (`.glb`) với tên nút nói rõ đó là kính, gờ, đá, cột…
 * Ở đây mỗi tên được gán một vật liệu tính riêng: trời có mây, kính soi đúng
 * trời và nhà xung quanh, từng ô kính lệch nhau một chút như kính thật, tường đá
 * có mạch, cỏ và gạch lát vẽ bằng canvas, cây dựng lại từng cành từng lá.
 *
 * Mọi thứ viết trên lõi Three.js, không dùng thêm thư viện hay tệp ảnh nào.
 * Giao diện công khai giống `Canh3D` để trang dùng thay được ngay.
 */

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { denCau, denKhuonVien, denTrangTri, denXa } from "./den-dem.js";
import { BayXem, luoiCao } from "./bay.js";
import { LOP_SOI, PhanChieu, bongCau, choCo, loiTan, rungCay, thamCo, vatLoiTan, vatNuoc } from "./thien-nhien.js";

/* ── Ánh sáng và màu ─────────────────────────────────────────── */

const MAU_CHAN_TROI = "#b4d7fb";

/* Màu trời (chân trời → đỉnh đầu), mặt đất ngoài tầm nhìn, mây và quầng nắng ở ba thời điểm. */
const TROI_NGAY = ["#cfe6fd", "#8ac4fc", "#469dfa", "#2d8cf1", "#1462c8", "#8fa3ae", "#ffffff"];
const TROI_CHIEU = ["#ffc58c", "#f4a981", "#a58fc0", "#5e76b8", "#2b478a", "#63616b", "#ffc7a8"];
const TROI_DEM = ["#3a3f5c", "#1f2a4c", "#111c39", "#0b122a", "#060b1b", "#10141d", "#262d42"];

/* Đèn ban đêm của công trình (khu văn phòng): một màu trắng đồng bộ. Nhà lân cận, đèn đường,
   đèn xe có màu riêng, không lấy theo đây. */
const DEN_VP = "vec3(0.86, 0.93, 1.0)";
const DEN_HANH_LANG = "vec3(1.0, 0.70, 0.32)";   // đèn vàng ở hành lang giữa mỗi mặt nhà
const TI_LE_PHONG_BAT = 0.62;                    // không phải phòng nào cũng còn người làm

/** 0 → 1 mượt khi ``x`` đi từ ``a`` tới ``b`` (``a`` lớn hơn ``b`` thì đi ngược). */
const muot = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const pha = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

/* Ánh xạ tông: giữ đúng màu gốc ở vùng giữa (kiểu "trung tính" của Khronos),
   chỉ nén vùng chói, rồi đậm màu thêm một chút cho giống ảnh chụp đã chỉnh. */
const TONG_MAU = `vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure;
  float x = min( color.r, min( color.g, color.b ) );
  float lech = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= lech * 0.7;
  float dinh = max( color.r, max( color.g, color.b ) );
  const float NEN = 0.76;
  if ( dinh >= NEN ) {
    float d = 1.0 - NEN;
    float moi = 1.0 - d * d / ( dinh + d - NEN );
    color *= moi / dinh;
    float g = 1.0 - 1.0 / ( 0.15 * ( dinh - moi ) + 1.0 );
    color = mix( color, vec3( moi ), g );
  }
  float sang = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  return clamp( mix( vec3( sang ), color, 1.07 ), 0.0, 1.0 );
}`;

/* ── Nhiễu và số ngẫu nhiên ──────────────────────────────────── */

function boSo(hat) {
  let s = hat >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GLSL_NHIEU = `
float bam21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float nhieu(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bam21(i), bam21(i + vec2(1.0, 0.0)), f.x),
             mix(bam21(i + vec2(0.0, 1.0)), bam21(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

/* ── Trời ────────────────────────────────────────────────────── */

const TROI_V = `
varying vec3 vHuong;
void main(){
  vHuong = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const TROI_F = `
uniform vec3 uNang; uniform float uManh;
uniform vec3 c0, c1, c2, c3, c4, uDat, uMay, uDia;
varying vec3 vHuong;
${GLSL_NHIEU}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) { s += a * nhieu(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return s;
}
void main(){
  vec3 d = normalize(vHuong);
  float e = degrees(asin(clamp(d.y, -1.0, 1.0)));
  vec3 c = mix(c0, c1, smoothstep(-1.0, 11.0, e));
  c = mix(c, c2, smoothstep(9.0, 28.0, e));
  c = mix(c, c3, smoothstep(26.0, 42.0, e));
  c = mix(c, c4, smoothstep(40.0, 88.0, e));
  // Mây: từng cụm tơi, rìa rách, kéo ngang theo gió.
  vec2 p = d.xz / (max(d.y, 0.0) + 0.22);
  vec2 q = vec2(fbm(p * 2.1), fbm(p * 2.1 + 5.2));
  float khoi = fbm(p * vec2(1.7, 2.9) + q * 2.2 + 3.1);
  float ria = fbm(p * vec2(9.0, 15.0) + q * 5.0);
  float phu = smoothstep(0.50, 0.80, khoi + (ria - 0.5) * 0.55);
  float trai = smoothstep(0.30, -0.40, d.x);                 // ảnh mẫu: mây dồn bên trái
  phu *= mix(0.42, 1.0, trai);
  float ti = fbm(p * vec2(2.2, 11.0) + q * 1.3 + 11.0);      // mây ti mỏng
  phu = max(phu, smoothstep(0.60, 0.92, ti) * 0.30 * mix(0.35, 1.0, trai));
  phu *= smoothstep(0.015, 0.16, d.y) * (1.0 - smoothstep(0.75, 0.98, d.y) * 0.6);
  vec3 may = mix(vec3(0.50, 0.66, 0.90), vec3(0.93, 0.95, 0.98), smoothstep(0.55, 0.9, khoi + (ria - 0.5) * 0.3));
  c = mix(c, may * uMay * uManh, clamp(phu, 0.0, 1.0) * 0.93);
  float s = max(dot(d, uNang), 0.0);
  c += uDia * (pow(s, 10.0) * 0.10 + pow(s, 900.0) * (uManh - 1.0) * 60.0);
  c = mix(c, uDat, smoothstep(0.0, -0.06, d.y));
  gl_FragColor = vec4(c, 1.0);
}`;

function vatTroi(nang, manh) {
  const m = (h) => ({ value: new THREE.Color(h) });
  return new THREE.ShaderMaterial({
    vertexShader: TROI_V, fragmentShader: TROI_F, side: THREE.BackSide, depthWrite: false,
    uniforms: {
      uNang: { value: nang }, uManh: { value: manh },
      c0: m(TROI_NGAY[0]), c1: m(TROI_NGAY[1]), c2: m(TROI_NGAY[2]), c3: m(TROI_NGAY[3]), c4: m(TROI_NGAY[4]),
      uDat: m(TROI_NGAY[5]), uMay: m(TROI_NGAY[6]),
      uDia: { value: new THREE.Color().setRGB(1.0, 0.88, 0.66) },
    },
  });
}

/* ── Ảnh vẽ bằng canvas ──────────────────────────────────────── */

function khungVe(rong, cao = rong) {
  const c = document.createElement("canvas");
  c.width = rong; c.height = cao;
  return [c, c.getContext("2d")];
}

function lapLai(c, dang_huong) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = dang_huong;
  return t;
}

/** Cỏ: hàng vạn lá ngắn; ô lặp 5 m. Vẽ tràn mép để ghép không thấy đường nối. */
function anhCo(dh) {
  const N = 1024, [c, g] = khungVe(N), r = boSo(11);
  g.fillStyle = "#779b2f";
  g.fillRect(0, 0, N, N);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `hsla(${68 + r() * 22},${50 + r() * 20}%,${28 + r() * 22}%,0.22)`;
    const x = r() * N, y = r() * N;
    for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) {
      g.beginPath(); g.arc(x + dx, y + dy, 4 + r() * 12, 0, 7); g.fill();
    }
  }
  g.lineCap = "round";
  for (let i = 0; i < 26000; i++) {
    const x = r() * N, y = r() * N, a = -Math.PI / 2 + (r() - 0.5) * 1.6, d = 5 + r() * 11;
    g.strokeStyle = `hsl(${62 + r() * 30},${52 + r() * 28}%,${27 + r() * 34}%)`;
    g.lineWidth = 1 + r() * 1.4;
    const ex = Math.cos(a) * d, ey = Math.sin(a) * d;
    for (const [dx, dy] of [[0, 0], [x < 20 ? N : x > N - 20 ? -N : 0, 0], [0, y < 20 ? N : y > N - 20 ? -N : 0]]) {
      g.beginPath(); g.moveTo(x + dx, y + dy); g.lineTo(x + dx + ex, y + dy + ey); g.stroke();
    }
  }
  return lapLai(c, dh);
}

/** Gạch lát vỉa hè 60 × 30 cm; ô lặp 2,4 m. */
function anhGach(dh) {
  const N = 512, [c, g] = khungVe(N), r = boSo(23);
  g.fillStyle = "#8f8a80";
  g.fillRect(0, 0, N, N);
  const w = N / 4, h = N / 8;
  for (let j = 0; j < 8; j++)
    for (let i = -1; i < 4; i++) {
      const s = 72 + r() * 9;
      g.fillStyle = `hsl(${32 + r() * 12},${8 + r() * 8}%,${s}%)`;
      g.fillRect(i * w + (j % 2) * w / 2 + 1.5, j * h + 1.5, w - 3, h - 3);
    }
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = r() < 0.5 ? "rgba(70,60,50,.18)" : "rgba(255,255,250,.2)";
    g.fillRect(r() * N, r() * N, 1.5, 1.5);
  }
  return lapLai(c, dh);
}

/** Ô cửa của nhà ở xa (chỉ để làm nền chân trời và cho kính soi). */
function anhNhaXa(dh, hat) {
  const N = 256, [c, g] = khungVe(N), r = boSo(hat);
  g.fillStyle = "#e4e2dd";
  g.fillRect(0, 0, N, N);
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `hsl(212,${28 + r() * 22}%,${30 + r() * 26}%)`;
      g.fillRect(i * 32 + 5, j * 32 + 8, 22, 17);
    }
  return lapLai(c, dh);
}

/** Một nhánh lá trên nền trong suốt; trả DataTexture để mép lá không viền đen. */
function anhLa(dh, hat, tone) {
  const N = 256, [, g] = khungVe(N), r = boSo(hat);
  g.lineCap = "round";
  const la = (x, y, goc, dai) => {
    g.save();
    g.translate(x, y);
    g.rotate(goc);
    const sang = tone.sang + r() * 20;
    g.fillStyle = `hsl(${tone.sac + r() * 18},${tone.bao + r() * 14}%,${sang}%)`;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(dai * 0.45, -dai * 0.34, dai, 0);
    g.quadraticCurveTo(dai * 0.45, dai * 0.34, 0, 0);
    g.fill();
    g.strokeStyle = `hsla(${tone.sac},50%,${sang + 18}%,.8)`;
    g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(dai * 0.85, 0); g.stroke();
    g.restore();
  };
  for (let n = 0; n < 9; n++) {
    const a = (n / 9) * Math.PI * 2 + r(), d = 30 + r() * 68;
    const x = N / 2 + Math.cos(a) * d, y = N / 2 + Math.sin(a) * d;
    g.strokeStyle = "#6b5a36";
    g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(N / 2, N / 2); g.lineTo(x, y); g.stroke();
    for (let k = 0; k < 7; k++) {
      const s = 0.3 + (k / 7) * 0.75;
      la(N / 2 + (x - N / 2) * s, N / 2 + (y - N / 2) * s,
         a + (k % 2 ? 1 : -1) * (0.5 + r() * 0.7), 24 + r() * 18);
    }
  }
  const du = g.getImageData(0, 0, N, N).data;
  const nen = new THREE.Color().setHSL((tone.sac + 9) / 360, tone.bao / 100, (tone.sang + 8) / 100,
    THREE.SRGBColorSpace).getHex(THREE.SRGBColorSpace);
  for (let i = 0; i < du.length; i += 4)
    if (du[i + 3] < 8) { du[i] = nen >> 16; du[i + 1] = (nen >> 8) & 255; du[i + 2] = nen & 255; }
  const t = new THREE.DataTexture(new Uint8Array(du.buffer), N, N);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.min(4, dh);
  t.needsUpdate = true;
  return t;
}

/* ── Hình học phụ ────────────────────────────────────────────── */

function hinh(vi_tri, phap, them = {}, chi = null) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(vi_tri, 3));
  if (phap) g.setAttribute("normal", new THREE.Float32BufferAttribute(phap, 3));
  for (const [ten, [mang, co]] of Object.entries(them))
    g.setAttribute(ten, new THREE.Float32BufferAttribute(mang, co));
  if (chi) g.setIndex(chi);
  if (!phap) g.computeVertexNormals();
  return g;
}

function chiSoTu(so) {
  const chi = [];
  for (let i = 0; i < so; i++) chi.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  return chi;
}

/* Khối của máy chủ gom từ các tấm 4 đỉnh nối tiếp nhau (chân a, chân b, đỉnh b, đỉnh a). */
function cacTam(geo) {
  const p = geo.attributes.position, ra = [];
  if (p.count % 4) return ra;
  for (let i = 0; i < p.count; i += 4) {
    const d = [0, 1, 2, 3].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
    ra.push(d);
  }
  return ra;
}

/*
 * Đèn đêm của từng ô kính: trả hàm ``(tấm, loại, cao độ sàn) → 0 tắt · 1 bật · 2 hành lang``.
 * Các tấm chung mép ở cùng cao độ là một khối nhà; hành lang là dải giữa mỗi mặt khối, theo
 * đúng hai trục của khối; phần còn lại chia phòng rộng cỡ 5 m, phòng bật phòng tắt.
 */
function phongDem(kinh) {
  const cha = kinh.map((_, i) => i);
  const goc = (i) => { while (cha[i] !== i) i = cha[i] = cha[cha[i]]; return i; };
  const moc = new Map();
  kinh.forEach(({ d }, i) => {
    for (const p of [d[0], d[1]]) {
      const k = `${Math.round(p.x * 5)},${Math.round(p.z * 5)},${Math.round(d[0].y * 2)}`;
      if (moc.has(k)) cha[goc(i)] = goc(moc.get(k));
      else moc.set(k, i);
    }
  });
  const phap = ([a, b]) => {
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [(b.z - a.z) / l, -(b.x - a.x) / l, l];
  };
  // Trục của khối: hướng pháp tuyến trội, gộp bốn phía vuông góc làm một.
  const khoi = new Map();
  kinh.forEach(({ d }, i) => {
    const k = goc(i);
    if (!khoi.has(k)) khoi.set(k, { c: 0, s: 0, diem: [] });
    const o = khoi.get(k), [nx, nz, l] = phap(d), g = Math.atan2(nz, nx) * 4;
    o.c += l * Math.cos(g);
    o.s += l * Math.sin(g);
    o.diem.push(d[0], d[1]);
  });
  for (const o of khoi.values()) {
    const g = Math.atan2(o.s, o.c) / 4;
    o.u = [Math.cos(g), Math.sin(g)];
    o.v = [-o.u[1], o.u[0]];
    for (const t of ["u", "v"]) {
      let nho = Infinity, lon = -Infinity;
      for (const p of o.diem) {
        const s = p.x * o[t][0] + p.z * o[t][1];
        nho = Math.min(nho, s);
        lon = Math.max(lon, s);
      }
      o[`${t}_giua`] = (nho + lon) / 2;
      o[`${t}_dai`] = lon - nho;
    }
  }
  const so = new Map(kinh.map((k, i) => [k.d, i])), r = boSo(131), phong = new Map();
  return (d, loai, san) => {
    if (loai === 2) return 1;                       // sảnh tầng trệt luôn sáng
    const k = goc(so.get(d)), o = khoi.get(k), [nx, nz, l] = phap(d);
    const mx = (d[0].x + d[1].x) / 2, mz = (d[0].z + d[1].z) / 2;
    const huong_u = nx * o.u[0] + nz * o.u[1], huong_v = nx * o.v[0] + nz * o.v[1];
    const theo = Math.abs(huong_u) > Math.abs(huong_v) ? "v" : "u";   // trục chạy dọc mặt này
    const s = mx * o[theo][0] + mz * o[theo][1] - o[`${theo}_giua`];
    if (o[`${theo}_dai`] >= 10 && Math.abs(s) <= Math.max(1.8, l / 2)) return 2;
    const mat = theo === "v" ? Math.sign(huong_u) : 2 * Math.sign(huong_v);
    const khoa = `${k}|${mat}|${Math.floor(s / 5.2)}|${Math.round(san * 2)}`;
    if (!phong.has(khoa)) phong.set(khoa, r() < TI_LE_PHONG_BAT ? 1 : 0);
    return phong.get(khoa);
  };
}

/** Thêm toạ độ (mét dọc tường, cao 0–1 trong tấm) để vẽ mạch đá và gờ. */
function themUvTam(geo) {
  const p = geo.attributes.position;
  if (p.count % 4) return false;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 4) {
    const y0 = p.getY(i), y1 = p.getY(i + 2);
    const dai = Math.hypot(p.getX(i + 1) - p.getX(i), p.getZ(i + 1) - p.getZ(i));
    const dung = Math.abs(y1 - y0) > 1e-4;
    for (let k = 0; k < 4; k++) {
      uv[(i + k) * 2] = k === 1 || k === 2 ? dai : 0;
      uv[(i + k) * 2 + 1] = dung ? (p.getY(i + k) - y0) / (y1 - y0) : 0.5;
    }
  }
  geo.setAttribute("aUv", new THREE.BufferAttribute(uv, 2));
  return true;
}

/* Chèn thêm toạ độ và pháp tuyến thế giới vào vật liệu chuẩn của Three.js. */
function chen(vat, khoa, sua) {
  vat.onBeforeCompile = (sh) => {
    sh.vertexShader = "attribute vec2 aUv; varying vec2 vUvT; varying vec3 vTg; varying vec3 vPhapTg;\n" +
      sh.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
        vTg = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vPhapTg = normalize(mat3(modelMatrix) * objectNormal);
        vUvT = aUv;`);
    sh.fragmentShader = `varying vec2 vUvT; varying vec3 vTg; varying vec3 vPhapTg;\n${GLSL_NHIEU}\n` +
      sh.fragmentShader;
    sua(sh);
  };
  vat.customProgramCacheKey = () => khoa;
  return vat;
}

const sauMau = (sh, ma) => {
  sh.fragmentShader = sh.fragmentShader.replace("#include <color_fragment>",
    `#include <color_fragment>\n${ma}`);
};

/* ── Kính ────────────────────────────────────────────────────── */

const KINH_V_DAU = `
attribute vec4 aO;      // mét ngang trong ô, mét đứng trong ô, rộng ô, cao ô
attribute vec4 aHat;    // hạt của cột, hạt của ô, có gờ che phía trên, loại
varying vec4 vO; varying vec4 vHat; varying vec3 vTg; varying vec3 vPhapTg; varying vec3 vMauKinh;
attribute vec3 aMau;
attribute float aDen; varying float vDen;   // 0 phòng tắt · 1 phòng bật · 2 hành lang`;

const KINH_F_DAU = `
uniform samplerCube uSoi;
varying float vDen;
varying vec4 vO; varying vec4 vHat; varying vec3 vTg; varying vec3 vPhapTg; varying vec3 vMauKinh;
${GLSL_NHIEU}
// Căn phòng giả phía sau kính: tia nhìn đâm vào trần, sàn, vách của một hộp.
vec3 trongPhong(vec3 tia, vec3 T, vec3 N, float loai){
  float rong = loai > 1.5 ? 9.0 : 5.2, cao = max(vO.w, 1.0), sau = loai > 1.5 ? 11.0 : 6.5;
  float s = dot(vTg, T), y = vO.y;
  vec3 d = vec3(dot(tia, T), tia.y, max(-dot(tia, N), 0.03));
  float ox = mod(s, rong), phong = floor(s / rong) + floor((vTg.y - y) / 1.7) * 37.0;
  float tx = d.x > 0.0 ? (rong - ox) / max(d.x, 1e-4) : ox / max(-d.x, 1e-4);
  float ty = d.y > 0.0 ? (cao - y) / max(d.y, 1e-4) : y / max(-d.y, 1e-4);
  float tz = sau / d.z;
  float t = min(min(tx, ty), tz);
  vec3 h = vec3(ox, y, 0.0) + d * t;
  float den = step(loai > 1.5 ? 0.15 : 0.66, bam21(vec2(phong, 4.0)));
  vec3 c;
  if (t == ty && d.y > 0.0) {
    float mang = step(0.82, fract(h.z / 1.6)) * step(0.22, fract(h.x / 1.3));
    c = vec3(0.10, 0.11, 0.12) + den * (vec3(0.09, 0.08, 0.06) + mang * vec3(1.5, 1.25, 0.85));
  } else if (t == ty) {
    c = vec3(0.05, 0.045, 0.04);
  } else {
    c = vec3(0.07, 0.075, 0.085) * (0.6 + bam21(vec2(phong, floor(h.x * 1.4)))) + den * vec3(0.10, 0.08, 0.05);
    if (t == tz && h.y < 1.1) c *= 0.45;
  }
  return c * mix(1.0, 0.45, clamp(h.z / sau, 0.0, 1.0));
}`;

const KINH_F_TINH = `
{
  float loai = vHat.w;
  vec3 N0 = normalize(vPhapTg);
  vec3 V = normalize(cameraPosition - vTg);
  if (dot(N0, V) < 0.0) N0 = -N0;
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N0));
  float u = vO.x, y = vO.y, rong = max(vO.z, 0.05), cao = max(vO.w, 0.05);
  float h1 = bam21(vec2(vHat.y * 91.7, 1.3)), h2 = bam21(vec2(vHat.y * 53.1, 7.9));
  float h3 = bam21(vec2(vHat.x * 71.3, 2.7));
  // Mỗi tấm kính vênh một chút và hơi phồng: ảnh soi gãy ở mép ô, như kính thật.
  float lx = (h1 - 0.5) * 0.085 + (u / rong - 0.5) * 0.055 + (nhieu(vec2(u * 0.9 + h1 * 9.0, y * 0.7)) - 0.5) * 0.022;
  float ly = (h2 - 0.5) * 0.055 + (y / cao - 0.5) * 0.040;
  vec3 N = normalize(N0 + T * lx + vec3(0.0, ly, 0.0));
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);                                   // không soi xuống dưới đất
  float cosv = clamp(dot(N0, V), 0.0, 1.0);
  float f0 = loai > 1.5 ? 0.10 : 0.42;
  float F = f0 + (1.0 - f0) * pow(1.0 - cosv, 4.0);
  vec3 soi = textureLod(uSoi, R, 0.4).rgb;
  vec3 sac = vMauKinh / max(max(vMauKinh.r, max(vMauKinh.g, vMauKinh.b)), 1e-3);
  float doi = dot(sac, vec3(0.3333));
  // Kính khai màu sẫm (xám khói, xanh đen) phải ra sẫm, không bị đẩy thành xanh trời.
  float sang = smoothstep(0.02, 0.22, max(vMauKinh.r, max(vMauKinh.g, vMauKinh.b)));
  sac = mix(vec3(1.0), sac, loai > 1.5 ? 0.35 : mix(0.45, 0.93, sang));
  if (loai < 1.5) sac *= mix(vec3(1.0), vec3(0.80, 1.28, 0.92), sang);   // xanh biển, không ngả tím
  float manh = loai > 1.5 ? 1.0 : mix(0.80, 1.18, smoothstep(0.02, 0.45, vMauKinh.b)) * (0.90 + 0.20 * h1);
  // Sọc dọc sáng thấy trên mặt kính nhà cao tầng: vài cột soi mạnh hơn hẳn.
  float soc = step(0.86, h3) * (1.0 - uToi);
  float dai = smoothstep(0.05, 0.45, u / rong) * (1.0 - smoothstep(0.55, 0.95, u / rong));
  if (loai < 0.5) manh *= 1.0 + soc * (0.20 + 0.45 * dai);
  vec3 mau = soi * sac * F * manh * 1.75;
  if (loai < 0.5) mau += vec3(0.020, 0.115, 0.22) * soc * dai * F * sang;
  mau *= mix(0.48, 1.0, sang);
  mau += vMauKinh * (loai > 1.5 ? 0.012 : 0.085) * (0.8 + 0.4 * h2) * (1.0 - 0.8 * uToi);
  mau += trongPhong(-V, T, N0, loai) * (1.0 - F) * (loai > 1.5 ? 0.85 : 0.16) * mix(vec3(1.0), sac, 0.6) * (1.0 - uToi);

  float fu = max(fwidth(u), 1e-4), fy = max(fwidth(y), 1e-4);
  float khung = 0.0;
  if (loai < 0.5) {
    // Dải kính đục che mép sàn, mạch giữa hai tấm, cánh cửa sổ mở hất.
    khung = max(khung, 1.0 - smoothstep(0.02, 0.02 + fu, min(u, rong - u)));
    if (step(0.80, bam21(vec2(vHat.x * 17.0, 9.0))) > 0.5 && cao > 2.0 && vHat.z > 0.5) {
      float t = (y / cao - 0.16) / 0.64;
      if (t > -0.02 && t < 1.02) {
        float ngang = abs(fract(t * 3.0 + 0.5) - 0.5) * cao * 0.64 / 3.0;
        float doc = min(abs(u - rong * 0.14), abs(u - rong * 0.86));
        float vien = max(1.0 - smoothstep(0.03, 0.03 + fy, ngang),
                         (1.0 - smoothstep(0.03, 0.03 + fu, doc)));
        khung = max(khung, vien * step(rong * 0.13, u) * step(u, rong * 0.87));
      }
    }
  } else if (loai < 1.5) {
    float mep = min(min(u, rong - u), min(y, cao - y));
    khung = max(1.0 - smoothstep(0.07, 0.07 + max(fu, fy), mep),
                1.0 - smoothstep(0.03, 0.03 + fu, abs(u - rong * 0.5)));
    khung = max(khung, 1.0 - smoothstep(0.025, 0.025 + fy, abs(y - cao * 0.68)));
  }
  mau = mix(mau, vec3(0.012, 0.02, 0.035), khung * 0.85);
  // Gờ nhô ra che bớt trời: kính sẫm dần ở phía trên mỗi tầng.
  float duoiGo = vHat.z * (1.0 - smoothstep(0.0, 0.95, cao - y));
  mau *= 1.0 - 0.58 * duoiGo;
  mau *= mix(0.70, 1.0, smoothstep(0.0, 3.5, vTg.y));
  float bong = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow ds = directionalLightShadows[ 0 ];
    bong = getShadow( directionalShadowMap[ 0 ], ds.shadowMapSize, ds.shadowBias, ds.shadowRadius, vDirectionalShadowCoord[ 0 ] );
  #endif
  mau *= mix(0.72, 1.0, bong);
  mau += vec3(1.0, 0.9, 0.7) * pow(max(dot(R, uNang), 0.0), 350.0) * 2.5 * bong * (1.0 - uToi);
  if (uToi > 0.0) {
    // Văn phòng: phòng bật thì cùng màu trắng, cùng độ sáng (trần sáng hơn sàn, máng đèn đều
    // nhau), phòng tắt thì tối; đoạn hành lang giữa mỗi mặt nhà đèn vàng.
    float do_sang = (loai > 1.5 ? 0.82 : 0.56) * (0.74 + 0.36 * smoothstep(0.35, 0.95, y / cao));
    float mang = step(0.80, y / cao) * step(y / cao, 0.90) * step(0.3, fract(dot(vTg, T) / 1.5));
    mang *= 1.0 - smoothstep(0.25, 0.8, fwidth(dot(vTg, T) / 1.5));    // nhìn xa thì bỏ cho khỏi nhiễu
    float bat = step(0.5, vDen), hanh_lang = step(1.5, vDen);
    vec3 mau_den = mix(${DEN_VP}, ${DEN_HANH_LANG}, hanh_lang);
    mau += uToi * (1.0 - khung) * mau_den * bat * (do_sang + 0.35 * mang * (1.0 - hanh_lang));
  }
  outgoingLight = mau;
}`;

function vatKinh(soi, nang, toi) {
  const vat = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  vat.onBeforeCompile = (sh) => {
    sh.uniforms.uSoi = { value: soi };
    sh.uniforms.uNang = { value: nang };
    sh.uniforms.uToi = toi;
    sh.vertexShader = KINH_V_DAU + "\n" + sh.vertexShader.replace("#include <project_vertex>",
      `#include <project_vertex>
       vTg = (modelMatrix * vec4(transformed, 1.0)).xyz;
       vPhapTg = normalize(mat3(modelMatrix) * objectNormal);
       vO = aO; vHat = aHat; vMauKinh = aMau; vDen = aDen;`);
    sh.fragmentShader = "uniform vec3 uNang; uniform float uToi;\n" + sh.fragmentShader
      .replace("#include <shadowmap_pars_fragment>", `#include <shadowmap_pars_fragment>\n${KINH_F_DAU}`)
      .replace("#include <opaque_fragment>", `${KINH_F_TINH}\n#include <opaque_fragment>`);
  };
  vat.customProgramCacheKey = () => "kinh-thuc";
  return vat;
}

/* ── Cây ─────────────────────────────────────────────────────── */

const CAO_CHUAN = 6;            // cây mẫu cao 6 m, dùng lại bằng cách co giãn

function canh3(vi_tri, phap, chi, a, b, ra, rb, canh = 6) {
  const truc = b.clone().sub(a).normalize();
  const x = new THREE.Vector3(1, 0, 0);
  if (Math.abs(truc.x) > 0.9) x.set(0, 0, 1);
  x.cross(truc).normalize();
  const z = truc.clone().cross(x);
  const goc = vi_tri.length / 3;
  for (let i = 0; i < canh; i++) {
    const g = (i / canh) * Math.PI * 2;
    const n = x.clone().multiplyScalar(Math.cos(g)).addScaledVector(z, Math.sin(g));
    for (const [p, r] of [[a, ra], [b, rb]]) {
      vi_tri.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      phap.push(n.x, n.y, n.z);
    }
  }
  for (let i = 0; i < canh; i++) {
    const p = goc + i * 2, q = goc + ((i + 1) % canh) * 2;
    chi.push(p, q, p + 1, q, q + 1, p + 1);
  }
}

/** Gom các tấm lá thành một khối; pháp tuyến hướng ra ngoài tán cho sáng mềm. */
function boLa() {
  const vi_tri = [], phap = [], uv = [], mau = [];
  return {
    them(tam, co, tam_tan, r, sang) {
      const u = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(u).normalize();
      u.multiplyScalar(co / 2); v.multiplyScalar(co / 2);
      const n = tam.clone().sub(tam_tan).normalize();
      n.y += 0.55;
      n.normalize();
      const d = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
      for (const [a, b, s, t] of d) {
        vi_tri.push(tam.x + u.x * a + v.x * b, tam.y + u.y * a + v.y * b, tam.z + u.z * a + v.z * b);
        phap.push(n.x, n.y, n.z);
        uv.push(s, t);
        mau.push(sang, sang, sang);
      }
    },
    hinh() {
      return hinh(vi_tri, phap, { uv: [uv, 2], color: [mau, 3] }, chiSoTu(vi_tri.length / 12));
    },
  };
}

/** Một cây bóng mát non: thân thẳng, cành vươn chếch, tán thưa thấy cành.
    Cây làm nền ở xa (`xa`) dùng ít tấm lá mà to hơn, cho nhẹ máy. */
function taoCay(hat, xa = false) {
  const r = boSo(hat), vi_tri = [], phap = [], chi = [], la = boLa();
  const H = CAO_CHUAN;
  const tam_tan = new THREE.Vector3(0, H * 0.69, 0);
  let truoc = new THREE.Vector3(0, 0, 0);
  const than = [truoc];
  for (let i = 1; i <= 5; i++) {
    const p = new THREE.Vector3((r() - 0.5) * 0.14, H * 0.17 * i, (r() - 0.5) * 0.14);
    canh3(vi_tri, phap, chi, truoc, p, 0.105 - 0.017 * (i - 1), 0.105 - 0.017 * i, 8);
    than.push(p);
    truoc = p;
  }
  const chum = (tam, ban_kinh, so) => {
    for (let k = 0; k < (xa ? Math.ceil(so / 6) : so); k++) {
      const q = new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.8, r() - 0.5).normalize()
        .multiplyScalar(ban_kinh * Math.cbrt(r())).add(tam);
      const ngoai = q.clone().sub(tam_tan).divide(new THREE.Vector3(1.5, 1.8, 1.5)).length();
      const sang = Math.min(1.15, 0.50 + ngoai * 0.45 + (q.y - tam_tan.y) * 0.10 + r() * 0.16);
      la.them(q, (0.40 + r() * 0.20) * (xa ? 2.5 : 1), tam_tan, r, sang);
    }
  };
  for (let i = 0; i < 17; i++) {
    const t = r();
    const cao = H * (0.40 + 0.42 * (i / 17));
    const doan = Math.min(4, Math.floor(cao / (H * 0.17)));
    const goc = than[doan].clone().lerp(than[doan + 1], cao / (H * 0.17) - doan);
    const huong = i * 2.4 + r() * 0.8;
    const dai = 0.55 + (1 - i / 17) * 0.9 + t * 0.45;
    const giua = goc.clone().add(new THREE.Vector3(Math.cos(huong) * dai * 0.62,
      dai * 0.42, Math.sin(huong) * dai * 0.62));
    const dau = giua.clone().add(new THREE.Vector3(Math.cos(huong) * dai * 0.42,
      dai * (0.30 + r() * 0.3), Math.sin(huong) * dai * 0.42));
    if (!xa) {
      canh3(vi_tri, phap, chi, goc, giua, 0.035, 0.022, 5);
      canh3(vi_tri, phap, chi, giua, dau, 0.022, 0.008, 4);
    }
    chum(dau, 0.48, 18);
    chum(giua, 0.42, 9);
  }
  chum(new THREE.Vector3(0, H * 0.91, 0), 0.62, 36);
  chum(new THREE.Vector3(0, H * 0.74, 0), 0.8, 22);
  return { than: hinh(vi_tri, phap, {}, chi), la: la.hinh() };
}

function vatLa(anh, toi, mau = "#ffffff") {
  const vat = new THREE.MeshStandardMaterial({
    map: anh, color: mau, roughness: 0.62, metalness: 0, side: THREE.DoubleSide,
    alphaTest: 0.32, vertexColors: true, envMapIntensity: 0.9,
  });
  vat.alphaToCoverage = true;
  vat.onBeforeCompile = (sh) => {
    sh.uniforms.uToi = toi;
    sh.fragmentShader = "uniform float uToi;\n" + sh.fragmentShader
      // Không lật pháp tuyến ở mặt sau: tán lá sáng theo khối, không theo từng tấm.
      .replace("#include <normal_fragment_begin>",
        "#include <normal_fragment_begin>\n normal = normalize( vNormal );")
      // Lá mỏng, nắng xuyên qua một phần.
      .replace("#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * vec3(0.15, 0.19, 0.06) * (1.0 - 0.9 * uToi);");
  };
  vat.customProgramCacheKey = () => "la-thuc";
  return vat;
}

/* Các lớp mặt đất chỉ cách nhau vài mm, xa vài trăm mét là tranh nhau (sọc nhấp nháy). Lớp
   càng ở dưới càng lùi nhiều bậc độ sâu; đường (bậc 1) và mọi thứ khác luôn nằm trên. */
function xepLop(vat, bac) {
  vat.polygonOffset = true;
  vat.polygonOffsetFactor = 1;
  vat.polygonOffsetUnits = bac;
  return vat;
}
const BAC = { via_he: 4, co_khu: 12, rung: 16, nen: 24 };   // nước giữ nguyên: nằm trên lối đi

function datBan(mesh, i, x, y, z, co, quay, co_cao = co) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), quay),
    new THREE.Vector3(co, co_cao, co));
  mesh.setMatrixAt(i, m);
}

/* ── Cảnh ────────────────────────────────────────────────────── */

export class CanhThuc {
  constructor(hop) {
    this.hop = hop;
    this.song = true;
    this.gt = null;                 // giao thông (nếu có giao-thong.js)
    this.xeChay = true;
    this.anh = [];                  // ảnh vẽ cần huỷ
    this.dich_ve = [];              // khung đích cần huỷ
    this.toi = { value: 0 };        // 0 ban ngày, 1 tối hẳn: các shader đọc chung số này
    this.gio = { value: 0 };        // giây, cho sóng nước
    this.co_nuoc = false;
    this.manh_co = [];              // các mảng cỏ, để rải bụi cỏ
    this.den = [];                  // [vật liệu, sức tự sáng ban ngày, ban đêm]
    this.viec_khung = new Set();    // việc làm mỗi khung hình: hàm(dt) trả true nếu hình đổi
    this.ve_lai = [];               // vẽ lại trời và nguồn soi khi mặt trời đổi chỗ
    this.tam_troi = [];             // phần giữ lại cho việc vẽ lại đó, huỷ cùng cảnh

    if (!THREE.ShaderChunk.tonemapping_pars_fragment.includes("lech * 0.7"))
      THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment
        .replace("vec3 CustomToneMapping( vec3 color ) { return color; }", TONG_MAU);

    const may = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.ti_tinh = Math.min(window.devicePixelRatio || 1, 2);
    this.ti_dong = Math.min(this.ti_tinh, 1.5);
    this.ti_diem = this.ti_tinh;
    may.setPixelRatio(this.ti_diem);
    this.phan_chieu = new PhanChieu();
    may.shadowMap.enabled = true;
    may.shadowMap.type = THREE.PCFSoftShadowMap;
    may.shadowMap.autoUpdate = false;
    may.toneMapping = THREE.CustomToneMapping;
    may.toneMappingExposure = 1.0;
    hop.appendChild(may.domElement);
    may.domElement.style.display = "block";
    this.may = may;
    this.dh = may.capabilities.getMaxAnisotropy();

    this.canh = new THREE.Scene();
    this.may_anh = new THREE.PerspectiveCamera(40, 1, 0.8, 9000);
    this.dk = new OrbitControls(this.may_anh, may.domElement);
    this.dk.enableDamping = true;
    this.dk.maxPolarAngle = Math.PI / 2 - 0.03;
    this.dk.autoRotateSpeed = 0.8;
    this.dk.addEventListener("change", () => { this.ban = true; });
    this.bay = new BayXem({ may_anh: this.may_anh, dk: this.dk, khung: hop, thoat: () => this.bayXem(false) });

    this.coLai = new ResizeObserver(() => this._co());
    this.coLai.observe(hop);
    this._co();

    let t_truoc = 0, tong = 0, so = 0, bo_qua = 30, du_suc = 0;
    const vong = (t) => {
      if (!this.song) return;
      if (!this.may.domElement.isConnected) return this.huy();
      requestAnimationFrame(vong);
      const dt = t_truoc ? Math.min(0.1, (t - t_truoc) / 1000) : 0;
      t_truoc = t;
      let di = false;                                 // đang bay và hình vừa đổi
      if (this.bay.dang) {
        di = this.bay.capNhat(dt);
      } else {
        this.dk.update();
        if (this.may_anh.position.y < 0.5) {          // không chui xuống đất
          this.may_anh.position.y = 0.5;
          this.may_anh.lookAt(this.dk.target);
          this.ban = true;
        }
      }
      // Bóng của công trình đứng yên nên chỉ vẽ một lần; xe đang chạy đã có
      // vệt bóng mềm riêng dưới gầm.
      this._anHienNhaChan();
      for (const viec of this.viec_khung) if (viec(dt)) this.ban = true;
      const chay = this.xeChay && this.sanSang && ((this.gt && this.gt.nhom.visible) || this.xe_cau);
      if (chay) {
        this.gt?.capNhat(dt);
        this.xe_cau?.capNhat(dt);
        this.ban = true;
      }
      // Đang chạy thì bớt điểm ảnh cho mượt, đứng yên thì vẽ nét tối đa.
      this._datTi(chay || di ? this.ti_dong : this.ti_tinh);
      if (this.co_nuoc && this.xeChay) {             // nút dừng xe cũng dừng sóng
        this.gio.value += dt;
        if (t - (this.t_song || 0) > 32) { this.t_song = t; this.ban = true; }
      }
      if (this.ban && this.sanSang) { this._ve(); this.ban = false; }
      // Máy đang bận thì bớt điểm ảnh cho xe chạy mượt; rảnh lại một lúc thì nét lại.
      if (chay && dt > 0 && dt < 0.25 && !document.hidden) {
        if (bo_qua > 0) bo_qua--;
        else { tong += dt; so++; }
        if (so >= 90) {
          const tb = tong / so;
          du_suc = tb < 1 / 50 ? du_suc + 1 : 0;
          if (tb > 1 / 34) this.ti_dong = Math.max(1, this.ti_dong - 0.25);
          else if (du_suc >= 4) {
            this.ti_dong = Math.min(this.ti_tinh, 1.5, this.ti_dong + 0.25);
            du_suc = 0;
          }
          tong = so = 0;
          bo_qua = 20;
        }
      }
    };
    requestAnimationFrame(vong);
  }

  /* Vẽ một hình: ảnh soi cho mặt nước trước (nếu có nước), rồi cảnh chính. */
  _ve() {
    if (this.co_nuoc) this.phan_chieu.ve(this.may, this.canh, this.may_anh);
    this.may.render(this.canh, this.may_anh);
  }

  _co() {
    const r = this.hop.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.may.setSize(r.width, r.height);
    this.may_anh.aspect = r.width / r.height;
    this.may_anh.updateProjectionMatrix();
    this.ban = true;
  }

  _datTi(ti) {
    if (ti === this.ti_diem) return;
    this.ti_diem = ti;
    this.may.setPixelRatio(ti);
    this._co();
  }

  _giu(anh) { this.anh.push(anh); return anh; }

  async nap(kq, _tuy = {}) {
    const mo = await new GLTFLoader().loadAsync(kq.glb);
    if (!this.song) return;

    const [tx, , tz] = kq.tam;
    const hop = {
      x0: tx - kq.rong_m / 2, x1: tx + kq.rong_m / 2,
      z0: tz - kq.sau_m / 2, z1: tz + kq.sau_m / 2, cao: kq.cao_m,
    };
    this.khu = hop;
    const h = THREE.MathUtils.degToRad(kq.nang_huong), c = THREE.MathUtils.degToRad(kq.nang_cao);
    this.huong_nang = new THREE.Vector3(Math.sin(h) * Math.cos(c), Math.sin(c), -Math.cos(h) * Math.cos(c));

    // Khu vực thật theo toạ độ, hoặc khu đã khai đủ nền và đường trong tệp (bản thiết kế).
    const khu = this.khu_that = kq.khu || (kq.thiet_ke ? { duong: kq.thiet_ke.duong, thiet_ke: true } : null);
    const nhom = new Map();
    mo.scene.updateMatrixWorld(true);
    mo.scene.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.applyMatrix4(o.matrixWorld);
      nhom.set(o.name || o.parent?.name || "", { geo: g, mau: o.material.color.clone(), vat: o.material });
    });

    this._dungTroi(hop, kq.khu ? nhom : null);
    if (khu) {
      this.canh.fog = new THREE.Fog(MAU_CHAN_TROI, 600, 5200);
      this.may_anh.near = 2;                          // nhìn xa vài km, cần độ sâu mịn hơn
    }

    // Khuôn viên của công trình: rừng trên bản đồ (đất trống lúc đo) không được mọc đè lên.
    this.khuon_vien = new THREE.Box3(new THREE.Vector3(hop.x0, -1, hop.z0), new THREE.Vector3(hop.x1, 1, hop.z1));
    for (const [ten, m] of nhom) {
      if (!ten.startsWith("cq_md_")) continue;
      m.geo.computeBoundingBox();
      this.khuon_vien.union(m.geo.boundingBox);
    }

    let truoc = hop.z1;                               // vật gần máy ảnh nhất
    for (const [ten, m] of nhom) {
      if (/^cq_md_(co|via_he|nen_)/.test(ten) || ten.startsWith("cq_bc_")) continue;
      m.geo.computeBoundingBox();
      truoc = Math.max(truoc, m.geo.boundingBox.max.z);
    }
    this.gioi_han_truoc = truoc;

    this._dungNha(nhom);
    this._dungDat(nhom, hop);
    this._dungCay(nhom);
    this._dungBui(nhom, hop);
    if (khu) this._dungKhuVuc(nhom);
    this._dungNang(hop);
    this._dungQuang(hop);
    this.canh.traverse((o) => { if (o.isLight) o.layers.enable(LOP_SOI); });   // ảnh soi cũng cần đèn
    nhom.forEach((m) => { m.vat.dispose(); });

    this.dich = new THREE.Vector3(...kq.may.dich);
    this.cho = new THREE.Vector3(...kq.may.vi_tri);
    this.may_anh.fov = kq.may.fov_do;
    this.may_anh.updateProjectionMatrix();
    const lech = this.cho.clone().sub(this.dich);
    this.dk.maxPolarAngle = Math.max(Math.PI / 2 - 0.03, Math.acos(lech.y / lech.length()) + 0.02);
    this.dk.minDistance = 8;
    this.dk.maxDistance = Math.min(600, Math.max(60, kq.rong_m, kq.sau_m, kq.cao_m) * 1.2) * 3;
    if (khu) this.dk.maxDistance = Math.max(this.dk.maxDistance, 2500);
    this.veGocDau();

    await this._napGiaoThong(hop, truoc);
    if (!this.song) return;
    this._dungXaXa(hop, truoc);                       // sau giao thông để chừa lòng đường
    this._dungThamCo();                               // sau giao thông để chừa mặt đường
    this.sanSang = true;
    this.may.shadowMap.needsUpdate = true;
    this._ve();
  }

  async _napGiaoThong(hop, gioi_han_truoc) {
    // Có khu vực thật thì xe chỉ chạy trên đường thật; OSM không vẽ đường thì không bịa.
    const cau = this.khu_that?.cau || [];
    const co_duong = !this.khu_that || this.khu_that.duong.length > 0;
    if (!co_duong && !cau.length) return;
    try {
      const m = await import("./giao-thong.js");
      if (!this.song) return;
      if (cau.length) {                               // phần giao thông dưới đất không leo cầu
        this.xe_cau = m.dungXeCau(cau, { vung: this.khu_that.vung });
        this.xe_cau.datToi(this.toi.value);
        this.canh.add(this.xe_cau.nhom);
      }
      if (!co_duong) return;
      const gt = m.dungGiaoThong({
        hop: { x0: hop.x0, x1: hop.x1, z0: hop.z0, z1: hop.z1 },
        may: this.cho.toArray(), gioi_han_truoc,
        duong: this.khu_that?.duong,
        duong_xe: this.khu_that?.duong_xe,            // xe đi tới tận mép bản đồ mới khuất
        vung: this.khu_that?.vung,
        cong_cau: this.xe_cau?.cong,
        chan: this.khu_that?.khoi,                    // chỉ cắt đường ở đúng chân từng khối
      });
      gt.datToi(this.toi.value);
      this.canh.add(gt.nhom);
      this.gt = gt;
    } catch (e) {
      console.warn("Không nạp được phần giao thông:", e.message);
    }
  }

  /* Các ô 6 m có mặt đường, vỉa hè: cây làm nền không được mọc vào đó. */
  _oCoDuong() {
    const o = new Set();
    this.gt?.nhom.traverse((m) => {
      if (!m.isMesh || m.isInstancedMesh) return;
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) o.add(`${Math.round(p.getX(i) / 6)},${Math.round(p.getZ(i) / 6)}`);
    });
    return (x, z) => {
      const a = Math.round(x / 6), b = Math.round(z / 6);
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          if (o.has(`${a + i},${b + j}`)) return true;
      return false;
    };
  }

  get coXe() { return !!this.gt || !!this.xe_cau; }

  /** Dừng hoặc cho xe chạy tiếp; trả về đang chạy hay không. */
  batXe(chay = !this.xeChay) {
    this.xeChay = chay;
    this.ban = true;
    return this.xeChay;
  }

  /** Ẩn đường và xe khi so đè với ảnh gốc. */
  anXe(an) {
    const xe = [this.gt, this.xe_cau].filter(Boolean);
    if (!xe.length || xe[0].nhom.visible === !an) return;
    for (const x of xe) x.nhom.visible = !an;
    this.may.shadowMap.needsUpdate = true;
    this.ban = true;
  }

  /* ── Trời và nguồn soi ──────────────────────────────────── */

  _veKhoi(canh, co, loai, vi_tri, mip = false) {
    const dich = new THREE.WebGLCubeRenderTarget(co, {
      type: loai, generateMipmaps: mip,
      minFilter: mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      colorSpace: loai === THREE.UnsignedByteType ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace,
    });
    const cam = new THREE.CubeCamera(1, 4000, dich);
    cam.position.copy(vi_tri);
    cam.update(this.may, canh);
    this.ve_lai.push(() => cam.update(this.may, canh));
    this.dich_ve.push(dich);
    return dich.texture;
  }

  _dungTroi(hop, thuc = null) {
    const bong = new THREE.SphereGeometry(1500, 48, 24);
    const vat = vatTroi(this.huong_nang, 1.0);
    const troi = new THREE.Scene();
    troi.add(new THREE.Mesh(bong, vat));
    this.canh.background = this._veKhoi(troi, 1536, THREE.UnsignedByteType, new THREE.Vector3());

    // Cảnh cho kính soi: trời chói hơn, thêm đất, nhà và cây xung quanh.
    const soi = new THREE.Scene();
    const vat2 = vatTroi(this.huong_nang, 1.18);
    soi.add(new THREE.Mesh(bong, vat2));
    const vi_tri = new THREE.Vector3((hop.x0 + hop.x1) / 2, Math.max(8, hop.cao * 0.22), hop.z1 + 16);
    const dat = new THREE.Mesh(new THREE.CircleGeometry(1400, 48),
      new THREE.MeshBasicMaterial({ color: "#737566" }));
    dat.rotation.x = -Math.PI / 2;
    dat.position.y = -0.2;
    soi.add(dat);
    const r = boSo(5), anh = anhNhaXa(this.dh, 61);
    const tam_bo = [dat.geometry, dat.material];
    const mau_soi = [dat.material];
    // Có khu vực thật thì kính soi đúng nhà, cây, mặt nước quanh đó.
    for (const [ten, m] of thuc || []) {
      if (!/^cq_bc_(chan_)?(tuong|mai|tan_cay|bien|nuoc|song|co|duong)/.test(ten)) continue;
      const vat = new THREE.MeshBasicMaterial({ color: m.mau, side: THREE.DoubleSide });
      soi.add(new THREE.Mesh(m.geo, vat));
      tam_bo.push(vat);
      mau_soi.push(vat);
    }
    for (let i = 0; i < (thuc ? 0 : 40); i++) {
      // Nhà quanh sau lưng người chụp và hai bên: chính là thứ kính phản chiếu.
      const goc = (r() - 0.5) * Math.PI * 1.55;
      const xa = 120 + r() * 250;
      const rong = 14 + r() * 24, cao = 8 + r() * r() * 46;
      const g = new THREE.BoxGeometry(rong, cao, rong * (0.6 + r() * 0.6));
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * rong / 26, uv.getY(k) * cao / 28);
      const sang = 0.75 + r() * 0.45;
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        map: anh, color: new THREE.Color().setHSL(0.58 + r() * 0.08, 0.14, Math.min(0.92, sang * 0.82)),
      }));
      m.position.set(vi_tri.x + Math.sin(goc) * xa, cao / 2, vi_tri.z + Math.cos(goc) * xa);
      m.rotation.y = goc;
      soi.add(m);
      tam_bo.push(g, m.material);
      mau_soi.push(m.material);
    }
    const tan = new THREE.IcosahedronGeometry(1, 1);
    const la = new THREE.MeshBasicMaterial({ color: "#35522a" });
    for (let i = 0; i < (thuc ? 0 : 260); i++) {
      const goc = r() * Math.PI * 2, xa = 55 + r() * 90, co = 3 + r() * 4;
      const m = new THREE.Mesh(tan, la);
      m.position.set(vi_tri.x + Math.sin(goc) * xa, co * 0.8, vi_tri.z + Math.cos(goc) * xa);
      m.scale.set(co, co * 1.2, co);
      if (m.position.z < hop.z1) continue;            // đừng đặt vào trong nhà
      soi.add(m);
    }
    this.phan_xa = this._veKhoi(soi, 1024, THREE.HalfFloatType, vi_tri, true);
    this.loc = new THREE.PMREMGenerator(this.may);
    this.moiTruong = this.loc.fromCubemap(this.phan_xa);
    this.canh.environment = this.moiTruong.texture;
    this.canh.fog = new THREE.Fog(MAU_CHAN_TROI, 380, 2200);
    this.vat_troi = [vat, vat2];
    this.mau_soi = [...mau_soi, la].map((v) => [v, v.color.clone()]);
    this.tam_troi.push(...tam_bo, bong, vat, vat2, tan, la, anh);
  }

  /* ── Công trình ─────────────────────────────────────────── */

  _them(geo, vat, { do_bong = true, nhan_bong = true } = {}) {
    const m = new THREE.Mesh(geo, vat);
    if (do_bong) m.layers.enable(LOP_SOI);
    m.castShadow = do_bong;
    m.receiveShadow = nhan_bong;
    this.canh.add(m);
    return m;
  }

  _dungNha(nhom) {
    const kinh = [];
    const chan_tuong = [];          // đoạn tường chạm đất, để vẽ bóng tiếp xúc
    for (const [ten, m] of nhom) {
      if (!ten.startsWith("md_")) continue;
      if (/^md_(kinh|cua_kinh)/.test(ten)) {
        const loai = ten === "md_cua_kinh" ? 1 : ten === "md_kinh_sanh" ? 2 : 0;
        for (const d of cacTam(m.geo)) kinh.push({ d, mau: m.mau, loai });
        m.geo.dispose();
        continue;
      }
      let geo = m.geo, vat;
      const co_uv = themUvTam(geo);
      if (/^md_(tuong|kinh)/.test(ten) && co_uv)
        for (const d of cacTam(geo)) if (d[0].y < 0.05) chan_tuong.push(d);
      if (ten === "md_go" || ten === "md_vanh_mai") {
        geo = toCreasedNormals(geo, Math.PI / 5);     // góc bo tròn mượt, cạnh gờ vẫn sắc
        vat = this._vatGo(ten);
      } else if (ten.startsWith("md_tuong_")) {
        vat = this._vatDa(ten, m.mau);
        this.den.push([vat, vat.emissiveIntensity, 0.015]);
      } else if (ten === "md_do") {
        vat = new THREE.MeshStandardMaterial({ color: "#4b6280", metalness: 0.75, roughness: 0.32 });
      } else if (ten === "md_cot") {
        geo.deleteAttribute("aUv");
        geo = toCreasedNormals(geo, Math.PI / 3);
        m.geo.dispose();
        vat = new THREE.MeshPhysicalMaterial({
          color: "#f4f2ec", roughness: 0.34, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.18,
          emissive: "#eef4ff", emissiveIntensity: 0,
        });
        this.den.push([vat, 0, 0.16]);                  // đèn rọi chân cột
      } else if (ten === "md_chu") {
        this._dungChu(geo);
        continue;
      } else if (ten === "md_an_ten") {
        vat = new THREE.MeshStandardMaterial({ color: "#c4ccd4", metalness: 0.9, roughness: 0.28 });
      } else if (ten === "md_mach") {
        vat = new THREE.MeshStandardMaterial({ color: m.mau.clone().multiplyScalar(1.1), roughness: 0.8 });
      } else {
        vat = new THREE.MeshStandardMaterial({ color: m.mau, roughness: m.vat.roughness, metalness: m.vat.metalness });
      }
      vat.side = THREE.DoubleSide;
      this._them(geo, vat);
    }
    for (const t of kinh) if (t.d[0].y < 0.05) chan_tuong.push(t.d);
    this._dungKinh(kinh, nhom.get("md_go"));
    this._bongChan(chan_tuong);
  }

  /* Gờ tầng: kim loại sơn bóng mờ; mặt dưới xám, mép dưới có rãnh giọt nước. */
  _vatGo(ten) {
    const vat = new THREE.MeshPhysicalMaterial({
      color: "#fffaf0", roughness: 0.34, metalness: 0.06, clearcoat: 0.55, clearcoatRoughness: 0.16,
      envMapIntensity: 0.9, emissive: "#3a352c", emissiveIntensity: 0.35,
    });
    this.den.push([vat, 0.35, 0.03]);
    return chen(vat, "go-thuc", (sh) => {
      sh.uniforms.uToi = this.toi;
      sh.fragmentShader = "uniform float uToi;\n" + sh.fragmentShader
        // Dải đèn LED dọc mép dưới mỗi gờ tầng, hắt nhẹ lên trần hiên.
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        if (abs(vPhapTg.y) < 0.5)
          totalEmissiveRadiance += uToi * ${DEN_VP} * 1.1 * (1.0 - smoothstep(0.04, 0.14, vUvT.y));
        else if (vPhapTg.y * (gl_FrontFacing ? 1.0 : -1.0) < -0.5)
          totalEmissiveRadiance += uToi * ${DEN_VP} * 0.12;`);
      sauMau(sh, `
      {
        float ngua = vPhapTg.y * (gl_FrontFacing ? 1.0 : -1.0);
        if (abs(vPhapTg.y) < 0.5) {
          diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(0.02, 0.15, vUvT.y));
          diffuseColor.rgb *= 0.93 + 0.11 * smoothstep(0.15, 1.0, vUvT.y);
          float mach = abs(fract(vUvT.x / 2.4 + 0.5) - 0.5) * 2.4;
          diffuseColor.rgb *= 1.0 - 0.18 * (1.0 - smoothstep(0.008, 0.008 + fwidth(vUvT.x), mach));
        } else if (ngua < -0.5) {
          diffuseColor.rgb *= vec3(0.62, 0.60, 0.80);
        }
      }`);
    });
  }

  /* Đá ốp, tấm ốp đế, sơn: mạch và độ loang tính ngay trong shader nên không vỡ hạt. */
  _vatDa(ten, mau) {
    const hex = ten.slice("md_tuong_".length);
    const de = hex === "aaa8a3", cao_tang = hex === "eceae6";
    // Nắng trời hắt ánh xanh lên tường: bù ấm lại để đá kem vẫn ra kem.
    const nen = mau.clone().multiply(new THREE.Color().setRGB(...(de ? [0.92, 0.9, 0.88] : [1.34, 1.2, 1.08])));
    const vat = new THREE.MeshStandardMaterial({
      color: nen, roughness: de ? 0.48 : cao_tang ? 0.7 : 0.55, metalness: de ? 0.12 : 0.02,
      emissive: nen, emissiveIntensity: de ? 0 : 0.11, envMapIntensity: 0.75,
    });
    const [rong, cao] = de ? [2.45, 1.45] : cao_tang ? [3.0, 3.4] : [1.5, 1.0];
    return chen(vat, `da-${hex}`, (sh) => {
      sh.uniforms.uToi = this.toi;
      sh.fragmentShader = "uniform float uToi;\n" + sh.fragmentShader
        // Đèn rọi từ chân tường hắt lên.
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += uToi * diffuseColor.rgb * ${DEN_VP}
          * (0.03 + 0.4 * exp(-max(vTg.y, 0.0) / 4.5));`);
      sauMau(sh, `
      {
        vec2 o = vec2(vUvT.x / ${rong.toFixed(2)}, vTg.y / ${cao.toFixed(2)});
        float h = bam21(floor(o) + 3.7);
        diffuseColor.rgb *= 0.95 + 0.10 * h;
        diffuseColor.rgb *= 0.93 + 0.09 * nhieu(vec2(vUvT.x, vTg.y) * 9.0) + 0.05 * nhieu(vec2(vUvT.x, vTg.y) * 0.45);
        vec2 m = abs(fract(o + 0.5) - 0.5) * vec2(${rong.toFixed(2)}, ${cao.toFixed(2)});
        vec2 f = max(fwidth(vec2(vUvT.x, vTg.y)), vec2(1e-4));
        float mach = max(1.0 - smoothstep(0.009, 0.009 + f.x, m.x), 1.0 - smoothstep(0.009, 0.009 + f.y, m.y));
        diffuseColor.rgb *= 1.0 - ${cao_tang ? "0.14" : "0.24"} * mach;
        diffuseColor.rgb *= mix(0.68, 1.0, smoothstep(0.0, 2.2, vTg.y));
      }`);
    });
  }

  /* Chữ trên nóc: kéo dày ra phía sau thành chữ nổi mạ vàng. */
  _dungChu(geo) {
    const mat = [], ben = [];
    const n = new THREE.Vector3();
    for (const d of cacTam(geo)) {
      n.subVectors(d[1], d[0]).cross(new THREE.Vector3().subVectors(d[2], d[0])).normalize();
      const truoc = d.map((p) => p.clone().addScaledVector(n, 0.12));
      const sau = d.map((p) => p.clone().addScaledVector(n, -0.3));
      mat.push(truoc);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        ben.push([truoc[i], sau[i], sau[j], truoc[j]]);
      }
    }
    const lam = (ds) => hinh(ds.flatMap((t) => t.flatMap((p) => p.toArray())), null, {}, chiSoTu(ds.length));
    const chu = new THREE.MeshStandardMaterial({
      color: "#ffc62b", metalness: 0.55, roughness: 0.28, emissive: "#6b4a00", emissiveIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    this.den.push([chu, 0.55, 6]);                      // chữ trên nóc sáng đèn
    this._them(lam(mat), chu);
    this._them(lam(ben), new THREE.MeshStandardMaterial({
      color: "#8a6410", metalness: 0.7, roughness: 0.4, side: THREE.DoubleSide,
    }));
    geo.dispose();
  }

  /* Cắt mặt kính theo từng tầng để mỗi ô có hạt ngẫu nhiên và toạ độ riêng. */
  _dungKinh(kinh, go) {
    // Cao độ sàn lấy từ chính các gờ tầng ôm sát mặt kính.
    const luoi = new Map(), O = 4;
    if (go) {
      for (const d of cacTam(go.geo)) {
        if (Math.abs(d[0].y - d[2].y) > 1e-4) continue;
        const a = d[2], b = d[3];                      // mép trong của vành gờ
        const x0 = Math.floor((Math.min(a.x, b.x) - 0.2) / O), x1 = Math.floor((Math.max(a.x, b.x) + 0.2) / O);
        const z0 = Math.floor((Math.min(a.z, b.z) - 0.2) / O), z1 = Math.floor((Math.max(a.z, b.z) + 0.2) / O);
        for (let i = x0; i <= x1; i++)
          for (let j = z0; j <= z1; j++) {
            const k = `${i},${j}`;
            if (!luoi.has(k)) luoi.set(k, []);
            luoi.get(k).push([a, b]);
          }
      }
    }
    const gan = (px, pz, a, b) => {
      const dx = b.x - a.x, dz = b.z - a.z, l = dx * dx + dz * dz;
      const t = l ? Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / l)) : 0;
      return Math.hypot(px - a.x - dx * t, pz - a.z - dz * t) < 0.15;
    };
    const vi_tri = [], phap = [], aO = [], aHat = [], aMau = [], aDen = [];
    const r = boSo(97), hat_cot = new Map();
    const chiaPhong = phongDem(kinh);
    const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (const { d, mau, loai } of kinh) {
      const [a, b, c] = d;
      const y0 = a.y, y1 = c.y, rong = Math.hypot(b.x - a.x, b.z - a.z);
      n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a)).normalize();
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      const khoa = `${Math.round(mx * 4)},${Math.round(mz * 4)}`;
      if (!hat_cot.has(khoa)) hat_cot.set(khoa, r());
      let muc = [y0, y1], co_go = false;
      if (loai !== 1) {
        const cao = new Set();
        for (const [p, q] of luoi.get(`${Math.floor(mx / O)},${Math.floor(mz / O)}`) || [])
          if (p.y > y0 + 0.05 && p.y < y1 + 0.05 && gan(mx, mz, p, q)) cao.add(Math.round(p.y * 100) / 100);
        co_go = cao.size > 0;
        if (co_go) muc = [y0, ...[...cao].filter((y) => y < y1 - 0.05).sort((p, q) => p - q), y1];
        else {
          const so = Math.max(1, Math.round((y1 - y0) / 3.7));
          muc = Array.from({ length: so + 1 }, (_, i) => y0 + (y1 - y0) * i / so);
        }
      }
      for (let i = 0; i + 1 < muc.length; i++) {
        const lo = muc[i], hi = muc[i + 1], hat = r(), den = chiaPhong(d, loai, lo);
        for (const [p, y, u] of [[a, lo, 0], [b, lo, rong], [b, hi, rong], [a, hi, 0]]) {
          vi_tri.push(p.x, y, p.z);
          phap.push(n.x, n.y, n.z);
          aO.push(u, y - lo, rong, hi - lo);
          aHat.push(hat_cot.get(khoa), hat, co_go ? 1 : 0, loai);
          aMau.push(mau.r, mau.g, mau.b);
          aDen.push(den);
        }
      }
    }
    if (!vi_tri.length) return;
    const geo = hinh(vi_tri, phap, { aO: [aO, 4], aHat: [aHat, 4], aMau: [aMau, 3], aDen: [aDen, 1] },
      chiSoTu(vi_tri.length / 12));
    this._them(geo, vatKinh(this.phan_xa, this.huong_nang, this.toi), { do_bong: true });
    this.kinh = { geo, goc: Float32Array.from(aDen) };
  }

  /** Bật tắt đèn phòng các ô kính có tâm thoả ``trong(x, y, z)``; ``bat`` null là trả như cũ. */
  datDen(trong, bat) {
    if (!this.kinh) return 0;
    const { geo, goc } = this.kinh, p = geo.attributes.position, den = geo.attributes.aDen;
    let so = 0;
    for (let i = 0; i + 3 < p.count; i += 4) {          // mỗi ô: chân trái, chân phải, đỉnh phải, đỉnh trái
      if (!trong((p.getX(i) + p.getX(i + 1)) / 2, (p.getY(i) + p.getY(i + 2)) / 2,
                 (p.getZ(i) + p.getZ(i + 1)) / 2)) continue;
      const moi = bat === null ? goc[i] : !bat ? 0 : goc[i] >= 2 ? 2 : 1;     // 2: hành lang
      for (let j = i; j < i + 4; j++) den.setX(j, moi);
      so++;
    }
    den.needsUpdate = true;
    this.ban = true;
    return so;
  }

  /* Vệt sẫm sát chân tường: chỗ nhà chạm đất luôn thiếu sáng. */
  _bongChan(doan) {
    const vi_tri = [], mau = [], chi = [];
    const n = new THREE.Vector3(), len = new THREE.Vector3(0, 1, 0);
    for (const d of doan) {
      const [a, b] = d;
      n.subVectors(b, a).cross(len).normalize().multiplyScalar(2.2);
      const i = vi_tri.length / 3;
      for (const [p, k, al] of [[a, 0, 0.55], [b, 0, 0.55], [b, 1, 0], [a, 1, 0]]) {
        vi_tri.push(p.x + n.x * k, 0.03, p.z + n.z * k);
        mau.push(0, 0, 0, al);
      }
      chi.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
    if (!chi.length) return;
    this._them(hinh(vi_tri, null, { color: [mau, 4] }, chi), new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }), { do_bong: false, nhan_bong: false });
  }

  /* ── Mặt đất ────────────────────────────────────────────── */

  /* Vật liệu cỏ; ``bac`` là bậc lùi độ sâu (xem ``xepLop``), mỗi bậc một bản riêng. */
  _vatCo(bac = 0) {
    this.cac_vat_co ||= new Map();
    if (!this.cac_vat_co.has(bac)) {
      this.anh_co ||= this._giu(anhCo(this.dh));
      const vat = new THREE.MeshStandardMaterial({ map: this.anh_co, roughness: 0.92, metalness: 0, envMapIntensity: 0.55 });
      this.cac_vat_co.set(bac, bac ? xepLop(vat, bac) : vat);
      chen(vat, "co-thuc", (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", `
          {
            vec4 a = texture2D(map, vTg.xz / 4.6);
            vec4 b = texture2D(map, vTg.zx / 17.0 + 0.37);
            vec4 c = texture2D(map, vTg.xz * 0.93 + 0.61);        // lá gần, tả từng cọng
            float l = nhieu(vTg.xz * 0.11) * 0.6 + nhieu(vTg.xz * 0.45) * 0.4;
            float ua = smoothstep(0.52, 0.82, nhieu(vTg.xz * 0.055 + 3.1) * 0.7 + nhieu(vTg.zx * 0.31) * 0.3);
            float muot_co = smoothstep(0.55, 0.85, nhieu(vTg.zx * 0.083 + 9.7));
            vec3 mau = mix(a.rgb, b.rgb, 0.38) * mix(1.0, c.g * 2.6, 0.45 * exp(-length(vViewPosition) / 90.0));
            mau *= mix(vec3(1.0), vec3(1.34, 1.10, 0.86), ua);     // mảng cỏ úa nắng
            mau *= mix(vec3(1.0), vec3(0.74, 0.90, 0.92), muot_co); // mảng cỏ rậm, sẫm
            diffuseColor.rgb *= mau * (0.76 + 0.50 * l) * vec3(1.14, 1.06, 1.36);
          }`);
      });
    }
    return this.cac_vat_co.get(bac);
  }

  _dungDat(nhom, hop) {
    const tx = (hop.x0 + hop.x1) / 2, tz = (hop.z0 + hop.z1) / 2;
    const that = this.khu_that;
    const nen = new THREE.Mesh(new THREE.CircleGeometry(that ? 9000 : 2600, 96),
      that ? this._vatDatPho() : this._vatCo(BAC.nen));
    nen.geometry.rotateX(-Math.PI / 2);
    nen.position.set(tx, -0.08, tz);
    nen.receiveShadow = true;
    this.canh.add(nen);
    this.manh_co = [];
    for (const [ten, m] of nhom) {                    // mảng nền tệp khai tự vẽ
      if (!ten.startsWith("cq_md_nen_")) continue;
      const loai = ten.slice(10);
      const vat = loai === "nuoc" ? this._vatNuoc() : loai === "co" ? this._vatCo()
        : new THREE.MeshStandardMaterial({
          color: m.mau, roughness: m.vat.roughness, metalness: 0, side: THREE.DoubleSide,
        });
      this._them(m.geo, vat, { do_bong: false });
      if (loai === "co") this.manh_co.push(m.geo);
    }
    const co = nhom.get("cq_md_co");
    if (co) {
      this._them(co.geo, this._vatCo(), { do_bong: false });
      this.manh_co.push(co.geo);
    }
    const he = nhom.get("cq_md_via_he");
    if (he) {
      const gach = this._giu(anhGach(this.dh));
      const vat = chen(new THREE.MeshStandardMaterial({
        map: gach, color: "#e2d3bc", roughness: 0.72, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6,
      }), "he-thuc", (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>",
          `diffuseColor *= texture2D(map, vTg.xz / 2.4);
           diffuseColor.rgb *= 0.86 + 0.18 * nhieu(vTg.xz * 0.3) + 0.08 * nhieu(vTg.xz * 0.05);
           // Dải đá sẫm chia sân thành từng mảng lớn.
           vec2 dai = abs(fract(vTg.xz / 9.6 + 0.5) - 0.5) * 9.6;
           diffuseColor.rgb *= 1.0 - 0.17 * (1.0 - smoothstep(0.16, 0.16 + fwidth(vTg.x) + fwidth(vTg.z), min(dai.x, dai.y)));`);
      });
      this._them(he.geo, xepLop(vat, BAC.via_he), { do_bong: false });
    }
  }

  /* ── Cây, bụi ───────────────────────────────────────────── */

  _choCay(geo) {
    const p = geo.attributes.position, cum = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      let c = cum.find((k) => Math.hypot(k.x - x, k.z - z) < 0.45);
      if (!c) cum.push((c = { x: x, z: z, y: 0, sx: 0, sz: 0, n: 0 }));
      c.y = Math.max(c.y, y); c.sx += x; c.sz += z; c.n++;
    }
    return cum.map((c) => ({ x: c.sx / c.n, z: c.sz / c.n, cao: c.y / 0.66 }));
  }

  _bongTron() {
    if (!this.anh_tron) {
      const [c, g] = khungVe(128);
      const d = g.createRadialGradient(64, 64, 2, 64, 64, 62);
      d.addColorStop(0, "rgba(0,0,0,.62)");
      d.addColorStop(0.5, "rgba(0,0,0,.28)");
      d.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = d;
      g.fillRect(0, 0, 128, 128);
      this.anh_tron = this._giu(new THREE.CanvasTexture(c));
    }
    return this.anh_tron;
  }

  _dungCay(nhom) {
    const than = nhom.get("cq_md_cay_than_cay");
    for (const [ten, m] of nhom) if (ten.startsWith("cq_md_cay_")) m.geo.dispose();
    this.anh_la = this._giu(anhLa(this.dh, 3, { sac: 71, bao: 52, sang: 25 }));
    this.mau_cay = [0, 1, 2].map((i) => taoCay(41 + i * 13));
    this.vat_than = new THREE.MeshStandardMaterial({ color: "#9b8d74", roughness: 0.9 });
    this.vat_la = vatLa(this.anh_la, this.toi);
    if (!than) return;
    const cho = this._choCay(than.geo).filter((c) => !this._trenDuong(c.x, c.z));
    const r = boSo(7);
    for (let v = 0; v < 3; v++) {
      const ds = cho.filter((_, i) => i % 3 === v);
      if (!ds.length) continue;
      const a = new THREE.InstancedMesh(this.mau_cay[v].than, this.vat_than, ds.length);
      const b = new THREE.InstancedMesh(this.mau_cay[v].la, this.vat_la, ds.length);
      ds.forEach((c, i) => {
        const co = c.cao / CAO_CHUAN, quay = r() * 6.3;
        datBan(a, i, c.x, 0, c.z, co, quay);
        datBan(b, i, c.x, 0, c.z, co, quay);
      });
      a.castShadow = b.castShadow = true;
      a.receiveShadow = b.receiveShadow = true;
      this.canh.add(a, b);
      this._loiCay(b, ds.length, 0.72);
    }
    // Ba cọc chống cho mỗi cây mới trồng, và bóng tiếp xúc dưới gốc.
    const coc = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.045, 1, 6),
      new THREE.MeshStandardMaterial({ color: "#c2a878", roughness: 0.85 }), cho.length * 3);
    const bong = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this._bongTron(), transparent: true, depthWrite: false }), cho.length);
    const len = new THREE.Vector3(0, 1, 0);
    cho.forEach((c, i) => {
      const co = c.cao / CAO_CHUAN;
      for (let k = 0; k < 3; k++) {
        const g = k * 2.094 + 0.5;
        const chan = new THREE.Vector3(c.x + Math.cos(g) * 0.62 * co, 0, c.z + Math.sin(g) * 0.62 * co);
        const dau = new THREE.Vector3(c.x + Math.cos(g) * 0.07, 1.55 * co, c.z + Math.sin(g) * 0.07);
        const huong = dau.clone().sub(chan), dai = huong.length();
        coc.setMatrixAt(i * 3 + k, new THREE.Matrix4().compose(chan.add(dau).multiplyScalar(0.5),
          new THREE.Quaternion().setFromUnitVectors(len, huong.normalize()), new THREE.Vector3(1, dai, 1)));
      }
      datBan(bong, i, c.x, 0.035, c.z, 3.4 * co, 0);
    });
    coc.castShadow = true;
    this.canh.add(coc, bong);
  }

  /* Hàng rào cắt tỉa và khóm cây thấp, dựng bằng hàng nghìn nhánh lá nhỏ. */
  _dungBui(nhom, hop) {
    const bui = nhom.get("cq_md_bui");
    if (!bui) return;
    const hop_bui = [];
    for (const d of cacTam(bui.geo)) {
      if (Math.abs(d[0].y - d[2].y) > 1e-4 || d[0].y < 0.05) continue;
      const xs = d.map((p) => p.x), zs = d.map((p) => p.z);
      hop_bui.push({ x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), h: d[0].y });
    }
    bui.geo.dispose();
    if (this.khu_that) hop_bui.splice(0, hop_bui.length,
      ...hop_bui.filter((b) => !this._trenDuong((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2)));
    const r = boSo(19), la = boLa(), P = new THREE.Vector3(), T = new THREE.Vector3();
    const loi = [];
    for (const b of hop_bui) {
      const dai = b.x1 - b.x0, sau = b.z1 - b.z0, zc = (b.z0 + b.z1) / 2;
      const so = Math.round(dai * (sau + b.h * 1.8) * 34);
      for (let i = 0; i < so; i++) {
        const x = b.x0 + r() * dai, mat = r() * (sau + b.h * 1.8);
        const gon = 1 + 0.10 * Math.sin(x * 1.9) + 0.07 * Math.sin(x * 5.3);
        if (mat < sau) P.set(x, b.h * gon - r() * 0.1, b.z0 + mat);
        else P.set(x, r() * b.h * gon, (mat - sau < b.h * 0.9 ? b.z1 : b.z0) + (r() - 0.5) * 0.14);
        T.set(x, b.h * 0.3, zc);
        la.them(P, 0.24 + r() * 0.12, T, r, 0.55 + (P.y / b.h) * 0.45 + r() * 0.15);
      }
      const ruot = new THREE.BoxGeometry(dai, b.h * 0.82, sau * 0.75);
      ruot.translate((b.x0 + b.x1) / 2, b.h * 0.41, zc);
      loi.push(ruot);
    }
    if (loi.length) {
      this._them(mergeGeometries(loi), new THREE.MeshStandardMaterial({ color: "#2f451c", roughness: 1 }));
      loi.forEach((g) => g.dispose());
    }
    // Khóm trang trí lác đác phía sau hàng rào.
    for (const b of hop_bui) {
      for (let x = b.x0 + 1.5; x < b.x1 - 1; x += 2.2 + r() * 4) {
        const to = 0.45 + r() * 0.55;
        T.set(x, to * 0.8, b.z0 - 0.7 - r() * 1.4);
        const n = Math.round(60 * to + 30), sang = 0.8 + r() * 0.45;
        for (let i = 0; i < n; i++) {
          P.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(to * Math.cbrt(r())).add(T);
          la.them(P, 0.3 + r() * 0.15, T, r, sang * (0.75 + r() * 0.3));
        }
      }
    }
    this._them(la.hinh(), this.vat_la);
  }

  /* Nền chân trời: rặng cây và dãy nhà thấp, đều lùi hẳn sau vạch công trình. */
  _dungXaXa(hop, truoc) {
    if (this.khu_that) return;                        // đã có khu vực thật, không bày thêm
    const r = boSo(131);
    const tx = (hop.x0 + hop.x1) / 2;
    const cho = [];
    this.mau_xa = [taoCay(41, true), taoCay(54, true)];
    const co_duong = this._oCoDuong();
    const trong = (x, z) => (x > hop.x0 - 9 && x < hop.x1 + 9 && z > hop.z0 - 6 && z < truoc + 4) || co_duong(x, z);
    for (let i = 0; i < 900 && cho.length < 340; i++) {
      // Thành từng cụm rặng cây hai bên và phía sau.
      const x = tx + (r() - 0.5) * 620, z = truoc - 22 - r() * r() * 330;
      if (trong(x, z)) continue;
      cho.push({ x, z, co: 0.9 + r() * 1.1 });
    }
    for (let v = 0; v < 2; v++) {
      const ds = cho.filter((_, i) => i % 2 === v);
      const la = new THREE.InstancedMesh(this.mau_xa[v].la, this.vat_la, ds.length);
      const than = new THREE.InstancedMesh(this.mau_xa[v].than, this.vat_than, ds.length);
      ds.forEach((c, i) => {
        const quay = r() * 6.3;
        datBan(la, i, c.x, -0.9 * c.co, c.z, c.co * 1.35, quay, c.co);
        datBan(than, i, c.x, -0.9 * c.co, c.z, c.co, quay);
        la.setColorAt(i, new THREE.Color().setHSL(0.24 + r() * 0.05, 0.25, 0.55 + r() * 0.25));
      });
      this.canh.add(la, than);
    }

    const anh = [anhNhaXa(this.dh, 17), anhNhaXa(this.dh, 29)].map((a) => this._giu(a));
    const nha = [[], []];
    for (let i = 0; i < 90; i++) {
      const goc = r() * Math.PI * 2, xa = 420 + r() * 520;
      const rong = 22 + r() * 40, cao = 9 + r() * r() * 34;
      const g = new THREE.BoxGeometry(rong, cao, rong * (0.5 + r() * 0.5));
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * rong / 26, uv.getY(k) * cao / 28);
      g.rotateY(r() * 3);
      g.translate(tx + Math.sin(goc) * xa, cao / 2, (hop.z0 + hop.z1) / 2 + Math.cos(goc) * xa);
      nha[i % 2].push(g);
    }
    nha.forEach((ds, i) => {
      this._them(mergeGeometries(ds), new THREE.MeshStandardMaterial({
        map: anh[i], color: i ? "#dfe6ec" : "#f1ece2", roughness: 0.6, metalness: 0.1,
      }), { do_bong: false, nhan_bong: false });
      ds.forEach((g) => g.dispose());
    });
  }

  /* ── Khu vực thật theo toạ độ (OpenStreetMap) ───────────── */

  _trenDuong(x, z) {
    if (this.khu_that?.thiet_ke) return false;        // cây trong bản thiết kế đặt đúng chỗ khai
    for (const d of this.khu_that?.duong || []) {
      for (let i = 0; i + 1 < d.diem.length; i++) {
        const [ax, az] = d.diem[i], [bx, bz] = d.diem[i + 1];
        const dx = bx - ax, dz = bz - az;
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) < d.rong / 2 + 0.8) return true;
      }
    }
    return false;
  }

  _vatDatPho() {
    const vat = new THREE.MeshStandardMaterial({
      color: "#a29d90", roughness: 0.95, metalness: 0, envMapIntensity: 0.55,
    });
    xepLop(vat, BAC.nen);
    return chen(vat, "dat-pho", (sh) => sauMau(sh, `
      diffuseColor.rgb *= 0.82 + 0.22 * nhieu(vTg.xz * 0.045) + 0.14 * nhieu(vTg.xz * 0.4);`));
  }

  /* Mặt nước: một vật liệu chung cho biển, sông, hồ; có nước thì vẽ thêm ảnh soi. */
  _vatNuoc() {
    this.co_nuoc = true;
    return this.vat_nuoc ||= vatNuoc(chen, this.phan_chieu, this.gio);
  }

  /* Tường nhà lân cận: ô cửa kính vẽ ngay trên bề mặt, xa gần đều có. */
  _vatTuong(mau) {
    const vat = new THREE.MeshStandardMaterial({ color: mau, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
    return chen(vat, "tuong-lan-can", (sh) => {
      sh.uniforms.uToi = this.toi;
      sh.fragmentShader = "uniform float uToi;\n" + sh.fragmentShader
        // Đêm: khoảng nửa số ô cửa sáng đèn; nhìn xa thì lấy trung bình cho khỏi nhiễu.
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        {
          vec2 o_so = vec2(floor(ngang / 2.6), floor(tang));
          float bat = step(0.52, bam21(o_so + floor(dot(vTg.xz, vPhapTg.xz) * 0.37 + 0.13) * 7.31));
          vec3 anh_den = mix(vec3(1.0, 0.60, 0.26), vec3(0.70, 0.83, 1.0), step(0.8, bam21(o_so * vec2(1.7, 3.1))));
          totalEmissiveRadiance += uToi * mix(cuaK * bat, 0.13, mo) * mix(anh_den, vec3(1.0, 0.7, 0.42), mo) * 0.85;
        }`);
      sauMau(sh, `
        float ngang = dot(vTg.xz, normalize(vec2(-vPhapTg.z, vPhapTg.x) + 1e-5));
        float tang = vTg.y / 3.2;
        vec2 o = vec2(fract(ngang / 2.6), fract(tang));
        float cuaK = step(0.22, o.x) * step(o.x, 0.78) * step(0.3, o.y) * step(o.y, 0.78);
        float mo = smoothstep(0.3, 0.8, fwidth(ngang / 2.6) + fwidth(tang));
        cuaK = mix(cuaK, 0.27, mo);
        diffuseColor.rgb *= 0.93 + 0.12 * nhieu(vec2(ngang, vTg.y) * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.07, 0.11), cuaK);
        diffuseColor.rgb *= 1.0 - 0.14 * step(0.93, fract(tang)) * (1.0 - mo);`);
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.1, cuaK);")
        .replace("#include <metalnessmap_fragment>",
          "#include <metalnessmap_fragment>\n metalnessFactor = mix(metalnessFactor, 0.5, cuaK);");
    });
  }

  _dungKhuVuc(nhom) {
    const xoa = [], cau = [], rung = [], mai = [];
    this.nha_chan = [];                               // nhà đứng chắn góc ảnh
    for (const [ten, m] of nhom) {
      if (!ten.startsWith("cq_bc_")) continue;
      const chan = ten.startsWith("cq_bc_chan_");
      const loai = ten.slice(chan ? 11 : 6);
      // Cửa sổ đã vẽ trên tường; cây thay bằng cây có lá bên dưới.
      if (loai === "cua_so" || loai === "than_cay" || loai.startsWith("tan_cay")) { xoa.push(m.geo); continue; }
      let vat, do_bong = false;
      if (loai.startsWith("tuong_")) { vat = this._vatTuong(m.mau); do_bong = true; }
      else if (loai === "bien" || loai === "nuoc" || loai === "song") vat = this._vatNuoc();
      else if (loai === "co") { vat = this._vatCo(BAC.co_khu); this.manh_co.push(m.geo); }
      else if (loai === "co_day") { vat = xepLop(this._vatRung(m.mau), BAC.rung); rung.push(m.geo); }
      else {
        const duong = loai === "duong" || loai === "loi_bo";
        vat = new THREE.MeshStandardMaterial({
          color: m.mau, roughness: duong ? 0.9 : 0.78, metalness: 0, side: THREE.DoubleSide,
          // Lùi một chút để mặt đường của phần xe chạy (nếu có) nằm trên.
          polygonOffset: duong, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        });
        do_bong = loai.startsWith("mai_") || loai.endsWith("_cau");
      }
      const khoi = this._them(m.geo, vat, { do_bong });
      if (chan) this.nha_chan.push(khoi);
      if (/^(tuong_|mai_)/.test(loai) || loai.endsWith("_cau")) khoi.layers.enable(LOP_SOI);
      if (loai.endsWith("_cau") && loai !== "vach_cau") cau.push(m.geo);
      if (loai.startsWith("mai_")) mai.push(m.geo);
    }
    // Cột đèn và đèn trang trí của cầu, đèn đường phía xa, đèn trong khuôn viên.
    this.den_khu = [denCau(this.khu_that.cau), denTrangTri(this.khu_that.cau), denXa(this.khu_that.den_xa),
      denKhuonVien(this.khu_that.den_khuon_vien)];
    for (const d of this.den_khu) {
      this.canh.add(d.nhom);
      d.nhom.traverse((o) => o.layers.enable(LOP_SOI));         // đèn đêm in bóng xuống nước
    }
    if (cau.length) {                                 // khung bóng nắng không với tới hết cầu
      this.bong_cau = bongCau(cau);
      this.bong_cau.datNang(this.huong_nang, 1);
      this.canh.add(this.bong_cau.nhom);
    }
    this._trongCayKhu(nhom.get("cq_bc_than_cay"));
    this._trongRung(rung, mai);
    xoa.forEach((g) => g.dispose());
  }

  _vatRung(mau) {
    const vat = new THREE.MeshStandardMaterial({
      color: mau, roughness: 0.97, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.5,
    });
    return chen(vat, "nen-rung", (sh) => sauMau(sh, `
      diffuseColor.rgb *= 0.55 + 0.5 * nhieu(vTg.xz * 0.05) + 0.3 * nhieu(vTg.xz * 0.21);`));
  }

  /* Cây mọc dày trên mảng rừng, chừa khuôn viên công trình, mặt đường, đường dẫn cầu và chân nhà. */
  _trongRung(manh, mai) {
    if (!manh.length) return;
    const co_nha = new Set(), O = 8;
    for (const g of mai) {
      const p = g.attributes.position, chi = g.index, so = chi ? chi.count : p.count;
      for (let i = 0; i + 2 < so; i += 3) {
        const k = [0, 1, 2].map((j) => (chi ? chi.getX(i + j) : i + j));
        const xs = k.map((j) => p.getX(j)), zs = k.map((j) => p.getZ(j));
        for (let a = Math.floor(Math.min(...xs) / O); a <= Math.floor(Math.max(...xs) / O); a++)
          for (let b = Math.floor(Math.min(...zs) / O); b <= Math.floor(Math.max(...zs) / O); b++)
            co_nha.add(`${a},${b}`);
      }
    }
    const r = boSo(67), kv = this.khuon_vien;
    const duoi_cau = (x, z) => (this.khu_that.cau || []).some((c) => c.diem.some(([ax, ay, az], i) => {
      if (!i) return false;
      const [bx, by, bz] = c.diem[i - 1];
      if (Math.min(ay, by) > 14) return false;        // nhịp cao hẳn hơn ngọn cây
      const dx = bx - ax, dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(x - ax - dx * t, z - az - dz * t) < c.rong / 2 + 6;
    }));
    const trong_vien = (x, z) => x > kv.min.x - 5 && x < kv.max.x + 5 && z > kv.min.z - 5 && z < kv.max.z + 5;
    const cho = choCo(manh, new THREE.Vector3(), 4000, 9000, r, (x, z) => trong_vien(x, z)
      || co_nha.has(`${Math.floor(x / O)},${Math.floor(z / O)}`) || this._trenDuong(x, z) || duoi_cau(x, z));
    const rung = rungCay(cho, r);
    if (rung) this.canh.add(rung);
  }

  /* Đứng đúng góc ảnh thì ẩn nhà chắn (ảnh mẫu không có chúng), xoay đi thì hiện. */
  _anHienNhaChan() {
    if (!this.nha_chan?.length || !this.cho) return;
    const goc_anh = !this.bay.dang && this.may_anh.position.distanceTo(this.cho) < 1
      && this.dk.target.distanceTo(this.dich) < 1;
    if (this.nha_chan[0].visible === !goc_anh) return;
    this.nha_chan.forEach((m) => { m.visible = !goc_anh; });
    this.may.shadowMap.needsUpdate = true;
    this.ban = true;
  }

  /* Cây của khu vực: mỗi thân gốc là 24 đỉnh liền nhau, lấy chỗ và chiều cao từ đó. */
  _trongCayKhu(than) {
    if (!than) return;
    const p = than.geo.attributes.position, cho = [];
    for (let i = 0; i + 24 <= p.count; i += 24) {
      let x = 0, z = 0, y = 0;
      for (let k = i; k < i + 24; k++) { x += p.getX(k); z += p.getZ(k); y = Math.max(y, p.getY(k)); }
      if (!this._trenDuong(x / 24, z / 24)) cho.push({ x: x / 24, z: z / 24, co: y / 0.55 / CAO_CHUAN });
    }
    this.mau_xa = [taoCay(41, true), taoCay(54, true)];
    const r = boSo(131);
    for (let v = 0; v < 2; v++) {
      const ds = cho.filter((_, i) => i % 2 === v);
      if (!ds.length) continue;
      const la = new THREE.InstancedMesh(this.mau_xa[v].la, this.vat_la, ds.length);
      const goc = new THREE.InstancedMesh(this.mau_xa[v].than, this.vat_than, ds.length);
      ds.forEach((c, i) => {
        const quay = r() * 6.3;
        datBan(la, i, c.x, 0, c.z, c.co, quay);
        datBan(goc, i, c.x, 0, c.z, c.co, quay);
        la.setColorAt(i, new THREE.Color().setHSL(0.24 + r() * 0.05, 0.25, 0.6 + r() * 0.25));
      });
      la.castShadow = goc.castShadow = true;
      this.canh.add(la, goc);
      this._loiCay(la, ds.length, 1);
    }
  }

  /* Lõi tán đặt đúng chỗ, đúng cỡ từng cây đã trồng (chép ma trận của lớp lá). */
  _loiCay(la, so, co) {
    this.vat_loi ||= vatLoiTan();
    const loi = new THREE.InstancedMesh(loiTan(boSo(77), CAO_CHUAN, co), this.vat_loi, so);
    const m = new THREE.Matrix4(), r = boSo(91), mau = new THREE.Color();
    for (let i = 0; i < so; i++) {
      la.getMatrixAt(i, m);
      loi.setMatrixAt(i, m);
      loi.setColorAt(i, mau.setHSL(0.20 + r() * 0.12, 0.22, 0.62 + r() * 0.3));
    }
    loi.receiveShadow = true;
    this.canh.add(loi);
  }

  /* Bụi cỏ mọc thật trên các mảng cỏ quanh công trình, để nhìn gần không phẳng lì. */
  _dungThamCo() {
    if (!this.manh_co.length || !this.khu) return;
    const tam = new THREE.Vector3((this.khu.x0 + this.khu.x1) / 2, 0, (this.khu.z0 + this.khu.z1) / 2);
    const ban_kinh = Math.max(this.khu.x1 - this.khu.x0, this.khu.z1 - this.khu.z0) / 2 + 180;
    const duong = this._oCoDuong();
    const r = boSo(53);
    const cho = choCo(this.manh_co, tam, ban_kinh, 60000, r, (x, z) => this._trenDuong(x, z) || duong(x, z));
    const tham = thamCo(cho, r);
    if (tham) this.canh.add(tham);
    this.manh_co = [];
  }

  /** Hướng đang nhìn, độ so với trục y của tệp khai (cộng hướng máy ảnh ra la bàn). */
  get huongNhin() {
    const v = this.dk.target.clone().sub(this.may_anh.position);
    return THREE.MathUtils.radToDeg(Math.atan2(v.x, -v.z));
  }

  /* ── Bay xem ────────────────────────────────────────────── */

  /** Vào hoặc ra chế độ bay theo con trỏ; trả về đang bay hay không. */
  bayXem(bat = !this.bay.dang) {
    if (bat === this.bay.dang || (bat && !this.sanSang)) return this.bay.dang;
    if (bat) {
      // Lưới độ cao dựng một lần cho mỗi cảnh; xe cộ đi lại nên không tính.
      this.mai ||= luoiCao(this.canh, (o) => o === this.gt?.nhom || o === this.xe_cau?.nhom);
      this.bay.vao({ mai: this.mai });
    } else {
      this.bay.ra();
    }
    this._anHienNhaChan();
    this.ban = true;
    this.hop.dispatchEvent(new CustomEvent("bay", { detail: this.bay.dang }));
    return this.bay.dang;
  }

  /* Nhìn từ trên cao theo một hướng (độ so với trục y của tệp khai). */
  _nhinVe(huong_do, he_so) {
    this.bayXem(false);
    const h = this.khu, goc = THREE.MathUtils.degToRad(huong_do);
    const tam = new THREE.Vector3((h.x0 + h.x1) / 2, h.cao * 0.3, (h.z0 + h.z1) / 2);
    const R = Math.max(h.cao * 2.4, (h.x1 - h.x0) * 1.4, 150) * he_so;
    this.may_anh.position.set(tam.x - Math.sin(goc) * R, tam.y + R * 0.5, tam.z + Math.cos(goc) * R);
    this.dk.target.copy(tam);
    this.dk.update();
    this.ban = true;
  }

  /** Đứng phía đối diện biển, nhìn qua công trình ra biển. */
  nhinBien() {
    const b = this.khu_that?.bien;
    if (b) this._nhinVe(b.huong_do - this.khu_that.huong_do, 1.3);
  }

  toanCanh() { this._nhinVe(this.huongNhin, 2.4); }

  /* ── Nắng ───────────────────────────────────────────────── */

  _dungNang(hop) {
    this.nang = new THREE.DirectionalLight(new THREE.Color("#fff0d6"), 3.3);
    this.nang.castShadow = true;
    const co = Math.min(4096, this.may.capabilities.maxTextureSize);
    this.nang.shadow.mapSize.set(co, co);
    this.nang.shadow.bias = -0.00015;
    this.nang.shadow.normalBias = 0.07;
    this.hop_nang = hop;
    this._datBong(this.huong_nang);
    this.troi_hat = new THREE.HemisphereLight(0xcfe2ff, 0x9b948c, 0.45);
    this.canh.add(this.nang, this.nang.target, this.troi_hat);
  }

  /* Khung bóng ôm công trình. ``theo_gio``: nắng đổi trong ngày, nên chừa thêm sân quanh nhà
     và đoạn bóng đổ dài lúc mặt trời thấp. */
  _datBong(huong, theo_gio = false) {
    const hop = this.hop_nang, nang = this.nang;
    const tam = new THREE.Vector3((hop.x0 + hop.x1) / 2, hop.cao / 3, (hop.z0 + hop.z1) / 2);
    nang.position.copy(tam).addScaledVector(huong, 500);
    nang.target.position.copy(tam);
    const nhin = new THREE.Matrix4().lookAt(nang.position, tam, new THREE.Vector3(0, 1, 0))
      .setPosition(nang.position).invert();
    const bao = new THREE.Box3(), p = new THREE.Vector3();
    const khoi = [
      [hop.x0 - 6, hop.x1 + 6, 0, hop.cao + 5, hop.z0 - 6, hop.z1 + 6],
      [hop.x0 - 16, hop.x1 + 16, 0, 8, hop.z1, 6],
    ];
    if (theo_gio) khoi.push([hop.x0 - 60, hop.x1 + 60, 0, 1, hop.z0 - 60, hop.z1 + 60]);
    for (const [x0, x1, y0, y1, z0, z1] of khoi)
      for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1])
        bao.expandByPoint(p.set(x, y, z).applyMatrix4(nhin));
    const near = theo_gio ? 1 : Math.max(1, -bao.max.z - 20);
    const far = -bao.min.z + 20 + (theo_gio ? Math.min(500, hop.cao / Math.max(0.08, huong.y)) : 0);
    Object.assign(nang.shadow.camera,
      { left: bao.min.x, right: bao.max.x, bottom: bao.min.y, top: bao.max.y, near, far });
    nang.shadow.camera.updateProjectionMatrix();
    if (theo_gio) nang.shadow.bias = -0.035 / (far - near);   // giữ độ lệch ~3,5 cm dù khung sâu
  }

  /**
   * Đặt mặt trời theo ``nang_huong`` (độ, so với trục y của tệp khai) và ``nang_cao`` (âm là đêm),
   * rồi đổi nắng, trời, sương và bật đèn cho khớp.
   */
  datNang(nang_huong, nang_cao) {
    const h = THREE.MathUtils.degToRad(nang_huong), c = THREE.MathUtils.degToRad(nang_cao);
    this.huong_nang.set(Math.sin(h) * Math.cos(c), Math.sin(c), -Math.cos(h) * Math.cos(c));
    const toi = 1 - muot(-6, 3, nang_cao);
    this.toi.value = toi;
    for (const [vat, ngay, dem] of this.den) vat.emissiveIntensity = ngay + (dem - ngay) * toi;

    // Mặt trời lặn hẳn thì đèn hướng đóng vai trăng; lúc chuyển cả hai đều tắt nên không giật.
    const trang = nang_cao <= -2;
    const huong = trang ? new THREE.Vector3(-0.45, 0.72, 0.53).normalize()
      : new THREE.Vector3(this.huong_nang.x, Math.max(0.035, this.huong_nang.y), this.huong_nang.z).normalize();
    this.nang.intensity = trang ? 0.32 * muot(-2, -9, nang_cao) : 3.3 * muot(-2, 7, nang_cao);
    this.nang.color.copy(trang ? new THREE.Color("#9fb4ff") : pha("#ff8a3d", "#fff0d6", muot(1, 22, nang_cao)));
    this._datBong(huong, true);
    this.bong_cau?.datNang(huong, trang ? 0 : muot(-1, 10, nang_cao));
    // Nắng xiên rọi mặt đất rất yếu: trời bù sáng thêm cho giờ sớm, giờ chiều khỏi xỉn.
    this.troi_hat.intensity = 0.45 + 0.5 * (1 - muot(8, 30, nang_cao)) * (1 - toi);
    this.troi_hat.color.copy(pha("#cfe2ff", "#5a6a9c", toi));
    this.troi_hat.groundColor.copy(pha("#9b948c", "#6a5338", toi));
    this.quang && (this.quang.visible = toi > 0.01, this.quang.material.opacity = 0.24 * toi);
    this.gt?.datToi(toi);
    for (const d of this.den_khu || []) d.datToi(toi);
    this.xe_cau?.datToi(toi);

    // Vẽ lại trời và nguồn soi tốn thời gian: chỉ làm khi mặt trời đã dời đủ xa.
    if (!this.nang_da_ve || this.nang_da_ve.angleTo(this.huong_nang) > THREE.MathUtils.degToRad(1.5)) {
      this.nang_da_ve = this.huong_nang.clone();
      this._veTroi(nang_cao, toi);
    }
    this.may.shadowMap.needsUpdate = true;            // đặt sau khi vẽ trời, kẻo bị cảnh trời "tiêu" mất
    this.ban = true;
  }

  _veTroi(nang_cao, toi) {
    const chieu = (1 - muot(3, 20, nang_cao)) * muot(-7, 0, nang_cao);
    const mau = TROI_NGAY.map((c, i) => pha(c, TROI_CHIEU[i], chieu).lerp(new THREE.Color(TROI_DEM[i]), toi));
    const dia = new THREE.Color().setRGB(1.0, 0.88, 0.66).lerp(new THREE.Color().setRGB(1.0, 0.5, 0.18), chieu)
      .multiplyScalar(muot(-6, 1, nang_cao));
    for (const vat of this.vat_troi) {
      const u = vat.uniforms;
      [u.c0, u.c1, u.c2, u.c3, u.c4, u.uDat, u.uMay].forEach((x, i) => x.value.copy(mau[i]));
      u.uDia.value.copy(dia);
    }
    // Đất, nhà, cây mà kính soi lại cũng tối đi theo.
    const nhuom = new THREE.Color(1, 1, 1).lerp(new THREE.Color(1.0, 0.82, 0.68), chieu)
      .multiplyScalar(1 - 0.95 * toi);
    for (const [vat, goc] of this.mau_soi) vat.color.copy(goc).multiply(nhuom);
    this.ve_lai.forEach((ve) => ve());
    const moi = this.loc.fromCubemap(this.phan_xa);
    this.moiTruong.dispose();
    this.moiTruong = moi;
    this.canh.environment = moi.texture;
    this.canh.fog.color.copy(pha(MAU_CHAN_TROI, "#e6ab8c", chieu).lerp(new THREE.Color("#222a47"), toi));
  }

  /* Quầng sáng đèn hắt ra sân quanh công trình; chỉ hiện khi trời tối. */
  _dungQuang(hop) {
    const [c, g] = khungVe(256);
    const tron = g.createRadialGradient(128, 128, 20, 128, 128, 128);
    tron.addColorStop(0, "rgba(225,236,255,1)");
    tron.addColorStop(0.45, "rgba(215,230,255,.55)");
    tron.addColorStop(1, "rgba(205,224,255,0)");
    g.fillStyle = tron;
    g.fillRect(0, 0, 256, 256);
    const anh = this._giu(new THREE.CanvasTexture(c));
    anh.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.PlaneGeometry((hop.x1 - hop.x0) + 44, (hop.z1 - hop.z0) + 44).rotateX(-Math.PI / 2);
    this.quang = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      map: anh, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.quang.position.set((hop.x0 + hop.x1) / 2, 0.06, (hop.z0 + hop.z1) / 2);
    this.quang.visible = false;
    this.canh.add(this.quang);
  }

  /* ── Điều khiển ─────────────────────────────────────────── */

  /* Góc đang xem, để Blender dựng đúng như thấy; null khi đang đúng góc ảnh mẫu. */
  get mayDangXem() {
    if (!this.cho || (this.may_anh.position.distanceTo(this.cho) < 1
        && this.dk.target.distanceTo(this.dich) < 1)) return null;
    return { vi_tri: this.may_anh.position.toArray(), dich: this.dk.target.toArray(), fov_do: this.may_anh.fov };
  }

  veGocDau() {
    if (!this.dich) return;
    this.bayXem(false);
    this.may_anh.position.copy(this.cho);
    this.dk.target.copy(this.dich);
    this.dk.update();
    this.ban = true;
  }

  thuPhong(he_so) {
    this.bayXem(false);
    const v = this.may_anh.position.clone().sub(this.dk.target).multiplyScalar(he_so);
    v.clampLength(this.dk.minDistance, this.dk.maxDistance);
    this.may_anh.position.copy(this.dk.target).add(v);
    this.dk.update();
    this.ban = true;
  }

  tuQuay() {
    this.bayXem(false);
    this.dk.autoRotate = !this.dk.autoRotate;
    return this.dk.autoRotate;
  }

  /** Ảnh PNG đang xem, có ghi nguồn dữ liệu ở góc. */
  taiPng(nguon) {
    this._datTi(this.ti_tinh);                        // ảnh tải về luôn ở độ nét cao nhất
    this._ve();                                       // vẽ ngay trước khi chép, khỏi giữ bộ đệm
    const goc = this.may.domElement;
    const [c, g] = khungVe(goc.width, goc.height);
    g.drawImage(goc, 0, 0);
    if (nguon) {
      const co = Math.max(12, Math.round(c.width / 110));
      g.font = `${co}px sans-serif`;
      const rong = g.measureText(nguon).width;
      g.fillStyle = "rgba(255,255,255,.8)";
      g.fillRect(c.width - rong - co, c.height - co * 1.7, rong + co, co * 1.7);
      g.fillStyle = "#111";
      g.fillText(nguon, c.width - rong - co / 2, c.height - co * 0.5);
    }
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = "canh-3d.png";
    a.click();
  }

  huy() {
    if (!this.song) return;
    this.song = false;
    this.coLai.disconnect();
    this.bay.ra();
    this.dk.dispose();
    if (this.gt) {
      this.canh.remove(this.gt.nhom);
      this.gt.huy();
    }
    if (this.xe_cau) {
      this.canh.remove(this.xe_cau.nhom);
      this.xe_cau.huy();
    }
    this.canh.traverse((o) => {
      if (o.isLight) o.shadow?.dispose();
      if (!o.isMesh) return;
      o.geometry.dispose();
      o.material.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
    [...(this.mau_cay || []), ...(this.mau_xa || [])].forEach((m) => { m.than.dispose(); m.la.dispose(); });
    this.anh.forEach((a) => a.dispose());
    this.dich_ve.forEach((d) => d.dispose());
    this.phan_chieu.dispose();
    this.tam_troi.forEach((x) => x.dispose());
    for (const d of this.den_khu || []) d.dispose();
    this.moiTruong?.dispose();
    this.loc?.dispose();
    this.may.dispose();
    this.may.forceContextLoss();
    this.may.domElement.remove();
  }
}
