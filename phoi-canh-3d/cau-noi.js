/**
 * Cầu nối giữa trang web chủ (ví dụ phần mềm quản lý toà nhà) và cảnh 3D nhúng trong iframe.
 *
 * Trang chủ gửi lệnh   { fp3d: 1, lenh: "bay-toi", toa: "VIFC", tang: 12 }
 * Cảnh gửi lại sự kiện { fp3d: 1, su_kien: "bam", toa: "VIFC", tang: 12 }
 *
 * Lệnh: hoi · bay-toi {toa, tang?} · toan-canh · to-mau {toa, tang?, mau, do_dam?, nhap_nhay?} ·
 * xoa-mau {toa?} · canh-bao {ma, toa, tang?, chu, mau?} · xoa-canh-bao {ma?} ·
 * den {toa?, tang?, bat: true | false | null} · gio {gio: "HH:MM" | null} ·
 * ten-tang {toa, ten: {số tầng: "tên hiện ra"}}.
 * Sự kiện: san-sang {toa: [{ten, so_tang}]} · bam {toa, tang} · bam-canh-bao {ma} ·
 * ngam {toa, tang} khi rê chuột lên một tầng, {toa: null} khi rời ra · loi {lenh, ly_do}.
 *
 * Chỉ nghe trang đang nhúng mình, cùng gốc hoặc gốc ghi trong <meta name="fp3d-nguon">.
 */
import * as THREE from "three";

const MAU_CHON = "#3b82f6";
const MAU_BAO = "#e5484d";
const NOI = 0.6;                      // lớp màu to hơn mặt nhà ngần này (m)
const BAY = 1.3;                      // giây cho một chuyến bay tới

/* Mặt bằng bo góc của khối, hệ tệp khai (x, y = -z). */
function matBang(k, no) {
  const a = k.rong / 2 + no, b = k.sau / 2 + no, r = Math.max(0, Math.min((k.bo_goc || 0) + no, a, b));
  const g = THREE.MathUtils.degToRad(k.xoay), c = Math.cos(g), s = Math.sin(g);
  const diem = [];
  for (const [cx, cy, dau] of [[a - r, r - b, -90], [a - r, b - r, 0], [r - a, b - r, 90], [r - a, r - b, 180]])
    for (let i = 0; i <= (r ? 6 : 0); i++) {
      const t = THREE.MathUtils.degToRad(dau + i * 15);
      const x = cx + r * Math.cos(t), y = cy + r * Math.sin(t);
      diem.push(new THREE.Vector2(k.x + x * c - y * s, -k.z + x * s + y * c));
    }
  return diem;
}

/** Điểm ``(x, z)`` có nằm trong mặt bằng khối (nới ``no`` mét) không. */
export function trongKhoi(k, x, z, no = 0) {
  const g = THREE.MathUtils.degToRad(k.xoay), dx = x - k.x, dy = k.z - z;
  return Math.abs(dx * Math.cos(g) + dy * Math.sin(g)) <= k.rong / 2 + no
    && Math.abs(dy * Math.cos(g) - dx * Math.sin(g)) <= k.sau / 2 + no;
}

function lopMau(k, y0, y1, vat) {
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(matBang(k, NOI)), { depth: y1 - y0, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  const m = new THREE.Mesh(geo, vat);
  m.renderOrder = 5;
  return m;
}

/* Nhãn chữ luôn quay về máy ảnh, cỡ không đổi theo khoảng cách. */
function nhan(chu, mau) {
  const c = document.createElement("canvas"), g = c.getContext("2d");
  const phong = "600 34px system-ui, sans-serif";
  g.font = phong;
  c.width = Math.ceil(g.measureText(chu).width) + 44;
  c.height = 60;
  g.fillStyle = mau;
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, 14);
  g.fill();
  g.font = phong;
  g.fillStyle = "#fff";
  g.textBaseline = "middle";
  g.fillText(chu, 22, 31);
  const anh = new THREE.CanvasTexture(c);
  anh.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: anh, depthTest: false, depthWrite: false, sizeAttenuation: false, toneMapped: false, transparent: true,
  }));
  const cao = 0.028;
  sp.scale.set(cao * c.width / c.height, cao, 1);
  sp.center.set(0.5, 0);
  sp.renderOrder = 6;
  return sp;
}

export class CauNoi {
  /**
   * ``canh`` là ``CanhThuc`` đã nạp cảnh; ``toa`` là danh sách toà trong ``canh.json``;
   * ``nguon`` là các gốc được phép ngoài gốc của chính trang; ``gio_nang`` để đổi giờ.
   */
  constructor(canh, toa, { nguon = [], cua = window.parent, gio_nang = null } = {}) {
    Object.assign(this, { canh, toa, cua, gio_nang });
    this.nguon = new Set([location.origin, ...nguon].filter((g) => g && g !== "null"));
    this.nhom = new THREE.Group();
    this.nhom.name = "cau_noi";
    canh.canh.add(this.nhom);
    this.mau = new Map();               // khoá "toà|tầng" → {nhom, vat, do_dam, nhay, toa, tang}
    this.bao = new Map();               // mã cảnh báo → {nhom, sp, vat}
    this.chuyen = null;                 // đang bay tới đâu
    this.chop = null;                   // lớp màu chớp khi vừa bấm
    canh.viec_khung.add((dt) => this._khung(dt));
    this._nghe();
    this.gui({ su_kien: "san-sang", toa: toa.map((t) => ({ ten: t.ten, so_tang: t.tang.length })) });
  }

  gui(tin) {
    if (!this.cua || this.cua === window) return;
    // Đã biết trang chủ ở gốc nào thì chỉ gửi tới đó.
    for (const g of this.goc_cha ? [this.goc_cha] : this.nguon) this.cua.postMessage({ fp3d: 1, ...tin }, g);
  }

  _nghe() {
    window.addEventListener("message", (e) => {
      const d = e.data;
      if (e.source !== this.cua || !this.nguon.has(e.origin)) return;
      if (!d || d.fp3d !== 1 || typeof d.lenh !== "string") return;
      this.goc_cha = e.origin;
      try { this.lam(d); }
      catch (loi) { this.gui({ su_kien: "loi", lenh: d.lenh, ly_do: loi.message }); }
    });
    const el = this.canh.may.domElement;
    el.addEventListener("pointerdown", (e) => { this.xuong = [e.clientX, e.clientY, e.timeStamp]; });
    // Rê chuột lên một tầng thì hiện tên tầng ngay tại con trỏ và báo cho trang chủ,
    // để thanh chọn tầng bên đó sáng theo. Chuột cảm ứng không có trạng thái rê nên bỏ qua.
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || this.xuong || this.canh.bay?.dang) return;
      if (e.timeStamp - (this.ngam_luc || 0) < 60) return;          // tia quét tốn, đừng quét mỗi pixel
      this.ngam_luc = e.timeStamp;
      this.ngam(e.clientX, e.clientY);
    });
    el.addEventListener("pointerleave", () => this.boNgam());
    el.addEventListener("pointerup", (e) => {
      if (!this.xuong || e.button || this.canh.bay?.dang) return;
      const [x, y, t] = this.xuong;
      this.xuong = null;
      // Kéo để xoay cảnh thì không tính là bấm.
      if (Math.hypot(e.clientX - x, e.clientY - y) < 6 && e.timeStamp - t < 700) this.bam(e.clientX, e.clientY);
    });
    this.canh.dk.addEventListener("start", () => { this.chuyen = null; });
  }

  /* ── Lệnh ───────────────────────────────────────────────── */

  _toa(ten) {
    const t = this.toa.find((x) => x.ten === ten);
    if (!t) throw new Error(`không có toà "${String(ten).slice(0, 60)}"`);
    return t;
  }

  _tang(t, tang) {
    if (tang === undefined || tang === null) return null;
    if (!Number.isInteger(tang) || tang < 1 || tang > t.tang.length)
      throw new Error(`toà "${t.ten}" chỉ có tầng 1 đến ${t.tang.length}`);
    return tang;
  }

  _mauChu(mau) {
    if (typeof mau !== "string" || !/^#[0-9a-f]{6}$/i.test(mau)) throw new Error("mau phải dạng #rrggbb");
    return mau;
  }

  lam(d) {
    switch (d.lenh) {
      case "hoi":
        this.gui({ su_kien: "san-sang", toa: this.toa.map((t) => ({ ten: t.ten, so_tang: t.tang.length })) });
        break;
      case "bay-toi": {
        const t = this._toa(d.toa);
        this.bayToi(t, this._tang(t, d.tang));
        break;
      }
      case "toan-canh":
        this.chuyen = null;
        this.canh.toanCanh();
        break;
      case "to-mau": {
        const t = this._toa(d.toa), mau = this._mauChu(d.mau);
        const do_dam = d.do_dam === undefined ? 0.42 : d.do_dam;
        if (!(do_dam > 0 && do_dam <= 1)) throw new Error("do_dam phải trong khoảng 0 đến 1");
        for (const tang of Array.isArray(d.tang) ? d.tang : [d.tang])
          this.toMau(t, this._tang(t, tang), mau, do_dam, !!d.nhap_nhay);
        break;
      }
      case "xoa-mau":
        if (d.toa !== undefined) this._toa(d.toa);
        for (const [khoa, m] of this.mau) if (d.toa === undefined || m.toa === d.toa) this._bo(this.mau, khoa);
        break;
      case "canh-bao": {
        const t = this._toa(d.toa);
        if (typeof d.ma !== "string" || !d.ma) throw new Error("canh-bao cần ma");
        this.canhBao(d.ma, t, this._tang(t, d.tang), String(d.chu || d.ma).slice(0, 60),
                     d.mau === undefined ? MAU_BAO : this._mauChu(d.mau));
        break;
      }
      case "xoa-canh-bao":
        for (const ma of d.ma === undefined ? [...this.bao.keys()] : [d.ma]) this._bo(this.bao, ma);
        break;
      case "den": {
        if (![true, false, null].includes(d.bat)) throw new Error("bat phải là true, false hoặc null");
        const t = d.toa === undefined ? null : this._toa(d.toa);
        const tang = t ? this._tang(t, d.tang) : null;
        this.den(t ? [t] : this.toa, tang, d.bat);
        break;
      }
      case "ten-tang": {
        const t = this._toa(d.toa);
        if (!d.ten || typeof d.ten !== "object") throw new Error("ten-tang cần ten");
        (this.ten_tang ||= {})[t.ten] = d.ten;
        break;
      }
      case "gio": {
        if (!this.gio_nang) throw new Error("cảnh này chưa đặt toạ độ nên không đổi giờ được");
        let phut = null;
        if (d.gio !== null) {
          const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(d.gio));
          if (!m) throw new Error('gio phải dạng "HH:MM" hoặc null');
          phut = +m[1] * 60 + +m[2];
        }
        this.gio_nang.datGio(phut);
        break;
      }
      default:
        throw new Error(`không có lệnh "${d.lenh.slice(0, 40)}"`);
    }
    this.canh.ban = true;
  }

  /* Lớp màu phủ một tầng (hoặc cả toà). */
  _lop(t, tang, vat) {
    const nhom = new THREE.Group();
    for (const k of t.khoi) {
      const [lo, hi] = tang ? t.tang[tang - 1] : [k.day, k.dinh];
      const y0 = Math.max(lo, k.day), y1 = Math.min(hi, k.dinh);
      if (y1 - y0 > 0.5) nhom.add(lopMau(k, y0 + (tang ? 0.22 : 0), y1 - (tang ? 0.22 : -NOI), vat));
    }
    this.nhom.add(nhom);
    return nhom;
  }

  _vat(mau, do_dam) {
    return new THREE.MeshBasicMaterial({
      color: mau, transparent: true, opacity: do_dam, depthWrite: false, toneMapped: false,
    });
  }

  toMau(t, tang, mau, do_dam, nhay) {
    const khoa = `${t.ten}|${tang || "*"}`;
    this._bo(this.mau, khoa);
    const vat = this._vat(mau, do_dam);
    this.mau.set(khoa, { nhom: this._lop(t, tang, vat), vat, do_dam, nhay, toa: t.ten, tang });
  }

  canhBao(ma, t, tang, chu, mau) {
    this._bo(this.bao, ma);
    const vat = this._vat(mau, 0.55), nhom = this._lop(t, tang, vat), sp = nhan(chu, mau);
    nhom.add(sp);
    this.bao.set(ma, { nhom, sp, vat, do_dam: 0.55, nhay: true, toa: t.ten, tang });
    this._datNhan(this.bao.get(ma), t);
  }

  /* Nhãn đặt ngay trên mặt nhà đang quay về máy ảnh, để khỏi trông lệch sang tầng khác. */
  _datNhan(b, t) {
    const may = this.canh.may_anh.position;
    if (!b.tang) {
      const h = this._hinhDang(t, null);
      b.sp.position.set(h.tam.x, h.dinh + 3, h.tam.z);
      return;
    }
    const y = t.tang[b.tang - 1][1];
    let gan = Infinity;
    for (const k of t.khoi) {
      const g = THREE.MathUtils.degToRad(k.xoay), c = Math.cos(g), s = Math.sin(g);
      const dx = may.x - k.x, dy = k.z - may.z;                       // hệ tệp khai: y = -z
      const u = dx * c + dy * s, v = dy * c - dx * s;                 // hệ của khối
      const l = Math.min((k.rong / 2 + 1) / (Math.abs(u) || 1e-6), (k.sau / 2 + 1) / (Math.abs(v) || 1e-6), 1);
      const x = k.x + (u * c - v * s) * l, z = k.z - (u * s + v * c) * l;
      const cach = Math.hypot(may.x - x, may.z - z);
      if (cach < gan) { gan = cach; b.sp.position.set(x, y, z); }
    }
  }

  _bo(kho, khoa) {
    const m = kho.get(khoa);
    if (!m) return;
    this.nhom.remove(m.nhom);
    m.nhom.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    kho.delete(khoa);
    this.canh.ban = true;
  }

  den(ds, tang, bat) {
    this.canh.datDen((x, y, z) => ds.some((t) => {
      const [lo, hi] = tang ? t.tang[tang - 1] : [-1, Infinity];
      return y > lo && y < hi && t.khoi.some((k) => y < k.dinh + 1 && trongKhoi(k, x, z, 2.5));
    }), bat);
  }

  /* ── Bay tới ────────────────────────────────────────────── */

  _hinhDang(t, tang) {
    const x0 = Math.min(...t.khoi.map((k) => k.x)), x1 = Math.max(...t.khoi.map((k) => k.x));
    const z0 = Math.min(...t.khoi.map((k) => k.z)), z1 = Math.max(...t.khoi.map((k) => k.z));
    const rong = Math.max(x1 - x0, z1 - z0) + Math.max(...t.khoi.map((k) => Math.max(k.rong, k.sau)));
    const dinh = Math.max(...t.khoi.map((k) => k.dinh));
    const y = tang ? (t.tang[tang - 1][0] + t.tang[tang - 1][1]) / 2 : dinh * 0.5;
    return { tam: new THREE.Vector3((x0 + x1) / 2, y, (z0 + z1) / 2), rong, dinh };
  }

  bayToi(t, tang) {
    const { canh } = this, { tam, rong, dinh } = this._hinhDang(t, tang);
    canh.bayXem?.(false);
    canh.dk.autoRotate = false;
    const xa = tang ? Math.max(rong * 2.6, 115) : Math.max(rong * 2, dinh * 2.2, 95);
    const ngang = canh.may_anh.position.clone().sub(tam);
    const a = Math.atan2(ngang.x, ngang.z), e = tang ? 0.42 : 0.36;
    const den = tam.clone().add(new THREE.Vector3(Math.cos(e) * Math.sin(a), Math.sin(e),
                                                  Math.cos(e) * Math.cos(a)).multiplyScalar(xa));
    const tu = canh.may_anh.position.clone();
    this.chuyen = { t: 0, tu, den, tu_nhin: canh.dk.target.clone(), den_nhin: tam,
                    vong: Math.min(60, tu.distanceTo(den) * 0.12) };
  }

  _khung(dt) {
    let doi = false;
    const c = this.chuyen, { may_anh, dk } = this.canh;
    if (c && !this.canh.bay?.dang) {
      c.t = Math.min(1, c.t + dt / BAY);
      const s = c.t < 0.5 ? 4 * c.t ** 3 : 1 - (-2 * c.t + 2) ** 3 / 2;
      may_anh.position.lerpVectors(c.tu, c.den, s);
      may_anh.position.y += Math.sin(Math.PI * s) * c.vong;          // vồng lên để khỏi xuyên nhà
      dk.target.lerpVectors(c.tu_nhin, c.den_nhin, s);
      may_anh.lookAt(dk.target);
      dk.dispatchEvent({ type: "change" });
      if (c.t === 1) this.chuyen = null;
      doi = true;
    }
    for (const b of this.bao.values()) this._datNhan(b, this.toa.find((t) => t.ten === b.toa));
    const nhip = 0.35 + 0.65 * Math.abs(Math.sin(performance.now() / 350));
    for (const m of [...this.mau.values(), ...this.bao.values()])
      if (m.nhay) { m.vat.opacity = m.do_dam * nhip; doi = true; }
    if (this.chop) {
      this.chop.con -= dt;
      this.chop.vat.opacity = Math.max(0, this.chop.con);
      if (this.chop.con <= 0) { this._bo(this.chop.kho, "chop"); this.chop = null; }
      doi = true;
    }
    return doi;
  }

  /* ── Bấm vào cảnh ───────────────────────────────────────── */

  /** Toà và tầng chứa điểm ``p``; ``null`` nếu điểm không thuộc toà nào. */
  taiDiem(p) {
    for (const t of this.toa)
      if (t.khoi.some((k) => p.y > k.day - 0.5 && p.y < k.dinh + 2 && trongKhoi(k, p.x, p.z, 2))) {
        const i = t.tang.findIndex(([, hi]) => p.y < hi);
        return { toa: t, tang: (i < 0 ? t.tang.length : i + 1) };
      }
    return null;
  }

  _tia(cx, cy) {
    const r = this.canh.may.domElement.getBoundingClientRect();
    const tia = new THREE.Raycaster();
    tia.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, 1 - (cy - r.top) / r.height * 2),
                      this.canh.may_anh);
    return tia;
  }

  /** Toà và tầng dưới con trỏ, hoặc ``null``. */
  _duoiTro(tia) {
    // Vật đầu tiên tia chạm phải; xe và cây (vẽ hàng loạt), nhãn thì bỏ qua.
    const hien = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const trung = tia.intersectObjects(this.canh.canh.children, true)
      .find((h) => h.object.isMesh && !h.object.isInstancedMesh && hien(h.object));
    return (trung && this.taiDiem(trung.point)) || null;
  }

  /* ── Rê chuột lên tầng ──────────────────────────────────── */

  // Khối nhà trong cảnh có thể cao hơn số tầng hệ BMS quản lý; nói thẳng ra
  // thay vì hiện một tên tầng không có thật.
  _tenTang(toa, tang) {
    const m = this.ten_tang && this.ten_tang[toa];
    if (!m) return `${toa} · Tầng ${tang}`;      // toà khác trong khu, không thuộc hệ BMS này
    return m[tang] || `Tầng ${tang} · ngoài phạm vi quản lý`;
  }

  _hop(chu) {
    if (!this.o_chu) {
      this.o_chu = document.createElement("div");
      Object.assign(this.o_chu.style, {
        position: "fixed", zIndex: "30", pointerEvents: "none", padding: "5px 10px",
        borderRadius: "8px", font: "600 12.5px/1.3 system-ui, sans-serif", whiteSpace: "nowrap",
        background: "rgba(15,18,24,.93)", color: "#fff", border: "1px solid rgba(255,255,255,.2)",
        transform: "translate(-50%, -150%)", boxShadow: "0 4px 14px rgba(0,0,0,.4)",
      });
      document.body.appendChild(this.o_chu);
    }
    this.o_chu.textContent = chu;
    this.o_chu.hidden = false;
  }

  ngam(cx, cy) {
    const o = this._duoiTro(this._tia(cx, cy));
    this.canh.may.domElement.style.cursor = o ? "pointer" : "grab";
    if (!o) return this.boNgam();
    if (this.o_chu) { this.o_chu.style.left = `${cx}px`; this.o_chu.style.top = `${cy}px`; }
    if (this.dang_ngam && this.dang_ngam.toa === o.toa.ten && this.dang_ngam.tang === o.tang) return;
    this.dang_ngam = { toa: o.toa.ten, tang: o.tang };
    this._hop(this._tenTang(o.toa.ten, o.tang));
    this.o_chu.style.left = `${cx}px`;
    this.o_chu.style.top = `${cy}px`;
    this.gui({ su_kien: "ngam", toa: o.toa.ten, tang: o.tang });
  }

  boNgam() {
    if (!this.dang_ngam) return;
    this.dang_ngam = null;
    if (this.o_chu) this.o_chu.hidden = true;
    this.gui({ su_kien: "ngam", toa: null, tang: null });
  }

  bam(cx, cy) {
    const { canh } = this, tia = this._tia(cx, cy);
    for (const [ma, b] of this.bao)
      if (tia.intersectObject(b.sp).length) return this.gui({ su_kien: "bam-canh-bao", ma });
    const o = this._duoiTro(tia);
    if (!o) return;
    const kho = new Map(), vat = this._vat(MAU_CHON, 0.8);
    if (this.chop) this._bo(this.chop.kho, "chop");
    kho.set("chop", { nhom: this._lop(o.toa, o.tang, vat), vat });
    this.chop = { kho, vat, con: 0.8 };
    canh.ban = true;
    this.gui({ su_kien: "bam", toa: o.toa.ten, tang: o.tang });
  }
}
