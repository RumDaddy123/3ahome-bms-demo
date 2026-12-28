// ===== DANH MỤC ĐIỂM VÀ GÁN NHÃN NGỮ NGHĨA =====
// Đây là mắt xích để một bộ mã nguồn chạy được cho toà nhà thứ hai mà không sửa code.
// Kỹ sư chạy thử nạp một file danh mục điểm; phần mềm tự dựng cây thiết bị từ đó.
// Nhãn đi theo hướng Project Haystack, rút gọn còn phần thật sự dùng tới.
window.TAGS = (function(){

const COLS = ['tag','kind','floor','room','trunk','proto','addr','note'];

// Mỗi loại thiết bị khai báo: tên, nhãn ngữ nghĩa, các điểm dữ liệu kèm đơn vị,
// và trạng thái khởi tạo khi chưa có driver thật trả về số đo.
const KINDS = {
  FCU:  { vn:'Dàn lạnh FCU', tags:['equip','hvac','fcu'],
          points:[['run','cmd',''],['fan','sp',''],['hours','sensor','h'],['filter','sensor','%']],
          st:()=>({run:true, fan:'Vừa', hours:Math.round(rnd(800,9000)), filter:rnd(12,72)}) },
  TS:   { vn:'Cảm biến phòng', tags:['point','sensor','zone','temp','co2'],
          points:[['temp','sensor','°C'],['sp','sp','°C'],['rh','sensor','%'],['co2','sensor','ppm']],
          st:()=>({temp:24+rnd(-.8,.8), sp:24, rh:rnd(52,64), co2:rnd(430,760)}) },
  CV:   { vn:'Van nước lạnh', tags:['equip','valve','chilledWater'],
          points:[['open','cmd','%'],['dp','sensor','kPa']],
          st:()=>({open:rnd(25,70), dp:rnd(38,62)}) },
  DDC:  { vn:'Bộ điều khiển tầng', tags:['equip','controller','network'],
          points:[['cpu','sensor','%'],['pts','sensor','']],
          st:()=>({cpu:rnd(18,44), pts:40}) },
  PANEL:{ vn:'Tủ điện', tags:['equip','elec','panel'],
          points:[['amp','sensor','A'],['v','sensor','V']],
          st:()=>({amp:rnd(12,48), v:rnd(376,392)}) },
  CTRL: { vn:'Bộ điều khiển van chặn lửa', tags:['equip','fireSafety','controller'],
          points:[['fd','sensor',''],['ok','sensor','']],
          st:()=>({fd:Math.round(rnd(6,14)), ok:true}) },
  SD:   { vn:'Van chặn lửa', tags:['point','fireSafety','damper'],
          points:[['open','sensor','']], st:()=>({open:false}) },
  SPF:  { vn:'Quạt tăng áp cầu thang', tags:['equip','fan','pressurization','fireSafety'],
          points:[['run','cmd',''],['pa','sensor','Pa'],['hours','sensor','h']],
          st:()=>({run:false, pa:rnd(0,6), hours:Math.round(rnd(100,2600))}) },
  SEF:  { vn:'Quạt hút khói', tags:['equip','fan','smokeExhaust','fireSafety'],
          points:[['run','cmd',''],['pa','sensor','Pa'],['hours','sensor','h']],
          st:()=>({run:false, pa:rnd(0,6), hours:Math.round(rnd(100,2600))}) },
  MAF:  { vn:'Quạt cấp khí bù', tags:['equip','fan','makeupAir'],
          points:[['run','cmd',''],['pa','sensor','Pa'],['hours','sensor','h']],
          st:()=>({run:false, pa:rnd(0,6), hours:Math.round(rnd(100,2600))}) },
  EF:   { vn:'Quạt hút', tags:['equip','fan','exhaust'],
          points:[['run','cmd',''],['pa','sensor','Pa'],['hours','sensor','h']],
          st:()=>({run:false, pa:rnd(0,6), hours:Math.round(rnd(100,2600))}) },
};
const rnd=(a,b)=>a+Math.random()*(b-a);

const PROTOS = ['BACnet MSTP','BACnet IP','Modbus RTU','Modbus TCP','KNX','M-Bus'];

// ---------- xuất ----------
// Danh mục điểm của toà nhà đang chạy, để kỹ sư lấy làm mẫu cho công trình sau.
const q = s => /[",\n]/.test(String(s)) ? '"'+String(s).replace(/"/g,'""')+'"' : String(s);
function toCSV(devices, floorOf){
  const head = COLS.join(',');
  const seq = new Map();                      // đếm riêng từng tầng + từng loại, để địa chỉ không trùng
  const rows = devices.map(d=>{
    const f = floorOf(d.floor), r = f && f.rooms[d.room];
    return [ d.tag, d.t, d.floor, d.room,
      f ? f.trunk : '',
      d.proto || (['PANEL','CTRL'].includes(d.t) ? 'Modbus RTU' : 'BACnet MSTP'),
      d.addr  || addrOf(d, f, seq),
      r ? r.n : '' ].map(q).join(',');
  });
  return [head, ...rows].join('\n');
}
// Địa chỉ gợi ý khi công trình chưa khai báo: trục, số hiệu bộ điều khiển, số thứ tự điểm.
// Đánh số tuần tự trong từng tầng và từng loại, vì hai thiết bị không bao giờ được trùng địa chỉ.
function addrOf(d, f, seq){
  const inst = f ? (f.idx+1)*10 : 0;
  const key = (f?f.id:'?')+':'+d.t;
  const n = ((seq ? (seq.set(key,(seq.get(key)||0)+1), seq.get(key)) : 1));
  return `${f?f.trunk:'A'}:${inst}/${d.t}:${String(n).padStart(2,'0')}`;
}

// ---------- đọc ----------
function parse(text){
  const lines = String(text).replace(/\r/g,'').split('\n').filter(l=>l.trim());
  if (!lines.length) return {head:[], rows:[]};
  const split = line => { const out=[]; let cur='', inQ=false;
    for (let i=0;i<line.length;i++){ const c=line[i];
      if (inQ){ if (c==='"'){ if (line[i+1]==='"'){ cur+='"'; i++; } else inQ=false; } else cur+=c; }
      else if (c==='"') inQ=true;
      else if (c===','){ out.push(cur); cur=''; }
      else cur+=c; }
    out.push(cur); return out.map(s=>s.trim()); };
  const head = split(lines[0]).map(h=>h.toLowerCase());
  const rows = lines.slice(1).map((l,i)=>{ const v=split(l), o={_line:i+2};
    head.forEach((h,j)=>o[h]=v[j]==null?'':v[j]); return o; });
  return {head, rows};
}

// ---------- kiểm tra ----------
// Đây là phần đáng giá nhất khi chạy thử công trình: bắt lỗi trước khi đấu dây xong.
function validate(rows, BLD){
  const errors=[], warnings=[];
  const floors = new Set(BLD.floors.map(f=>f.id));
  const seenTag = new Map(), seenAddr = new Map();
  const stats = { n:rows.length, byKind:{}, byProto:{}, byTrunk:{}, floors:new Set() };

  rows.forEach(r=>{
    const at = `dòng ${r._line}`;
    if (!r.tag)  errors.push(`${at}: thiếu mã thiết bị`);
    if (!r.kind) errors.push(`${at}: thiếu loại thiết bị`);
    else if (!KINDS[r.kind]) errors.push(`${at}: loại "${r.kind}" không có trong thư viện (${Object.keys(KINDS).join(', ')})`);
    if (!r.floor) errors.push(`${at}: thiếu tầng`);
    else if (!floors.has(r.floor)) errors.push(`${at}: tầng "${r.floor}" không có trong toà nhà này`);

    if (r.tag){ if (seenTag.has(r.tag)) errors.push(`${at}: mã "${r.tag}" đã dùng ở dòng ${seenTag.get(r.tag)}`);
      else seenTag.set(r.tag, r._line); }
    if (r.addr){ if (seenAddr.has(r.addr)) errors.push(`${at}: địa chỉ "${r.addr}" trùng với dòng ${seenAddr.get(r.addr)}`);
      else seenAddr.set(r.addr, r._line); }
    else warnings.push(`${at}: chưa có địa chỉ truyền thông, điểm này sẽ không đọc được số thật`);

    if (r.proto && !PROTOS.includes(r.proto))
      warnings.push(`${at}: giao thức "${r.proto}" chưa có driver, tạm coi là điểm mô phỏng`);
    const ri = parseInt(r.room);
    if (r.floor && floors.has(r.floor)){
      const f = BLD.floors.find(x=>x.id===r.floor);
      if (f && f.rooms && (isNaN(ri) || ri<0 || ri>=f.rooms.length))
        warnings.push(`${at}: số phòng "${r.room}" nằm ngoài mặt bằng tầng ${r.floor}, sẽ gán về phòng đầu tiên`);
    }

    stats.byKind[r.kind]  = (stats.byKind[r.kind]||0)+1;
    stats.byProto[r.proto||'chưa khai báo'] = (stats.byProto[r.proto||'chưa khai báo']||0)+1;
    if (r.trunk) stats.byTrunk[r.trunk] = (stats.byTrunk[r.trunk]||0)+1;
    if (r.floor) stats.floors.add(r.floor);
  });

  // thiếu bộ điều khiển tầng là lỗi hay gặp khi gõ danh mục bằng tay
  const ddcFloors = new Set(rows.filter(r=>r.kind==='DDC').map(r=>r.floor));
  [...stats.floors].forEach(fid=>{ if (!ddcFloors.has(fid))
    warnings.push(`Tầng ${fid} có điểm nhưng không khai báo bộ điều khiển riêng — bình thường nếu các điểm này đấu về bộ điều khiển của tầng khác`); });

  stats.floors = [...stats.floors];
  return { ok: errors.length===0, errors, warnings, stats };
}

// ---------- dựng thiết bị ----------
function toDevices(rows, BLD){
  return rows.filter(r=>KINDS[r.kind]).map(r=>{
    const f = BLD.floors.find(x=>x.id===r.floor);
    let ri = parseInt(r.room); if (isNaN(ri) || !f || ri<0 || ri>=f.rooms.length) ri = 0;
    const room = f ? f.rooms[ri] : null;
    const o = { t:r.kind, floor:r.floor, room:ri, tag:r.tag, st:KINDS[r.kind].st(),
      proto:r.proto||'', addr:r.addr||'', fromPoints:true };
    if (r.kind==='TS'){ o.meeting = room && room.kind==='meeting';
      o.cap = {meeting:10,office:16,lobby:30,retail:20,pantry:8,bms:3}[room&&room.kind] || 10; }
    if (r.kind==='FCU') o.st.fan = ['Thấp','Vừa','Cao'][ri%3];
    if (r.kind==='DDC') o.st.pts = f ? f.rooms.length*6+10 : 40;
    if (['PANEL','CTRL','SPF','SEF','MAF','EF'].includes(r.kind)) o.fromDwg = true;
    return o;
  });
}

const kindList = () => Object.entries(KINDS).map(([k,v])=>({k, vn:v.vn, tags:v.tags, points:v.points}));
const pointCount = rows => rows.reduce((s,r)=>s + ((KINDS[r.kind]||{points:[]}).points.length), 0);

return { COLS, KINDS, PROTOS, toCSV, parse, validate, toDevices, kindList, pointCount, addrOf };
})();
