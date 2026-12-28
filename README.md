# Phần mềm quản lý BMS — bản triển khai tại toà nhà

Một bộ mã nguồn dùng chung cho nhiều toà nhà. Mỗi công trình có nhận diện riêng
và giữ dữ liệu của chính mình.

## Chạy tại toà nhà

```bash
python3 server.py --port 8080 --data /var/lib/bms
```

Máy chủ đặt trong phòng kỹ thuật, cùng mạng với các DDC. Nó phục vụ giao diện web,
giữ cấu hình và ghi toàn bộ dữ liệu vận hành vào `bms.sqlite` ngay trên máy đó.
Người vận hành mở bằng trình duyệt điện thoại hoặc máy tính trong mạng toà nhà.

Không cần Node, không cần build, không cần internet để chạy.

## Cá nhân hoá cho từng công trình

Sửa `site.json` khi lắp đặt — không phải sửa mã nguồn, không phải build lại:

| Nhóm | Đặt được gì |
|---|---|
| `building` | tên toà nhà, mã công trình, địa chỉ |
| `owner` | tên đơn vị quản lý, logo, hotline, email |
| `vendor` | đơn vị lắp đặt (chỉ hiện ở mục Cài đặt) |
| `theme` | màu chủ đạo, chữ tắt logo |
| `locale` | múi giờ, giá điện đ/kWh, số ngày làm việc |
| `ops` | giờ vận hành, có chạy thứ 7 / chủ nhật không |
| `storage` | địa chỉ máy chủ tại toà nhà, điểm đẩy lên internet |

Những mục này cũng sửa được ngay trong phần mềm ở **Vận hành › Cài đặt › Nhận diện toà nhà**
(cần vai trò Kỹ thuật). Logo tải lên từ máy, lưu cùng cấu hình.

## Dữ liệu nằm ở đâu

```
Trình duyệt người vận hành
        │  ghi ngay khi thao tác
        ▼
Máy chủ trong phòng kỹ thuật ──► bms.sqlite   ← cơ sở dữ liệu của toà nhà
        │
        │  chỉ khi chủ đầu tư bật, và chỉ tới địa chỉ chủ đầu tư chỉ định
        ▼
Điểm nhận trên internet (tuỳ chọn)
```

Không có đường nào tự gửi dữ liệu về máy chủ của đơn vị lắp đặt. Mất mạng internet
thì phần mềm vẫn chạy và vẫn ghi đủ; nối lại mới đồng bộ. Chủ đầu tư xuất toàn bộ
dữ liệu ra JSON bất cứ lúc nào ở mục Cài đặt.

Khi chưa cấu hình máy chủ, phần mềm lưu tạm trong trình duyệt để chạy thử.

## Phối cảnh 3D khu đất

Thẻ **Tổng quan** là mô hình thật của khu đất, kèm đường, cây, xe và nắng theo giờ thật tại
công trình. Mô hình khối đơn giản trước đây đã bỏ.

Mô hình nằm trong `phoi-canh-3d/` và chạy trong iframe riêng, nói chuyện với phần mềm bằng
`postMessage` (`scene.js`). Nhờ tách khung mà mô hình nặng không kéo chậm phần vận hành, và
đổi mô hình cho công trình khác chỉ là thay thư mục cảnh rồi sửa `scene.toa` trong `site.json`.

Phần mềm đẩy lên cảnh:

- **Màu tầng** theo trạng thái — đỏ nhấp nháy là sự cố, vàng là cảnh báo, xám là mất kết nối.
- **Cờ cảnh báo** cắm đúng tầng, tối đa ba cái và mỗi tầng một cái, vì nhìn từ xa nhiều nhãn
  hơn là đè lên nhau không đọc được.
- **Đèn** tắt khi ngoài giờ vận hành.

Cảnh gửi về: chạm vào một tầng thì phần mềm mở đúng tầng đó; chạm vào cờ thì mở cảnh báo
tương ứng. Rê chuột lên một tầng thì hiện tên tầng ngay tại con trỏ và nút tương ứng trên
thanh tầng sáng lên. Mở tầng từ bất cứ đâu trong phần mềm thì cảnh cũng bay tới tầng đó.

Tên tầng hiện trong cảnh do phần mềm gửi sang (lệnh `ten-tang`), nên đọc đúng tên của hệ BMS
(Tầng 12, Tum, Mái) chứ không phải số thứ tự khối nhà. Khối nhà trong cảnh cao hơn số tầng
hệ BMS quản lý thì phần dư ghi rõ "ngoài phạm vi quản lý"; toà khác trong khu thì hiện kèm
tên toà.

Thanh tầng xếp từ mái xuống hầm, đúng chiều của toà nhà.

Thanh tầng bên phải phủ trên phối cảnh, chọn tầng nào thì cảnh bay tới tầng đó. Tầng hầm
không thể hiện được trên khối nhà nên không tô màu, nhưng vẫn mở quản lý được từ thanh này.

Phần đo khung hình chuyển sang đo **3D từng tầng** — phối cảnh khu chạy trong khung riêng nên
không đo từ phần mềm được, phải dùng công cụ của trình duyệt.

Thanh điều khiển của cảnh rút còn bốn thứ: phóng to, thu nhỏ, toàn cảnh, toàn màn hình,
cộng đồng hồ giờ thực tại công trình. Xe chạy, bay xem và tự quay đã bỏ — ngoài việc gây
rối mắt, xe chạy còn ghìm bộ vẽ ở độ nét thấp hơn suốt thời gian chạy; cảnh đứng yên thì
vẽ ở tỉ lệ điểm ảnh cao nhất, nhìn nét hơn hẳn. Đổi lại mặt nước cũng đứng yên theo.

Gói cảnh nặng khoảng 9 MB (mô hình GLB nhúng trong `canh.json`), nên lần mở đầu mất vài giây.
Đường, nhà và cầu lấy từ OpenStreetMap, giấy phép buộc ghi nguồn — dòng ghi nguồn ở góc dưới
cảnh phải giữ nguyên.

## Danh mục điểm — cách lắp cho toà nhà thứ hai

Cây thiết bị không nằm trong mã nguồn mà nằm trong một file danh mục điểm, đúng thứ kỹ sư
chạy thử vẫn phải lập khi nghiệm thu:

```csv
tag,kind,floor,room,trunk,proto,addr,note
F02-01-FCU,FCU,F2,0,A,BACnet MSTP,A:30/FCU:01,Phòng A (nam)
F02-01-TS,TS,F2,0,A,BACnet MSTP,A:30/TS:01,Phòng A (nam)
F02-01-CV,CV,F2,0,A,BACnet MSTP,A:30/CV:01,Phòng A (nam)
```

Ở **Vận hành › Cài đặt › Danh mục điểm** (cần vai trò Kỹ thuật):

- **Xuất danh mục** — lấy danh mục của toà nhà đang chạy làm mẫu cho công trình sau.
- **Nạp danh mục** — kiểm tra trước khi áp, rồi dựng lại toàn bộ cây thiết bị từ file.

Phần kiểm tra bắt các lỗi hay gặp lúc gõ tay, khi còn sửa được file chứ không phải lúc
đã đấu dây xong: mã thiết bị trùng, **địa chỉ truyền thông trùng**, tầng không có trong
toà nhà, loại thiết bị ngoài thư viện, thiếu địa chỉ, số phòng ngoài mặt bằng, tầng có
điểm nhưng không khai báo bộ điều khiển.

`tags.js` giữ thư viện loại thiết bị: tên tiếng Việt, nhãn ngữ nghĩa theo hướng
Project Haystack (`equip`, `hvac`, `fcu`, `fireSafety`…), các điểm dữ liệu kèm đơn vị và
trạng thái khởi tạo. Thêm một loại thiết bị mới chỉ cần thêm một mục ở đây.

Danh mục được lưu trên máy chủ của toà nhà (`POST /api/points`), hoặc trên máy này khi
chưa có máy chủ, hoặc lấy từ file bàn giao kèm nếu `site.json` khai báo `storage.points`.

### Lớp driver

Danh mục điểm cho biết mỗi thiết bị nằm ở giao thức nào, địa chỉ nào. `server.py` có sẵn
chỗ đấu driver thật vào (`DRIVERS`), hiện mới có driver mô phỏng — nhờ đó demo và nghiệm
thu giao diện chạy được trước khi đấu dây. Thêm driver thật: cài `BAC0` cho BACnet hoặc
`pymodbus` cho Modbus, viết một lớp có `read(addr)` và `write(addr, value)`, khai vào `DRIVERS`.

## Đăng nhập và phân quyền

Có máy chủ tại toà nhà thì xác thực là thật: mật khẩu băm PBKDF2-SHA256 200.000 vòng kèm muối
riêng từng người, lưu trong `bms.sqlite`; phiên có thẻ ngẫu nhiên hết hạn sau 12 giờ; sai mật khẩu
bị làm chậm. Chưa có máy chủ thì phần mềm chạy **chế độ trình diễn**, đối chiếu băm trong `site.json`
— màn đăng nhập nói rõ điều đó, đừng dùng để vận hành thật.

| Quyền | Làm được gì |
|---|---|
| Khách | chỉ xem |
| Vận hành | đặt nhiệt độ, bật tắt FCU, nhận xử lý cảnh báo, tạm ẩn, tạo phiếu |
| Kỹ thuật | thêm: chạy/dừng quạt tăng áp và hút khói, đổi lịch vận hành |
| Quản trị | thêm: nhận diện toà nhà, nơi lưu dữ liệu, quản lý người dùng |

Tài khoản khởi tạo khi chạy `server.py` lần đầu: `admin` / `3ahome@2026`.
**Đổi mật khẩu ngay sau khi bàn giao công trình.**

Màn hình tự khoá sau 30 phút không thao tác, mở lại bằng mật khẩu của chính người đang trực —
bàn trực hay bỏ máy đó rồi đi. Mọi thao tác ghi vào nhật ký kèm tên người làm, không phải tên vai trò.

## Lịch sử dài hạn

Phần mềm chốt sổ mỗi giờ và gộp thành một dòng mỗi ngày: điện năng, mức chuẩn, điện ngoài giờ,
số cảnh báo, điểm sức khoẻ, phiếu đã đóng, tiền lãng phí chẩn đoán được. Ghi vào bảng `history`
trên máy chủ của toà nhà, giữ 400 ngày.

Nhờ đó mục **Vận hành › Lịch sử** trả lời được những câu màn hình thời gian thực không trả lời nổi:
30 ngày qua so với 30 ngày trước thế nào, sửa phiếu xong có hết lãng phí thật không, thiết bị nào
lặp lỗi mãi không dứt. Khi chưa có máy chủ, phần mềm dựng 90 ngày mô phỏng và **nói rõ trên màn hình**
rằng đó là số mô phỏng.

## API của máy chủ tại toà nhà

| Đường dẫn | Việc |
|---|---|
| `GET /api/health` | kiểm tra sống và số bản ghi |
| `GET /api/config` · `POST /api/config` | cấu hình riêng của toà nhà |
| `GET /api/events` · `POST /api/events` | nhật ký vận hành: xác nhận cảnh báo, tạm ẩn, phiếu công việc, bàn giao ca |
| `POST /api/auth/login` · `GET /api/auth/me` | đăng nhập, kiểm tra phiên |
| `GET /api/users` · `POST /api/users` | quản lý người dùng (cần quyền quản trị) |
| `GET /api/history` · `POST /api/history` | lịch sử dài hạn theo ngày |

## Bảng thống kê

Thẻ **Thống kê** dành cho người ra quyết định và cho việc giới thiệu sản phẩm, tách khỏi các màn
vận hành hằng ngày:

- Chỉ số hôm nay: điện năng, chi phí, chênh so với mức chuẩn, cường độ W/m² trên diện tích có điều hoà,
  tỉ lệ điện ngoài giờ, số lỗi đang mở.
- Đồng hồ sức khoẻ hệ BMS và tiện nghi (tỉ lệ phòng đạt nhiệt độ, đủ khí tươi).
- Phân rã phụ tải theo điều hoà / chiếu sáng / thông gió / thang máy — ước tính theo trạng thái
  thiết bị, thay bằng số đo thật khi lắp đồng hồ phụ tải riêng.
- **Dự báo phụ tải 24 giờ tới** kèm khoảng dao động, lấy mô hình đường chuẩn theo nhiệt độ ngoài trời
  và lịch vận hành rồi hiệu chỉnh theo sai lệch thực tế mấy giờ gần nhất.
- **Dự phóng hoá đơn tháng** từ mức dùng trung bình những ngày đã qua.
- **Bản đồ toà nhà theo phòng** với ba lớp xem: chênh nhiệt độ, CO₂, số người trong phòng.
  Toàn bộ là số đo đang về từ cảm biến.
- **Dự đoán rủi ro hỏng hóc**: chấm điểm cộng dồn từ quá chu kỳ bảo trì, triệu chứng trong chẩn đoán,
  tiền sử lặp lỗi và giờ chạy tích luỹ. Mức "cao" chỉ đặt khi có ít nhất hai loại dấu hiệu khác nhau.

Biểu đồ vẽ thẳng bằng SVG, không kéo thư viện ngoài, để máy chủ trong phòng kỹ thuật chạy được
khi không có internet.

## Các mô-đun

| File | Việc |
|---|---|
| `site.js` | cấu hình từng toà nhà, lưu trữ tại chỗ |
| `tags.js` | thư viện loại thiết bị, nhãn ngữ nghĩa, đọc/kiểm tra danh mục điểm |
| `scene.js` | cầu nối tới phối cảnh 3D khu đất |
| `phoi-canh-3d/` | gói mô hình khu đất, chạy độc lập trong iframe |
| `auth.js` | đăng nhập, phân quyền, khoá màn hình |
| `history.js` | chốt sổ và đọc lại lịch sử dài hạn |
| `stats.js` | phân rã phụ tải, dự báo, dự phóng hoá đơn, bản đồ nhiệt, rủi ro hỏng hóc |
| `dash.js` | bảng thống kê và các biểu đồ SVG |
| `plan.js` | dữ liệu toà nhà, mặt bằng, thiết bị theo bản vẽ |
| `alarms.js` | quản lý cảnh báo: gộp trùng, độ trễ xác nhận, chống rung, ưu tiên, nhận xử lý, tạm ẩn, leo thang |
| `fdd.js` | phát hiện lỗi tự động, ước tính tiền điện lãng phí |
| `health.js` | sức khoẻ hệ BMS: mất kết nối, số liệu đứng yên, pin cảm biến |
| `energy.js` | năng lượng so với đường chuẩn theo thời tiết và số người |
| `work.js` | phiếu công việc và bảo trì theo giờ chạy |
| `occ.js` | điều khiển theo chiếm dụng |
| `floor3d.js` | 3D riêng từng tầng |
| `ops.js` | giao diện vận hành |
| `server.py` | máy chủ đặt tại toà nhà |

## Lưu ý cho bản mẫu

Các ngưỡng thời gian được rút ngắn còn vài chục giây để xem ngay: leo thang cảnh báo,
độ trễ xác nhận, thời gian phòng trống. Khi triển khai thật, đặt lại theo phút
(xem `ESC` trong `alarms.js`, `ON_DELAY`, `VACANT_MIN` trong `occ.js`).
