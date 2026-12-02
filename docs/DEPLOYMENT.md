# Triển khai ERP lên VPS

Tài liệu này tổng hợp các lỗi thường gặp khi đưa code lên VPS và hai cách chạy
ổn định: PM2 (hiện tại) hoặc Docker. Cuối tài liệu là cách gắn Cloudflare Tunnel.

## 1. Vì sao build trên VPS hay lỗi?

Ba nguyên nhân thường gặp:

1. **`node_modules` cũ / cài thiếu devDependency.** `npm install` không dọn
   package đã bị xoá khỏi `package.json`, nên module mới có thể không được cài.
   Trên VPS luôn dùng `npm ci` (cài đúng theo `package-lock.json`, xoá sạch
   `node_modules` trước).
2. **`NODE_ENV=production` lúc cài dependency.** Nếu biến này có trong shell
   hoặc file `.env` và được export trước khi chạy `npm ci`, npm có thể bỏ qua
   `devDependencies`. Chỉ đặt `NODE_ENV=production` khi **chạy** server, không
   đặt khi cài/build. Với PM2, biến này nằm trong `ecosystem.config.cjs`.
3. **Code/tsconfig lệch nhau.** Không copy tay từng file lên VPS; luôn
   `git pull` cùng một commit rồi build lại.

### Quy trình PM2 chuẩn

```bash
cd /opt/warehouse-oms
git pull
npm ci                 # cài đúng lockfile, gồm cả devDependencies để build
npm run prisma:generate
npm run build          # tsc + vite build
pm2 restart ecosystem.config.cjs --update-env
pm2 save
```

Kiểm tra nhanh:

```bash
node -v                 # nên là Node 22.x
npm run typecheck
npm run kiotviet:doctor
```

### Hai lỗi build đã sửa trong code

- `apps/api/src/modules/reporting/reporting.routes.ts`: `req.auth` bị suy luận
  thành `unknown` khi dùng `Parameters<RequestHandler>[0]`. Đã đổi sang type
  `Request` của Express và đọc `auth` an toàn.
- `vite-plugin-node-polyfills`: trước đây nằm trong `devDependencies` nên bị
  thiếu khi cài kiểu production, gây `TS2307`. Đã chuyển sang `dependencies`
  (giống `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`) để mọi kiểu cài
  đều có module.

Nếu vẫn còn lỗi cũ, gần như chắc chắn VPS đang chạy code/lockfile cũ:

```bash
rm -rf node_modules
npm ci
npm run build
```

## 2. KiotViet không đồng bộ trên VPS

Dashboard hiện "Chưa đồng bộ", doanh thu 0 nghĩa là worker chưa chạy được hoặc
chưa gọi được API. Kiểm tra theo thứ tự:

```bash
cd /opt/warehouse-oms
npm run kiotviet:doctor
pm2 logs challenge-erp --lines 200
```

`kiotviet:doctor` kiểm tra: biến môi trường → DNS/HTTPS → OAuth token → gọi thử
`/branches`, `/invoices` → số bản ghi trong MySQL → log đồng bộ gần nhất.

Các nguyên nhân thường gặp:

- **Thiếu biến trong `.env` trên VPS** (file `.env` không nằm trong git):
  `KIOTVIET_CLIENT_ID`, `KIOTVIET_CLIENT_SECRET`, `KIOTVIET_RETAILER`,
  `KIOTVIET_WEBHOOK_SECRET`.
- **`KIOTVIET_SYNC_ENABLED=false`** trong `.env`.
- **VPS không gọi ra ngoài được** tới `api.fnb.kiotviet.vn` và
  `publicfnb.kiotapi.com` (port 443). Kiểm tra firewall nhà cung cấp VPS.
- **Sai `DATABASE_URL`** khiến migration không chạy / ghi DB lỗi. Server tự chạy
  migration khi khởi động; xem log `pm2 logs` có lỗi Prisma hay không.
- **Server chưa restart sau khi sửa `.env`.** Worker chỉ đọc biến môi trường lúc
  khởi động.

Sau khi sửa `.env`:

```bash
pm2 restart challenge-erp --update-env
```

## 3. "Cơ cấu thanh toán" trống

Nguyên nhân: API danh sách hóa đơn chỉ trả `invoiceDetails` và `payments` khi
gửi `includePayment=true`. Trước đây worker/backfill không gửi tham số này nên
bảng `kv_invoice_payments` gần như trống dù hóa đơn vẫn có.

Đã sửa:

- Worker, backfill tháng và `getAllInvoices` đều gửi `includePayment` +
  `includeInvoiceDetails`.
- Khi server khởi động, job `refresh:invoices:details` tự tải lại hóa đơn **3
  ngày gần nhất** để dashboard có dữ liệu ngay (không đụng cursor đồng bộ).
- Trường `transDate` của KiotViet được lưu làm ngày thanh toán.

Muốn bổ sung thanh toán cho lịch sử cũ hơn, chạy:

```bash
npm run kiotviet:refresh-details -- 30   # 30 ngày gần nhất
```

Hoặc chạy backfill lại tháng cần lấy trong **Không gian KiotViet → Sổ quỹ &
Cấu hình Sync → Backfill** (bật "chạy lại/thay thế" nếu tháng đã SUCCESS). Lưu
ý mỗi tháng vài chục nghìn hóa đơn nên chạy nền.

## 4. Chạy bằng Docker

Docker loại bỏ khác biệt "máy local chạy được, VPS không" vì môi trường Node và
dependency được đóng gói cố định.

```bash
cd /opt/warehouse-oms
cp .env.example .env      # rồi điền DATABASE_URL, JWT_SECRET, KIOTVIET_*
docker compose up -d --build app
docker compose logs -f app
```

Lưu ý `DATABASE_URL` khi MySQL nằm trên VPS (ngoài Docker):

```env
DATABASE_URL="mysql://user:mat_khau@host.docker.internal:3306/challenge_erp"
```

MySQL trên host phải lắng nghe `0.0.0.0` (hoặc IP Docker bridge) và user được
phép kết nối từ dải IP của Docker.

Cập nhật phiên bản mới:

```bash
git pull
docker compose up -d --build app
```

## 5. Cloudflare Tunnel

Cloudflare Tunnel cho phép public website mà **không cần mở port 80/443** trên
VPS. Rất phù hợp khi VPS bị chặn port hoặc IP thay đổi.

### Tunnel có tên (khuyến nghị, tên miền ổn định)

1. Vào Cloudflare Zero Trust → Networks → Tunnels → **Create a tunnel** →
   chọn `cloudflared`.
2. Copy **tunnel token**.
3. Trong tab Public Hostname, thêm:
   - Subdomain/domain: `erp.challenge.io.vn`
   - Service: `http://app:3000` (nếu app chạy trong Docker compose)
     hoặc `http://127.0.0.1:3000` (nếu chạy PM2 trên host).
4. Thêm token vào `.env`:

```env
CLOUDFLARE_TUNNEL_TOKEN=eyJh...
```

5. Chạy kèm profile tunnel:

```bash
docker compose --profile tunnel up -d
```

Nếu app chạy bằng PM2 (ngoài Docker), cài `cloudflared` trên host:

```bash
cloudflared service install <TOKEN>
systemctl status cloudflared
```

### Tunnel nhanh (chỉ để thử)

```bash
cloudflared tunnel --url http://127.0.0.1:3000
```

Lệnh này trả về một URL `*.trycloudflare.com` tạm thời, đổi mỗi lần chạy. Không
dùng cho production.

### Lưu ý khi dùng Cloudflare

- Webhook KiotViet phải trỏ tới domain Cloudflare; header `X-Hub-Signature` và
  body thô được giữ nguyên qua tunnel.
- Bật "Always Use HTTPS" trong Cloudflare SSL/TLS.
- Nếu dùng chung với nginx, giữ nginx chỉ lắng nghe `127.0.0.1:3000` và để
  Cloudflare trỏ vào `http://127.0.0.1:3000`.
