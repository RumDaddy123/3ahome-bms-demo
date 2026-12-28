/**
 * La bàn trên cảnh 3D: mặt kính trong suốt, kim đỏ chỉ Bắc, kim xanh chỉ Nam.
 *
 * Cả mặt số xoay theo góc đang nhìn nên đầu kim đỏ luôn chỉ đúng hướng Bắc trong cảnh;
 * chữ được xoay ngược lại để lúc nào cũng đứng thẳng. Dùng chung cho trang dựng và gói nhúng.
 * Nét to và ít chi tiết vì la bàn chỉ rộng vài chục điểm ảnh.
 */

const diem = (goc, r) => {               // phương vị (độ) và bán kính → toạ độ SVG
  const a = goc * Math.PI / 180;
  return [+(r * Math.sin(a)).toFixed(2), +(-r * Math.cos(a)).toFixed(2)];
};

function vach() {
  let ra = "";
  for (let g = 30; g < 360; g += 30) {
    if (g % 90 === 0) continue;                            // chỗ bốn phương đã có chữ
    const [x1, y1] = diem(g, 86), [x2, y2] = diem(g, 95);
    ra += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fff" stroke-opacity=".65" stroke-width="4"/>`;
  }
  return ra;
}

/* Một cánh sao hai nửa sáng tối, mũi quay về phương vị ``goc``. */
const canh = (goc, dai, rong, sang, toi, mo = 1) => `<g transform="rotate(${goc})" opacity="${mo}">`
  + `<path d="M0 ${-dai}L${-rong} 0H0Z" fill="${sang}"/><path d="M0 ${-dai}L${rong} 0H0Z" fill="${toi}"/></g>`;

function chu() {
  return ["N", "E", "S", "W"].map((ten, i) => {
    const [x, y] = diem(i * 90, 72);
    return `<text class="chu" data-x="${x}" data-y="${y}" text-anchor="middle" dominant-baseline="central" `
      + `font-family="Georgia, 'Times New Roman', serif" font-size="36" font-weight="700" `
      + `fill="${ten === "N" ? "#ff5a63" : "#fff"}" stroke="#000" stroke-opacity=".6" stroke-width="6" `
      + `paint-order="stroke">${ten}</text>`;
  }).join("");
}

const MAT = `<svg viewBox="-104 -104 208 208" xmlns="http://www.w3.org/2000/svg">
<circle r="100" fill="#0b0f16" fill-opacity=".22" stroke="#fff" stroke-opacity=".75" stroke-width="3.5"/>
<g class="mat">
  ${vach()}
  ${[45, 135, 225, 315].map(g => canh(g, 36, 8, "#fff", "#c9ced6", 0.55)).join("")}
  ${canh(0, 54, 18, "#ff4d57", "#c4121f")}
  ${canh(180, 54, 18, "#1565b0", "#3aa4f5")}
  <circle r="9" fill="#eef0f3" stroke="#4b525b" stroke-width="4"/>
  ${chu()}
</g>
</svg>`;

export class LaBan {
  /** ``cho``: phần tử sẽ chứa mặt la bàn. */
  constructor(cho) {
    cho.innerHTML = MAT;
    this.mat = cho.querySelector(".mat");
    this.chu = [...cho.querySelectorAll(".chu")];
    this.xoay(0);
  }

  /** Xoay mặt số theo phương vị đang nhìn tới (độ so với Bắc). */
  xoay(nhin) {
    this.mat.setAttribute("transform", `rotate(${-nhin})`);
    for (const c of this.chu)
      c.setAttribute("transform", `translate(${c.dataset.x} ${c.dataset.y}) rotate(${nhin})`);
  }
}
