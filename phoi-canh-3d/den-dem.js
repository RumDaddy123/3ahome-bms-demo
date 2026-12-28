/**
 * Ánh đèn ban đêm trên đường: vệt đèn pha, đèn hậu của xe và cột đèn hai bên mặt cầu.
 *
 * Ánh sáng là những mảng cộng màu nằm sát mặt đường, không phải nguồn sáng thật: hàng
 * trăm xe và cột đèn mà dùng đèn thật thì máy không kham nổi. Ban ngày ẩn hết.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/* Ảnh trắng ``rong × cao`` điểm, độ trong lấy theo ``doc(u, v)`` trong khoảng 0..1. */
function anhSang(rong, cao, doc) {
  const c = document.createElement("canvas");
  c.width = rong; c.height = cao;
  const g = c.getContext("2d"), anh = g.createImageData(rong, cao);
  for (let j = 0; j < cao; j++)
    for (let i = 0; i < rong; i++) {
      const k = (j * rong + i) * 4;
      anh.data[k] = anh.data[k + 1] = anh.data[k + 2] = 255;
      anh.data[k + 3] = Math.round(255 * Math.min(1, Math.max(0, doc(i / (rong - 1), j / (cao - 1)))));
    }
  g.putImageData(anh, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Vầng tròn mềm, sáng nhất ở giữa. */
export const anhTron = () => anhSang(64, 64, (u, v) => Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.5) * 2) ** 1.6);

/* Chùm pha: hẹp và gắt sát đầu xe, xoè rộng rồi tắt dần. */
const anhPha = () => anhSang(128, 64, (u, v) => {
  const nua = 0.14 + 0.3 * u, ngang = (v - 0.5) / nua;
  return Math.exp(-ngang * ngang * 1.8) * Math.min(1, u / 0.08) * (1 - u) ** 1.25;
});

const vatSang = (map, mau) => new THREE.MeshBasicMaterial({
  map, color: mau, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
  polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
});

/**
 * Bóng đèn nhìn được từ xa: chấm phát sáng cỡ ``co`` mét, nhưng không nhỏ hơn 2 điểm ảnh.
 * ``vi_tri`` là mảng phẳng ``[x, y, z, …]``.
 */
export function bongDen(vi_tri, mau, co) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(vi_tri, 3));
  const vat = new THREE.ShaderMaterial({
    uniforms: {
      uMau: { value: new THREE.Color().setStyle(mau, THREE.LinearSRGBColorSpace) },
      uCo: { value: co }, uCao: { value: 800 }, uToi: { value: 0 },
    },
    vertexShader: `uniform float uCo, uCao;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(2.0, uCo * projectionMatrix[1][1] * uCao * 0.5 / -mv.z);
      }`,
    fragmentShader: `uniform vec3 uMau; uniform float uToi;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(uMau, clamp((exp(-d * d * 3.0) - 0.05) * 1.25, 0.0, 1.0) * uToi);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const diem = new THREE.Points(geo, vat), kich = new THREE.Vector2();
  diem.visible = false;
  diem.onBeforeRender = (may) => { vat.uniforms.uCao.value = may.getDrawingBufferSize(kich).y; };
  return {
    nhom: diem,
    datToi(t) { diem.visible = t > 0.02; vat.uniforms.uToi.value = t; },
    dispose() { geo.dispose(); vat.dispose(); },
  };
}

/* Gộp vài bộ đèn thành một: cùng ẩn hiện, cùng huỷ. */
function gop(ten, cac_bo) {
  const nhom = new THREE.Group();
  nhom.name = ten;
  for (const b of cac_bo) nhom.add(b.nhom);
  return {
    nhom,
    datToi(t) { for (const b of cac_bo) b.datToi(t); },
    dispose() { for (const b of cac_bo) b.dispose(); },
  };
}

/**
 * Đèn trang trí của cầu dây (``cau[i].den``): chuỗi bóng dọc cáp và dây treo, dải đèn hai
 * thành cầu.
 */
export function denTrangTri(cau) {
  const rai = (duong, buoc, ra) => {
    for (let i = 0; i + 1 < duong.length; i++) {
      const [a, b] = [duong[i], duong[i + 1]];
      const so = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / buoc));
      for (let k = i ? 1 : 0; k <= so; k++)
        ra.push(a[0] + (b[0] - a[0]) * k / so, a[1] + (b[1] - a[1]) * k / so, a[2] + (b[2] - a[2]) * k / so);
    }
  };
  const cap = [], treo = [], thanh = [];
  for (const c of cau || []) {
    if (!c.den) continue;
    for (const d of c.den.cap) rai(d, 3.5, cap);
    for (const d of c.den.treo) rai(d, 3.2, treo);
    for (const d of c.den.thanh) rai(d, 4, thanh);
  }
  const bo = [[cap, "#ffd36b", 3.2], [treo, "#ffbe52", 1.7], [thanh, "#5fd6ff", 2.2]]
    .filter(([v]) => v.length).map(([v, mau, co]) => bongDen(v, mau, co));
  return gop("den_trang_tri", bo);
}

/**
 * Đèn đường phía xa, ngoài vùng có xe chạy (``diem``: ``[[x, z]]``): vầng sáng trên đường và
 * bóng đèn trên cao, không dựng cột.
 */
export function denXa(diem) {
  if (!diem?.length) return gop("den_xa", []);
  const tron = anhTron(), geo = new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2);
  const vat = vatSang(tron, "#ffcf8c");
  const quang = nhieuBan(geo, vat, diem.length), M = new THREE.Matrix4();
  diem.forEach(([x, z], i) => quang.setMatrixAt(i, M.makeTranslation(x, 0.15, z)));
  quang.visible = false;
  const vung = {
    nhom: quang,
    datToi(t) { quang.visible = t > 0.02; vat.opacity = 0.62 * t; },
    dispose() { for (const x of [tron, geo, vat, quang]) x.dispose(); },
  };
  return gop("den_xa", [vung, bongDen(diem.flatMap(([x, z]) => [x, 7.7, z]), "#ffe0a4", 1.7)]);
}

/**
 * Đèn khuôn viên văn phòng, cùng ánh trắng: cột đèn sân vườn dọc đường nội bộ (``cot``), đèn
 * trụ thấp quanh chân nhà (``tru``), đèn hắt gốc cây (``cay``). Mỗi danh sách là ``[[x, z]]``.
 */
export function denKhuonVien(d) {
  const tron = anhTron();
  const vat_than = new THREE.MeshStandardMaterial({ color: "#3d444b", roughness: 0.45, metalness: 0.7 });
  const vat_dau = new THREE.MeshStandardMaterial({
    color: "#eef4ff", roughness: 0.3, emissive: "#e8f1ff", emissiveIntensity: 0.15,
  });
  const loai = [                        // chỗ đặt, cao thân, bán kính, cao đầu đèn, vầng sáng, độ đậm
    [d?.cot, 4.2, 0.07, 0.34, 15, 0.62, 1.3],
    [d?.tru, 0.72, 0.09, 0.18, 5, 0.55, 0.45],
    [d?.cay, 0, 0, 0, 4.5, 0.6, 0.35],
  ];
  const M = new THREE.Matrix4(), cac_bo = [];
  for (const [diem, cao, ban_kinh, cao_dau, rong, dam, co] of loai) {
    if (!diem?.length) continue;
    const nhom = new THREE.Group(), giu = [];
    const dat = (geo, vat) => {
      const ban = nhieuBan(geo, vat, diem.length);
      diem.forEach(([x, z], i) => ban.setMatrixAt(i, M.makeTranslation(x, 0, z)));
      giu.push(geo, ban);
      nhom.add(ban);
      return ban;
    };
    if (cao) {
      dat(new THREE.CylinderGeometry(ban_kinh, ban_kinh * 1.3, cao, 7).translate(0, cao / 2, 0), vat_than);
      dat(new THREE.CylinderGeometry(ban_kinh * 2.4, ban_kinh * 1.9, cao_dau, 10)
        .translate(0, cao + cao_dau / 2, 0), vat_dau);
    }
    const vat_quang = vatSang(tron, "#dfeaff");
    const quang = dat(new THREE.PlaneGeometry(rong, rong).rotateX(-Math.PI / 2).translate(0, 0.17, 0), vat_quang);
    quang.visible = false;
    const chop = bongDen(diem.flatMap(([x, z]) => [x, cao + cao_dau / 2 + 0.15, z]), "#eaf2ff", co);
    nhom.add(chop.nhom);
    cac_bo.push({
      nhom,
      datToi(t) { quang.visible = t > 0.02; vat_quang.opacity = dam * t; chop.datToi(t); },
      dispose() { for (const x of [...giu, vat_quang, chop]) x.dispose(); },
    });
  }
  const tat_ca = gop("den_khuon_vien", cac_bo);
  return {
    nhom: tat_ca.nhom,
    datToi(t) { vat_dau.emissiveIntensity = 0.15 + 2.5 * t; tat_ca.datToi(t); },
    dispose() {
      tat_ca.dispose();
      for (const x of [tron, vat_than, vat_dau]) x.dispose();
    },
  };
}

function nhieuBan(geo, vat, so) {
  const m = new THREE.InstancedMesh(geo, vat, Math.max(1, so));
  m.count = so;
  m.frustumCulled = false;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return m;
}

/**
 * Vệt đèn pha rọi trước đầu xe và quầng đèn hậu đỏ sau đuôi, cho ``so`` xe.
 *
 * ``dat(i, x, y, z, yaw, doc, dai_xe, xe_may, ti)`` đặt đèn của xe thứ ``i``: tâm xe, hướng
 * (``yaw`` quanh trục đứng, ``doc`` là độ ngóc của mặt đường), chiều dài xe và độ hiện 0..1.
 */
export function vetDen(so) {
  const tron = anhTron(), pha = anhPha();
  const geo_pha = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
  const geo_hau = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(-0.5, 0, 0);
  const vat_pha = vatSang(pha, "#ffe6b4"), vat_hau = vatSang(tron, "#ff2a1c");
  const truoc = nhieuBan(geo_pha, vat_pha, so), sau = nhieuBan(geo_hau, vat_hau, so);
  const nhom = new THREE.Group();
  nhom.name = "den_xe";
  nhom.visible = false;
  nhom.add(truoc, sau);

  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, "YZX");
  const vt = new THREE.Vector3(), co = new THREE.Vector3(), tien = new THREE.Vector3();
  return {
    nhom,
    dat(i, x, y, z, yaw, doc, dai_xe, xe_may, ti = 1) {
      q.setFromEuler(e.set(0, yaw, doc));
      tien.set(1, 0, 0).applyQuaternion(q).multiplyScalar(dai_xe / 2 * ti);
      vt.set(x, y + 0.05, z).add(tien);
      co.set((xe_may ? 9 : 15) * ti, 1, (xe_may ? 3.4 : 6) * ti);
      truoc.setMatrixAt(i, M.compose(vt, q, co));
      vt.set(x, y + 0.05, z).sub(tien);
      co.set((xe_may ? 1.8 : 3) * ti, 1, (xe_may ? 1.3 : 2.6) * ti);
      sau.setMatrixAt(i, M.compose(vt, q, co));
    },
    xong() { truoc.instanceMatrix.needsUpdate = sau.instanceMatrix.needsUpdate = true; },
    /** ``t`` từ 0 (ngày) tới 1 (đêm). */
    datToi(t) {
      nhom.visible = t > 0.02;
      vat_pha.opacity = 0.75 * t;
      vat_hau.opacity = 0.8 * t;
    },
    dispose() {
      for (const x of [tron, pha, geo_pha, geo_hau, vat_pha, vat_hau, truoc, sau]) x.dispose();
    },
  };
}

/**
 * Cột đèn hai bên mọi mặt cầu (``cau``: ``[{diem: [[x, y, z]], rong}]``), cách nhau chừng 30 m.
 */
export function denCau(cau) {
  const cho = [];                                  // [chân cột, hướng ra mép cầu, hướng cầu, bề rộng]
  const a = new THREE.Vector3(), b = new THREE.Vector3(), u = new THREE.Vector3();
  for (const c of cau || []) {
    let con = 12;                                  // quãng còn lại tới cột kế tiếp
    for (let i = 0; i + 1 < c.diem.length; i++) {
      a.set(...c.diem[i]); b.set(...c.diem[i + 1]);
      const dai = a.distanceTo(b);
      u.subVectors(b, a).normalize();
      for (; con <= dai; con += 30) {
        const p = a.clone().addScaledVector(u, con);
        for (const ben of [1, -1]) {
          const ra = new THREE.Vector3(-u.z, 0, u.x).normalize().multiplyScalar(ben);
          cho.push([p.clone().addScaledVector(ra, c.rong / 2 - 0.3), ra, u.clone(), c.rong]);
        }
      }
      con -= dai;
    }
  }

  const nhom = new THREE.Group();
  nhom.name = "den_cau";
  // Một cột mẫu: thân đứng ở gốc, cần vươn về phía -x (vào lòng cầu).
  const than = new THREE.CylinderGeometry(0.07, 0.11, 6.4, 7).translate(0, 3.2, 0);
  const can = new THREE.BoxGeometry(1.3, 0.09, 0.09).translate(-0.6, 6.4, 0);
  const geo_cot = mergeGeometries([than, can]);
  than.dispose(); can.dispose();
  const geo_bong = new THREE.BoxGeometry(0.5, 0.12, 0.26).translate(-1.3, 6.32, 0);
  const vat_cot = new THREE.MeshStandardMaterial({ color: "#a4abb2", roughness: 0.4, metalness: 0.75 });
  const vat_bong = new THREE.MeshStandardMaterial({
    color: "#fff1cf", roughness: 0.2, emissive: "#ffdfa6", emissiveIntensity: 0.3,
  });
  const tron = anhTron();
  const geo_quang = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const vat_quang = vatSang(tron, "#ffcf8c");
  const cot = nhieuBan(geo_cot, vat_cot, cho.length), bong = nhieuBan(geo_bong, vat_bong, cho.length);
  const quang = nhieuBan(geo_quang, vat_quang, cho.length);
  quang.visible = false;

  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, "YZX");
  const mot = new THREE.Vector3(1, 1, 1), co = new THREE.Vector3(), vt = new THREE.Vector3();
  const dau_den = [];
  cho.forEach(([p, ra, huong, rong], i) => {
    M.compose(p, q.setFromEuler(e.set(0, Math.atan2(-ra.z, ra.x), 0)), mot);
    cot.setMatrixAt(i, M);
    bong.setMatrixAt(i, M);
    dau_den.push(...vt.set(-1.3, 6.22, 0).applyMatrix4(M).toArray());
    q.setFromEuler(e.set(0, Math.atan2(-huong.z, huong.x), Math.asin(huong.y)));
    vt.copy(p).addScaledVector(ra, -Math.min(2, rong / 3));
    vt.y += 0.06;
    quang.setMatrixAt(i, M.compose(vt, q, co.set(25, 1, Math.min(19, rong + 6))));
  });
  const chop = bongDen(dau_den, "#ffe0a4", 1.7);
  nhom.add(cot, bong, quang, chop.nhom);

  return {
    nhom,
    so_cot: cho.length,
    datToi(t) {
      vat_bong.emissiveIntensity = 0.3 + 3 * t;
      quang.visible = t > 0.02;
      vat_quang.opacity = 0.75 * t;
      chop.datToi(t);
    },
    dispose() {
      for (const x of [geo_cot, geo_bong, geo_quang, vat_cot, vat_bong, vat_quang, tron, cot, bong, quang, chop])
        x.dispose();
    },
  };
}
