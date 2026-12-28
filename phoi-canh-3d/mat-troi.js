/**
 * Nắng theo giờ thật: vị trí mặt trời tính ngay trong trình duyệt, và thanh chọn giờ.
 *
 * ``viTriMatTroi`` là bản chép của ``render/mat_troi.py`` (NOAA Solar Calculator) để gói
 * nhúng chạy được mà không cần máy chủ; kiểm thử đối chiếu hai bản với nhau.
 */

const rad = (d) => d * Math.PI / 180;
const doi_do = (r) => r * 180 / Math.PI;
const du = (a, n) => ((a % n) + n) % n;

/** ``[phương vị, cao độ]`` tính bằng độ; phương vị 0 là Bắc, 90 là Đông; cao độ âm là đêm. */
export function viTriMatTroi(vi_do, kinh_do, luc) {
  const t = (2440587.5 + luc.getTime() / 86400000 - 2451545.0) / 36525;
  const kinh_tb = rad(du(280.46646 + t * (36000.76983 + t * 0.0003032), 360));
  const di_thuong = rad(357.52911 + t * (35999.05029 - 0.0001537 * t));
  const tam_sai = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const hieu_tam = Math.sin(di_thuong) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * di_thuong) * (0.019993 - 0.000101 * t)
    + Math.sin(3 * di_thuong) * 0.000289;
  const omega = rad(125.04 - 1934.136 * t);
  const kinh_bk = rad(doi_do(kinh_tb) + hieu_tam - 0.00569 - 0.00478 * Math.sin(omega));
  const nghieng = rad(23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
    + 0.00256 * Math.cos(omega));
  const xich_vi = Math.asin(Math.sin(nghieng) * Math.sin(kinh_bk));
  const y = Math.tan(nghieng / 2) ** 2;
  const phuong_trinh_gio = 4 * doi_do(y * Math.sin(2 * kinh_tb) - 2 * tam_sai * Math.sin(di_thuong)
    + 4 * tam_sai * y * Math.sin(di_thuong) * Math.cos(2 * kinh_tb)
    - 0.5 * y * y * Math.sin(4 * kinh_tb) - 1.25 * tam_sai * tam_sai * Math.sin(2 * di_thuong));
  const phut_utc = luc.getUTCHours() * 60 + luc.getUTCMinutes() + luc.getUTCSeconds() / 60;
  const goc_gio = rad(du(phut_utc + phuong_trinh_gio + 4 * kinh_do, 1440) / 4 - 180);
  const vi = rad(vi_do);
  const cos_thien_dinh = Math.sin(vi) * Math.sin(xich_vi)
    + Math.cos(vi) * Math.cos(xich_vi) * Math.cos(goc_gio);
  const cao_do = 90 - doi_do(Math.acos(Math.max(-1, Math.min(1, cos_thien_dinh))));
  const phuong_vi = du(doi_do(Math.atan2(Math.sin(goc_gio),
    Math.cos(goc_gio) * Math.sin(vi) - Math.tan(xich_vi) * Math.cos(vi))) + 180, 360);
  return [phuong_vi, cao_do];
}

const hai = (n) => String(n).padStart(2, "0");

/**
 * Thanh giờ của một cảnh: mặc định theo đồng hồ (giờ tại công trình), kéo thanh trượt để
 * xem giờ khác trong ngày, bấm "Giờ thực" để quay lại.
 */
export class GioNang {
  /**
   * ``o`` chứa một ``input[type=range]`` (phút trong ngày), một ``button`` và một ``output``.
   * ``noi`` là ``[vĩ độ, kinh độ]``; ``huong_do`` là phương vị trục y của tệp khai.
   */
  constructor(o, { canh, noi, huong_do, luc = null }) {
    this.truot = o.querySelector("input");
    this.nut = o.querySelector("button");
    this.nhan = o.querySelector("output");
    this.canh = canh;
    [this.vi_do, this.kinh_do] = noi;
    this.huong_do = huong_do;
    this.lech = Math.round(this.kinh_do / 15) * 3600000;     // múi giờ suy từ kinh độ
    this.luc = luc;                                          // null: chạy theo đồng hồ
    this.truot.oninput = () => { this.luc = this._lucCua(+this.truot.value); this._hen(); };
    this.nut.onclick = () => { this.luc = null; this._hen(); };
    this.dong_ho = setInterval(() => { if (!this.luc) this._hen(); }, 30000);
    o.hidden = false;
    this._ap();
  }

  /** Đặt giờ xem (phút trong ngày, giờ tại công trình); ``null`` là theo đồng hồ. */
  datGio(phut) {
    this.luc = phut === null ? null : this._lucCua(phut);
    this._ap();
  }

  /* Thời điểm ứng với phút ``phut`` của ngày đang xem (mặc định hôm nay), giờ tại công trình. */
  _lucCua(phut) {
    const d = new Date((this.luc || new Date()).getTime() + this.lech);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, phut) - this.lech);
  }

  /* Kéo thanh trượt sinh rất nhiều sự kiện: gộp lại, chỉ vẽ theo giá trị mới nhất. */
  _hen() {
    this.cho ||= setTimeout(() => { this.cho = 0; this._ap(); }, 40);
  }

  _ap() {
    const luc = this.luc || new Date();
    const [phuong_vi, cao] = viTriMatTroi(this.vi_do, this.kinh_do, luc);
    this.canh.datNang(du(phuong_vi - this.huong_do, 360), cao);
    const d = new Date(luc.getTime() + this.lech);
    const ngay = `${hai(d.getUTCDate())}/${hai(d.getUTCMonth() + 1)}`;
    const hom_nay = new Date(Date.now() + this.lech).toISOString().slice(0, 10) === d.toISOString().slice(0, 10);
    this.truot.value = d.getUTCHours() * 60 + d.getUTCMinutes();
    this.nhan.textContent = `${hom_nay ? "" : ngay + " "}${hai(d.getUTCHours())}:${hai(d.getUTCMinutes())} · `
      + (cao > 0 ? `nắng cao ${Math.round(cao)}°` : cao > -6 ? "chạng vạng" : "đêm");
    this.nut.setAttribute("aria-pressed", String(!this.luc));
  }

  huy() {
    clearInterval(this.dong_ho);
    clearTimeout(this.cho);
  }
}
