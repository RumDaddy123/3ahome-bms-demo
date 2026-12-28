/**
 * Phần thiên nhiên của cảnh: bóng cầu in xuống nước và đất, mặt nước soi bóng, lõi tán cây và
 * bụi cỏ. Chỉ dùng lõi Three.js, không thêm tệp ảnh nào.
 */

import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/** Lớp (``layers``) của những vật được mặt nước soi lại: nhà, cầu, đèn. */
export const LOP_SOI = 1;

/* ── Bóng cầu ────────────────────────────────────────────────── */

/* Ma trận dồn mọi điểm theo hướng nắng ``huong`` xuống mặt phẳng ``y = cao``. */
export function maTranBong(huong, cao, ra = new THREE.Matrix4()) {
  const k = Math.max(0.12, huong.y), a = huong.x / k, b = huong.z / k;   // nắng rất xiên: chặn bớt
  return ra.set(1, -a, 0, cao * a, 0, 0, 0, cao, 0, -b, 1, cao * b, 0, 0, 0, 1);
}

/**
 * Bóng của cả cây cầu, vẽ bằng chính hình cầu ép phẳng xuống nước. Khung bóng nắng chỉ ôm
 * được khu công trình, còn cầu dài vài km; cách này đủ cả cầu ở mọi góc nhìn. Khuôn tô
 * (stencil) để chỗ hai nhịp đè nhau không bị sẫm hai lần.
 */
export function bongCau(cac_hinh, cao = 0.06) {
  const vat = new THREE.MeshBasicMaterial({
    color: "#061019", transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const nhom = new THREE.Group();
  for (const g of cac_hinh) {
    const m = new THREE.Mesh(g, vat);
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;                          // hình đã bị ép đi chỗ khác
    nhom.add(m);
  }
  return {
    nhom,
    datNang(huong, do_dam) {
      for (const m of nhom.children) {
        maTranBong(huong, cao, m.matrix);
        m.matrixWorldNeedsUpdate = true;
      }
      vat.opacity = 0.42 * do_dam;
      nhom.visible = do_dam > 0.02;
    },
  };
}

/* ── Mặt nước ────────────────────────────────────────────────── */

/** Ảnh soi của mặt nước phẳng: vẽ cảnh từ máy ảnh đối xứng qua mặt nước, nửa độ nét. */
export class PhanChieu {
  constructor(cao = 0.01) {
    this.cao = cao;
    this.dich = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.may_anh = new THREE.PerspectiveCamera();
    this.may_anh.layers.set(LOP_SOI);
    this.u = {
      uPC: { value: this.dich.texture }, uMaPC: { value: new THREE.Matrix4() }, uCoPC: { value: 0 },
    };
    this._kich = new THREE.Vector2();
  }

  /** Đặt máy ảnh soi đối xứng với ``may_anh`` qua mặt nước và tính ma trận tra ảnh. */
  datMayAnh(may_anh) {
    const c = this.may_anh, lat = (v) => { v.y = 2 * this.cao - v.y; return v; };
    may_anh.updateMatrixWorld();
    const vi_tri = new THREE.Vector3().setFromMatrixPosition(may_anh.matrixWorld);
    const nhin = may_anh.getWorldDirection(new THREE.Vector3()).add(vi_tri);
    c.up.setFromMatrixColumn(may_anh.matrixWorld, 1);
    c.up.y = -c.up.y;
    lat(c.position.copy(vi_tri));
    c.lookAt(lat(nhin));
    c.updateMatrixWorld();
    c.projectionMatrix.copy(may_anh.projectionMatrix);
    c.projectionMatrixInverse.copy(may_anh.projectionMatrixInverse);
    this.u.uMaPC.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
  }

  ve(may, canh, may_anh) {
    const k = may.getDrawingBufferSize(this._kich);
    const rong = Math.max(4, Math.round(k.x / 2)), cao = Math.max(4, Math.round(k.y / 2));
    if (this.dich.width !== rong || this.dich.height !== cao) this.dich.setSize(rong, cao);
    this.u.uCoPC.value = may_anh.position.y > this.cao ? 1 : 0;
    if (!this.u.uCoPC.value) return;
    this.datMayAnh(may_anh);
    const bong = may.shadowMap.needsUpdate;           // bóng nắng phải vẽ từ máy ảnh chính
    may.shadowMap.needsUpdate = false;
    may.setRenderTarget(this.dich);
    may.render(canh, this.may_anh);
    may.setRenderTarget(null);
    may.shadowMap.needsUpdate = bong;
  }

  dispose() { this.dich.dispose(); }
}

const NUOC_DAU = `
uniform float uT; uniform sampler2D uPC; uniform mat4 uMaPC; uniform float uCoPC;
vec2 gonNuoc = vec2(0.0);
/* Độ dốc của một lớp sóng (bước sóng dai, độ cao cao); xa quá thì tắt cho khỏi nhiễu. */
vec2 lopSong(vec2 q, vec2 h, float dai, float cao, float xa) {
  float k = 6.2832 / dai;
  return h * cos(dot(q, h) * k + uT * sqrt(9.8 * k)) * cao * k * exp(-xa / (dai * 80.0));
}`;

/**
 * Vật liệu nước: sóng nhiều lớp chuyển động, màu đổi theo vùng, soi trời và cầu, nhà (càng nhìn
 * xiên càng rõ), nắng lấp lánh. ``chen`` là hàm chèn shader của cảnh (cho sẵn ``vTg``, ``nhieu``).
 */
export function vatNuoc(chen, phan_chieu, thoi_gian) {
  const vat = new THREE.MeshStandardMaterial({
    color: "#ffffff", roughness: 0.13, metalness: 0, envMapIntensity: 0.45, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  return chen(vat, "nuoc-song", (sh) => {
    Object.assign(sh.uniforms, phan_chieu.u, { uT: thoi_gian });
    sh.fragmentShader = sh.fragmentShader
      .replace("void main() {", `${NUOC_DAU}\nvoid main() {`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          float v = 0.65 * nhieu(vTg.xz * 0.0045) + 0.35 * nhieu(vTg.zx * 0.021);
          diffuseColor.rgb = mix(vec3(0.010, 0.066, 0.092), vec3(0.040, 0.140, 0.125),
                                 smoothstep(0.32, 0.72, v));
        }`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        {
          vec2 q = vTg.xz + 6.0 * vec2(nhieu(vTg.xz * 0.04), nhieu(vTg.xz * 0.04 + 7.3));
          float xa = length(vViewPosition);
          vec2 d = lopSong(q, normalize(vec2(0.90, 0.35)), 29.0, 0.17, xa)
                 + lopSong(q, normalize(vec2(0.55, -0.80)), 13.0, 0.085, xa)
                 + lopSong(q, normalize(vec2(-0.20, 1.00)), 6.1, 0.045, xa)
                 + lopSong(q, normalize(vec2(-0.85, -0.30)), 2.9, 0.022, xa);
          d *= 0.45 + 1.1 * smoothstep(0.3, 0.75, nhieu(vTg.xz * 0.007 + uT * 0.02));   // vệt gió
          d += (vec2(nhieu(q * 0.9 + uT * 0.6), nhieu(q.yx * 0.9 - uT * 0.5)) - 0.5)
               * 0.16 * exp(-xa / 320.0);
          gonNuoc = d;
          normal = normalize((viewMatrix * vec4(-d.x, 1.0, -d.y, 0.0)).xyz);
        }`)
      .replace("#include <tonemapping_fragment>", `{
          vec3 nhin = normalize(cameraPosition - vTg);
          vec3 n = normalize(vec3(-gonNuoc.x, 1.0, -gonNuoc.y));
          float f = 0.04 + 0.96 * pow(1.0 - clamp(dot(nhin, n), 0.0, 1.0), 4.0);
          vec4 p = uMaPC * vec4(vTg, 1.0);
          vec2 uv = p.xy / p.w + gonNuoc * 0.07;
          vec3 soi = texture2D(uPC, clamp(uv, 0.002, 0.998)).rgb;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, soi, clamp(f * 1.4 + 0.08, 0.0, 0.85) * uCoPC);
        }
        #include <tonemapping_fragment>`);
  });
}

/* ── Cây và cỏ ───────────────────────────────────────────────── */

/**
 * Lõi tán: mấy khối lồi lõm sẫm màu nằm trong lớp lá, cho tán cây đặc và có mảng sáng tối khi
 * nhìn xa. ``cao`` là chiều cao chuẩn của cây, ``co`` thu phóng bán kính.
 */
export function loiTan(ngau_nhien, cao, co = 1) {
  const khoi = [], truc = new THREE.Vector3();
  const cho = [[0, 0.70, 0, 0.92], [0.55, 0.62, 0.25, 0.60], [-0.45, 0.66, -0.40, 0.62],
    [0.05, 0.86, -0.05, 0.58], [-0.30, 0.58, 0.50, 0.52]];
  for (const [x, y, z, r] of cho) {
    const g = new THREE.IcosahedronGeometry(r * co, 2);
    g.deleteAttribute("uv");
    g.deleteAttribute("normal");
    const tron = mergeVertices(g), p = tron.attributes.position, mau = [];
    const pha = ngau_nhien() * 6.3;
    for (let i = 0; i < p.count; i++) {
      truc.fromBufferAttribute(p, i).normalize();
      const gon = 1 + 0.22 * Math.sin(truc.x * 6.1 + pha) * Math.sin(truc.y * 5.3 + pha)
        + 0.16 * Math.sin(truc.z * 8.7 - pha);
      p.setXYZ(i, p.getX(i) * gon + x * co, p.getY(i) * gon * 0.85 + y * cao, p.getZ(i) * gon + z * co);
      const sang = 0.62 + 0.38 * Math.max(0, truc.y);             // đáy tán sẫm hơn ngọn
      mau.push(sang, sang, sang);
    }
    tron.setAttribute("color", new THREE.Float32BufferAttribute(mau, 3));
    tron.computeVertexNormals();
    khoi.push(tron);
    g.dispose();
  }
  const ra = mergeGeometries(khoi);
  khoi.forEach((g) => g.dispose());
  return ra;
}

export const vatLoiTan = () => new THREE.MeshStandardMaterial({
  color: "#48652a", roughness: 0.92, metalness: 0, vertexColors: true, envMapIntensity: 0.5,
});

/* Một bụi cỏ: vài lá mảnh ngả ra ngoài, gốc sẫm ngọn sáng. */
function bui(ngau_nhien) {
  const vi_tri = [], phap = [], mau = [];
  const goc_mau = new THREE.Color("#5d7a26"), ngon = new THREE.Color("#a9c255");
  for (let k = 0; k < 7; k++) {
    const a = ngau_nhien() * 6.3, lech = ngau_nhien() * 0.2, h = 0.08 + ngau_nhien() * 0.1;
    const x = Math.cos(a) * lech, z = Math.sin(a) * lech, w = 0.022;
    const nx = -Math.sin(a) * w, nz = Math.cos(a) * w, nga = 0.05 + ngau_nhien() * 0.12;
    vi_tri.push(x - nx, 0, z - nz, x + nx, 0, z + nz, x + Math.cos(a) * nga, h, z + Math.sin(a) * nga);
    for (const c of [goc_mau, goc_mau, ngon]) {
      mau.push(c.r, c.g, c.b);
      phap.push(0, 1, 0);                             // sáng đều như thảm cỏ, không theo từng lá
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(vi_tri, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(phap, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(mau, 3));
  return g;
}

/**
 * Chỗ mọc bụi cỏ: rải đều theo diện tích trên các tam giác cỏ trong bán kính ``ban_kinh`` quanh
 * ``tam``, bỏ chỗ ``tranh(x, z)`` (mặt đường).
 */
export function choCo(cac_hinh, tam, ban_kinh, toi_da, ngau_nhien, tranh = () => false) {
  const tg = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let tong = 0;
  for (const g of cac_hinh) {
    const p = g.attributes.position, chi = g.index;
    const so = (chi ? chi.count : p.count) / 3;
    for (let i = 0; i < so; i++) {
      [a, b, c].forEach((v, k) => v.fromBufferAttribute(p, chi ? chi.getX(i * 3 + k) : i * 3 + k));
      const gan = Math.min(...[a, b, c].map((v) => Math.hypot(v.x - tam.x, v.z - tam.z)));
      if (gan > ban_kinh) continue;
      const dt = new THREE.Triangle(a, b, c).getArea();
      if (!(dt > 0.01)) continue;
      tg.push([a.clone(), b.clone(), c.clone(), dt]);
      tong += dt;
    }
  }
  const so = Math.min(toi_da, Math.round(tong * 2.2)), ra = [];
  let du = ngau_nhien();                              // phần dư dồn qua tam giác sau
  for (const [p, q, s, dt] of tg) {
    du += (dt / tong) * so;
    for (; du >= 1; du--) {
      let u = ngau_nhien(), v = ngau_nhien();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const x = p.x + (q.x - p.x) * u + (s.x - p.x) * v, z = p.z + (q.z - p.z) * u + (s.z - p.z) * v;
      const y = p.y + (q.y - p.y) * u + (s.y - p.y) * v;
      if (Math.hypot(x - tam.x, z - tam.z) <= ban_kinh && !tranh(x, z)) ra.push({ x, y, z });
    }
  }
  return ra;
}

/** Khối ``InstancedMesh`` các bụi cỏ ở những chỗ ``cho``; không có chỗ nào thì ``null``. */
export function thamCo(cho, ngau_nhien) {
  if (!cho.length) return null;
  const m = new THREE.InstancedMesh(bui(ngau_nhien), new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6,
  }), cho.length);
  const bien = new THREE.Matrix4(), quay = new THREE.Quaternion(), co = new THREE.Vector3();
  const len = new THREE.Vector3(0, 1, 0), vi_tri = new THREE.Vector3(), mau = new THREE.Color();
  cho.forEach((c, i) => {
    const k = 0.7 + ngau_nhien() * 0.6;
    m.setMatrixAt(i, bien.compose(vi_tri.set(c.x, c.y, c.z),
      quay.setFromAxisAngle(len, ngau_nhien() * 6.3), co.set(k, k * (0.8 + ngau_nhien() * 0.5), k)));
    m.setColorAt(i, mau.setHSL(0.17 + ngau_nhien() * 0.12, 0.25, 0.68 + ngau_nhien() * 0.3));
  });
  m.receiveShadow = true;
  return m;
}

/**
 * Rừng ở xa: mỗi cây chỉ là một tán lồi lõm, đủ cho mảng cây dày nhìn từ trên cao có khối và
 * bóng râm thay vì một mảng màu phẳng.
 */
export function rungCay(cho, ngau_nhien) {
  if (!cho.length) return null;
  const g = new THREE.IcosahedronGeometry(1, 1);
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  const tan = mergeVertices(g), p = tan.attributes.position, mau = [], v = new THREE.Vector3();
  g.dispose();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const gon = 0.82 + ngau_nhien() * 0.42;
    p.setXYZ(i, v.x * gon, v.y * gon, v.z * gon);
    const sang = 0.58 + 0.42 * Math.max(0, v.y);
    mau.push(sang, sang, sang);
  }
  tan.setAttribute("color", new THREE.Float32BufferAttribute(mau, 3));
  tan.computeVertexNormals();
  const m = new THREE.InstancedMesh(tan, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.55,
  }), cho.length);
  const bien = new THREE.Matrix4(), quay = new THREE.Quaternion(), co = new THREE.Vector3();
  const len = new THREE.Vector3(0, 1, 0), vi_tri = new THREE.Vector3(), mau_cay = new THREE.Color();
  cho.forEach((c, i) => {
    const r = 3.2 + ngau_nhien() * 3.2;
    m.setMatrixAt(i, bien.compose(vi_tri.set(c.x, r * 0.55, c.z),
      quay.setFromAxisAngle(len, ngau_nhien() * 6.3), co.set(r, r * (0.8 + ngau_nhien() * 0.55), r)));
    m.setColorAt(i, mau_cay.setHSL(0.23 + ngau_nhien() * 0.08, 0.34 + ngau_nhien() * 0.16,
      0.17 + ngau_nhien() * 0.14));
  });
  return m;
}
