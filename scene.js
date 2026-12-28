// ===== CẦU NỐI TỚI PHỐI CẢNH 3D CỦA KHU ĐẤT =====
// Cảnh chạy trong iframe riêng và nói chuyện bằng postMessage, nên mô hình nặng không
// kéo chậm phần vận hành, và đổi mô hình cho công trình khác chỉ là đổi thư mục cảnh.
// Giao thức do gói cảnh quy định: { fp3d:1, lenh:... } gửi đi, { fp3d:1, su_kien:... } nhận về.
window.SCENE = (function(){

let frame=null, ready=false, toaTen=null, soTang=0;
let onPick=null, onBao=null, onReady=null, onHover=null;
let lastMau='', lastBao='', lastDen='';          // chỉ gửi lại khi thật sự đổi

const cfg = () => (window.SITE && SITE.cfg.scene) || {};
const canSend = () => frame && frame.contentWindow;

function send(lenh, them){
  if (!canSend()) return false;
  try { frame.contentWindow.postMessage({fp3d:1, lenh, ...them}, location.origin); return true; }
  catch(e){ return false; }
}

// Dựng khung một lần. Mô hình nặng nên chỉ nạp khi người dùng thật sự mở phối cảnh.
function mount(box, opts){
  opts = opts || {};
  onPick = opts.onPick; onBao = opts.onBao; onReady = opts.onReady; onHover = opts.onHover;
  if (frame) return frame;
  const c = cfg();
  frame = document.createElement('iframe');
  // Gắn số phiên bản cho chính trang cảnh, không thì trình duyệt giữ bản cũ trong cache
  // và nạp lại đúng các module cũ dù máy chủ đã có bản mới.
  frame.src = (c.thu_muc || 'phoi-canh-3d/') + 'index.html?v=' + encodeURIComponent(c.ver || '1');
  frame.title = 'Phối cảnh 3D khu đất';
  frame.allow = 'fullscreen';
  frame.setAttribute('allowfullscreen','');
  frame.loading = 'eager';
  box.appendChild(frame);
  frame.addEventListener('load', ()=>send('hoi'));
  return frame;
}

window.addEventListener('message', e=>{
  if (!canSend() || e.source !== frame.contentWindow) return;
  if (e.origin !== location.origin) return;
  const d = e.data;
  if (!d || d.fp3d !== 1 || !d.su_kien) return;
  if (d.su_kien === 'san-sang'){
    const c = cfg();
    // Toà trong cảnh đại diện cho công trình này: lấy theo site.json, không có thì lấy toà cao nhất.
    const ds = d.toa || [];
    const t = ds.find(x=>x.ten === c.toa) || ds.slice().sort((a,b)=>b.so_tang-a.so_tang)[0];
    if (t){ toaTen = t.ten; soTang = t.so_tang; }
    ready = true;
    lastMau = lastBao = lastDen = '';
    if (onReady) onReady({toa:toaTen, soTang, ds});
    return;
  }
  if (d.su_kien === 'bam' && d.toa === toaTen && onPick) onPick(d.tang);
  if (d.su_kien === 'ngam' && onHover) onHover(d.toa === toaTen ? d.tang : null);
  if (d.su_kien === 'bam-canh-bao' && onBao) onBao(d.ma);
  if (d.su_kien === 'loi') console.warn('Phối cảnh 3D từ chối lệnh', d.lenh, '·', d.ly_do);
});

// ---------- tô màu tầng theo trạng thái ----------
// Gom các tầng cùng màu vào một lệnh, và chỉ gửi khi bức tranh đổi, để không
// bắn postMessage mỗi chu kỳ cập nhật.
function paint(nhom){
  if (!ready || !toaTen) return;
  const ky = JSON.stringify(nhom);
  if (ky === lastMau) return;
  lastMau = ky;
  send('xoa-mau', {toa:toaTen});
  nhom.forEach(g=>{
    const tang = g.tang.filter(n=>n>=1 && n<=soTang);
    if (tang.length) send('to-mau', {toa:toaTen, tang, mau:g.mau, do_dam:g.do_dam||0.42, nhap_nhay:!!g.nhay});
  });
}

// ---------- cắm cờ cảnh báo ----------
function baoDong(ds){
  if (!ready || !toaTen) return;
  const ky = JSON.stringify(ds);
  if (ky === lastBao) return;
  lastBao = ky;
  send('xoa-canh-bao', {});
  ds.forEach(b=>{
    if (b.tang>=1 && b.tang<=soTang)
      send('canh-bao', {ma:b.ma, toa:toaTen, tang:b.tang, chu:b.chu, mau:b.mau});
  });
}

// ---------- tên tầng hiện trong cảnh ----------
// Cảnh chỉ biết tầng theo số thứ tự; tên thật (Tầng 12, Hầm 1, Mái) là của hệ BMS.
function tenTang(map){ if(!ready || !toaTen) return; send('ten-tang', {toa:toaTen, ten:map}); }

// ---------- đèn theo lịch vận hành ----------
function den(bat){
  if (!ready || !toaTen) return;
  const ky = String(bat);
  if (ky === lastDen) return;
  lastDen = ky;
  send('den', {toa:toaTen, bat: bat ? null : false});
}

const bayToi = tang => ready && toaTen &&
  send('bay-toi', tang>=1 && tang<=soTang ? {toa:toaTen, tang} : {toa:toaTen});
const toanCanh = () => send('toan-canh');
const gio = g => send('gio', {gio:g});
const reset = () => { lastMau=lastBao=lastDen=''; };

return { mount, paint, baoDong, den, bayToi, toanCanh, gio, reset, tenTang,
  get ready(){ return ready; }, get toa(){ return toaTen; }, get soTang(){ return soTang; },
  get frame(){ return frame; } };
})();
