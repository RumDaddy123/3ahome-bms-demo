/**
 * Bay xem dọc bản đồ, góc nhìn đi theo con trỏ chuột.
 *
 * Con trỏ lệch sang bên thì góc nhìn quay dần về phía đó, con trỏ cao hay thấp thì góc nhìn ngẩng hay
 * chúi theo; giữ nút chuột trái (hoặc W, ↑)
 * để bay tới nơi đang nhìn. S ↓ lùi, A D sang ngang, ← → quay, lăn chuột hoặc Q E đổi độ cao, Esc
 * thoát. Một tốc độ duy nhất, không có tăng tốc. Gặp nhà cao thì tự nâng lên bay qua.
 */
import * as THREE from "three";

export const TOC_DO = 14;             // m/s, một tốc độ duy nhất
const LEO = 9;                        // m/s khi bấm Q E
const XOAY = 1.0;                     // rad/s khi con trỏ sát mép khung, hoặc khi bấm ← →
const GIUA = 0.18;                    // vùng giữa khung (theo nửa cạnh ngắn) con trỏ đứng yên được
const MEM = 0.18;                     // giây: độ mượt khi bắt đầu, dừng và đổi hướng
const THAP = 6, CAO = 260;            // trần, sàn độ cao (m)
const TREN_MAI = 7;                   // khoảng hở trên mái nhà
const O = 6;                          // cạnh một ô của lưới độ cao (m)
const NHIN_XUONG = -1.1, NHIN_LEN = 0.15;
const NHIN_GIUA = -0.4, NHIN_LECH = 0.6;   // góc ngẩng khi con trỏ ở giữa khung, và độ lệch ở mép
const GOC_NHIN = 55, CAT_GAN = 1;

const PHIM = {
  KeyW: "tien", ArrowUp: "tien", KeyS: "lui", ArrowDown: "lui", KeyA: "trai", KeyD: "phai",
  ArrowLeft: "quay_trai", ArrowRight: "quay_phai", KeyE: "len", KeyQ: "xuong",
};

const khoa = (i, j) => (i + 32768) * 65536 + (j + 32768);
const kep = (x, a, b) => Math.max(a, Math.min(b, x));

/** Độ cao mái lớn nhất trong từng ô (chỉ ô có thứ cao hơn ``THAP``). */
export function luoiCao(goc, bo_qua = () => false) {
  const o = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const duyet = (vat) => {
    if (bo_qua(vat)) return;
    for (const con of vat.children) duyet(con);
    if (!vat.isMesh || vat.isInstancedMesh) return;
    const p = vat.geometry.attributes.position, chi = vat.geometry.index;
    const so = chi ? chi.count : p.count;
    for (let i = 0; i + 2 < so; i += 3) {
      [a, b, c].forEach((d, k) => d.fromBufferAttribute(p, chi ? chi.getX(i + k) : i + k)
        .applyMatrix4(vat.matrixWorld));
      const y = Math.max(a.y, b.y, c.y);
      if (y <= THAP || y > CAO) continue;
      const x0 = Math.min(a.x, b.x, c.x), x1 = Math.max(a.x, b.x, c.x);
      const z0 = Math.min(a.z, b.z, c.z), z1 = Math.max(a.z, b.z, c.z);
      if (x1 - x0 > 150 || z1 - z0 > 150) continue;          // vòm trời, nền: không phải nhà
      for (let ix = Math.floor(x0 / O); ix <= Math.floor(x1 / O); ix++)
        for (let iz = Math.floor(z0 / O); iz <= Math.floor(z1 / O); iz++)
          if (!(o.get(khoa(ix, iz)) >= y)) o.set(khoa(ix, iz), y);
    }
  };
  goc.updateMatrixWorld(true);
  duyet(goc);
  return o;
}

export class BayXem {
  /**
   * ``may_anh``, ``dk`` (OrbitControls) và ``khung`` (phần tử chứa canvas) của trình xem;
   * ``thoat`` được gọi khi người dùng bấm Esc.
   */
  constructor({ may_anh, dk, khung, thoat }) {
    Object.assign(this, { may_anh, dk, khung, thoat });
    this.dang = false;
    this.giu = new Set();
    this.chuot = null;                  // [x, y] so với giữa khung, theo nửa cạnh ngắn
    this.chuot_giu = false;
    this.x = this.z = this.yaw = this.pitch = this.pitch_muon = 0;
    this.cao = this.cao_muon = 40;
    this.v = [0, 0];
    this.w = 0;                         // tốc độ quay ngang
    this.mai = new Map();
    this._nghe = [];
  }

  /** Mái cao nhất quanh ``(x, z)``; 0 nếu chỉ có đất trống. */
  maiTai(x, z) {
    let y = 0;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        y = Math.max(y, this.mai.get(khoa(Math.floor(x / O) + i, Math.floor(z / O) + j)) || 0);
    return y;
  }

  /** Bắt đầu bay từ chỗ máy đang đứng, nhìn về điểm đang nhìn. ``mai`` là lưới của ``luoiCao``. */
  vao({ mai = new Map() } = {}) {
    const m = this.may_anh, t = this.dk.target;
    this.luu = { vi_tri: m.position.clone(), dich: t.clone(), fov: m.fov, near: m.near };
    this.mai = mai;
    this.x = m.position.x;
    this.z = m.position.z;
    this.cao = this.cao_muon = kep(m.position.y, 30, 120);
    this.cao = Math.max(this.cao, this.maiTai(this.x, this.z) + TREN_MAI);
    const ngang = Math.hypot(t.x - this.x, t.z - this.z);
    this.yaw = ngang > 0.1 ? Math.atan2(-(t.x - this.x), -(t.z - this.z)) : 0;
    this.pitch = this.pitch_muon = kep(Math.atan2(t.y - this.cao, Math.max(ngang, 1)), -0.9, 0);
    this.v = [0, 0];
    this.w = 0;
    this.chuot = null;
    this.chuot_giu = false;
    this.dk.enabled = false;
    this.dk.autoRotate = false;
    m.fov = GOC_NHIN;
    m.near = CAT_GAN;
    m.updateProjectionMatrix();
    this.dang = true;
    this._ganPhim();
    this._hienNhac();
    this._datMayAnh();
  }

  ra() {
    if (!this.dang) return;
    this.dang = false;
    this.giu.clear();
    for (const [noi, ten, ham] of this._nghe) noi.removeEventListener(ten, ham);
    this._nghe = [];
    this.nhac?.remove();
    const m = this.may_anh;
    m.position.copy(this.luu.vi_tri);
    this.dk.target.copy(this.luu.dich);
    m.fov = this.luu.fov;
    m.near = this.luu.near;
    m.updateProjectionMatrix();
    this.dk.enabled = true;
    this.dk.update();
    this.dk.dispatchEvent({ type: "change" });
  }

  _nge(noi, ten, ham, tuy) {
    noi.addEventListener(ten, ham, tuy);
    this._nghe.push([noi, ten, ham]);
  }

  /** Con trỏ đang ở ``(px, py)`` trong khung rộng ``w``, cao ``h``; ``null`` là đã ra ngoài. */
  troToi(px, py, w, h) {
    const nua = Math.min(w, h) / 2 || 1;
    this.chuot = px === null ? null : [(px - w / 2) / nua, (py - h / 2) / nua];
  }

  _ganPhim() {
    const dang_go = (e) => e.target?.isContentEditable || /^(TEXTAREA|SELECT)$/.test(e.target?.tagName)
      || (e.target?.tagName === "INPUT" && !/^(range|button|checkbox|radio)$/.test(e.target.type));
    this._nge(window, "keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || dang_go(e)) return;
      if (e.code === "Escape") { this.thoat?.(); return; }
      if (!PHIM[e.code]) return;
      e.preventDefault();                                   // mũi tên không cuộn trang, không đổi giờ
      this.giu.add(e.code);
    });
    this._nge(window, "keyup", (e) => this.giu.delete(e.code));
    this._nge(window, "blur", () => { this.giu.clear(); this.chuot = null; this.chuot_giu = false; });

    const k = this.khung;
    const tro = (e) => {
      const r = k.getBoundingClientRect();
      const ngoai = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      this.troToi(ngoai ? null : e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    };
    this._nge(k, "pointermove", tro);
    this._nge(k, "pointerleave", () => { if (!this.chuot_giu) this.chuot = null; });
    this._nge(k, "pointerdown", (e) => {
      if (e.button) return;
      tro(e);
      this.chuot_giu = true;
      k.setPointerCapture?.(e.pointerId);
    });
    for (const ten of ["pointerup", "pointercancel"]) this._nge(k, ten, () => { this.chuot_giu = false; });
    this._nge(k, "wheel", (e) => {
      e.preventDefault();
      this.cao_muon = kep(this.cao_muon + e.deltaY * 0.05, THAP, CAO);
    }, { passive: false });
  }

  _hienNhac() {
    const n = document.createElement("div");
    n.textContent = "Đưa con trỏ để hướng · Giữ chuột trái hoặc W: bay tới · S A D · Cao thấp: lăn chuột"
      + " hoặc Q E · Thoát: Esc";
    n.style.cssText = "position:absolute;left:50%;top:8px;transform:translateX(-50%);max-width:68%;"
      + "width:max-content;padding:5px 10px;border-radius:8px;background:rgba(15,18,24,.72);color:#fff;"
      + "font:12px system-ui,sans-serif;text-align:center;pointer-events:none;z-index:2";
    if (getComputedStyle(this.khung).position === "static") this.khung.style.position = "relative";
    this.khung.appendChild(n);
    this.nhac = n;
  }

  _datMayAnh() {
    const m = this.may_anh;
    m.position.set(this.x, this.cao, this.z);
    m.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    const xa = 40;
    this.dk.target.set(this.x - Math.sin(this.yaw) * Math.cos(this.pitch) * xa,
                       this.cao + Math.sin(this.pitch) * xa,
                       this.z - Math.cos(this.yaw) * Math.cos(this.pitch) * xa);
    this.dk.dispatchEvent({ type: "change" });              // la bàn và cờ vẽ lại nghe ở đây
  }

  /** Bay thêm ``dt`` giây; trả về có đổi hình không. */
  capNhat(dt) {
    if (!this.dang || !(dt > 0)) return false;
    const giu = new Set([...this.giu].map((c) => PHIM[c]));
    const mem = 1 - Math.exp(-dt / MEM);
    /* Quay: con trỏ càng xa giữa khung càng quay nhanh. Ngẩng: theo thẳng độ cao con trỏ. */
    let quay = ((giu.has("quay_trai") ? 1 : 0) - (giu.has("quay_phai") ? 1 : 0)) * XOAY;
    if (this.chuot) {
      const [cx, cy] = this.chuot;
      quay -= Math.sign(cx) * Math.pow(kep((Math.abs(cx) - GIUA) / (1 - GIUA), 0, 1), 1.5) * XOAY;
      this.pitch_muon = kep(NHIN_GIUA - kep(cy, -1, 1) * NHIN_LECH, NHIN_XUONG, NHIN_LEN);
    }
    this.w += (quay - this.w) * mem;
    if (Math.abs(this.w) < 1e-3) this.w = 0;
    /* Đi: luôn cùng một tốc độ, theo mặt bằng bản đồ. */
    let toi = (giu.has("tien") || this.chuot_giu ? 1 : 0) - (giu.has("lui") ? 1 : 0);
    let ben = (giu.has("phai") ? 1 : 0) - (giu.has("trai") ? 1 : 0);
    const dai = Math.hypot(toi, ben) || 1;
    toi *= TOC_DO / dai;
    ben *= TOC_DO / dai;
    /* Bay tới theo hướng con trỏ đang chỉ, không chỉ theo giữa khung. */
    const nua_fov = Math.tan(GOC_NHIN * Math.PI / 360);
    const lech = this.chuot && this.chuot_giu ? Math.atan(this.chuot[0] * nua_fov) : 0;
    const huong = this.yaw - lech;
    const vx = -Math.sin(huong) * toi + Math.cos(this.yaw) * ben;
    const vz = -Math.cos(huong) * toi - Math.sin(this.yaw) * ben;
    this.v[0] += (vx - this.v[0]) * mem;
    this.v[1] += (vz - this.v[1]) * mem;
    for (const i of [0, 1]) if (Math.abs(this.v[i]) < 1e-3) this.v[i] = 0;

    this.cao_muon = kep(this.cao_muon + ((giu.has("len") ? 1 : 0) - (giu.has("xuong") ? 1 : 0)) * LEO * dt,
                        THAP, CAO);
    /* Nâng lên trước khi tới nhà cao (nhìn trước 1,5 giây bay). */
    const san = Math.max(this.maiTai(this.x, this.z),
      ...[0.5, 1, 1.5].map((t) => this.maiTai(this.x + this.v[0] * t, this.z + this.v[1] * t)));
    const dich = Math.max(this.cao_muon, san ? san + TREN_MAI : THAP);
    const cao_cu = this.cao;
    this.cao += (dich - this.cao) * (1 - Math.exp(-dt / (dich > this.cao ? 0.35 : 0.8)));
    if (Math.abs(dich - this.cao) < 0.02) this.cao = dich;

    const pitch_cu = this.pitch;
    this.pitch += (this.pitch_muon - this.pitch) * (1 - Math.exp(-dt / 0.3));
    if (Math.abs(this.pitch_muon - this.pitch) < 1e-3) this.pitch = this.pitch_muon;

    if (!this.v[0] && !this.v[1] && !this.w && this.cao === cao_cu && this.pitch === pitch_cu) return false;
    this.x += this.v[0] * dt;
    this.z += this.v[1] * dt;
    this.yaw += this.w * dt;
    this._datMayAnh();
    return true;
  }
}
