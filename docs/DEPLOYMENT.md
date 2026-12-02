# Triển khai ERP lên VPS

Tài liệu này tổng hợp các lỗi thường gặp khi đưa code lên VPS và cách chạy ổn
định bằng **PM2 + MySQL cài sẵn trên host** (khuyến nghị). Docker chỉ là tùy
chọn, không bắt buộc. Cuối tài liệu là cách gắn Cloudflare Tunnel.

> **VPS đã có PM2 + MySQL:** dùng mục 1, 2, 3, 5 và 6 (nếu dùng Cloudflare);
> **bỏ qua mục 4 (Docker)**. Không cần cài Docker, không chạy MySQL trong
> container. `Dockerfile` và `docker-compose.yml` chỉ dùng khi bạn chọn cách
> đóng gói container; nếu không dùng Docker có thể xoá hai file này mà không
> ảnh hưởng PM2.

### Đường đi nhanh (PM2 + MySQL trên host)

```bash
cd /opt/warehouse-oms
git pull
npm ci                    # cài cả devDependencies (tsx, tsc, vite, prisma)
npm run prisma:generate
npm run build
pm2 start ecosystem.config.cjs --update-env   # lần đầu
# các lần sau:
pm2 restart ecosystem.config.cjs --update-env
pm2 save
```

MySQL và `DATABASE_URL` trỏ tới `127.0.0.1:3306` như mục 1 bên dưới. Server tự
chạy migration lúc khởi động, không cần lệnh migrate riêng.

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
pm2 start ecosystem.config.cjs --update-env || pm2 restart challenge-erp --update-env
pm2 save
```

> PM2 chạy `server.ts` qua `tsx`, nên **không được chạy `npm ci --omit=dev`**:
> thiếu `tsx`/`typescript` thì app không khởi động được.

Kiểm tra nhanh:

```bash
node -v                 # nên là Node 22.x
npm run typecheck
npm run kiotviet:doctor
```

### Cài lần đầu với PM2 + MySQL trên host

Không cần Docker. Thực hiện trên VPS:

```bash
# 1. Tạo database + user MySQL (đăng nhập bằng tài khoản quản trị)
sudo mysql
```

```sql
CREATE DATABASE IF NOT EXISTS challenge_erp
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'challenge_erp'@'127.0.0.1' IDENTIFIED BY 'mat_khau_manh';
GRANT ALL PRIVILEGES ON challenge_erp.* TO 'challenge_erp'@'127.0.0.1';
FLUSH PRIVILEGES;
EXIT;
```

```bash
# 2. Lấy code và tạo .env
cd /opt/warehouse-oms
git pull
cp .env.example .env
nano .env
```

Các biến tối thiểu trong `.env`:

```env
PORT=3000
# Prisma + app dùng DATABASE_URL
DATABASE_URL="mysql://challenge_erp:mat_khau_manh@127.0.0.1:3306/challenge_erp"
# Các script backup/reset/dump dùng DB_* — đặt trùng với DATABASE_URL ở trên
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=challenge_erp
DB_PASS=mat_khau_manh
DB_NAME=challenge_erp
JWT_SECRET=<chuỗi ngẫu nhiên >= 64 ký tự>
KIOTVIET_CLIENT_ID=...
KIOTVIET_CLIENT_SECRET=...
KIOTVIET_RETAILER=...
KIOTVIET_WEBHOOK_SECRET=...
KIOTVIET_SYNC_ENABLED=true
```

Tạo `JWT_SECRET` bằng `openssl rand -hex 32`.

> `DATABASE_URL` là nguồn chính cho Prisma và server. `DB_*` chỉ cần cho các
> script `db:dump` / `db:restore` / `db:reset-*`; đặt cùng giá trị để tránh
> script trỏ nhầm database mặc định `warehouse_oms_v2`.

> **Quan trọng:** không `export NODE_ENV=production` trước khi chạy `npm ci`,
> nếu không npm sẽ bỏ qua `devDependencies` (tsc, vite, prisma) và build lỗi.
> `NODE_ENV=production` đã được đặt trong `ecosystem.config.cjs` khi chạy.

```bash
# 3. Cài dependency + build
mkdir -p logs
npm ci
npm run prisma:generate
npm run build

# 4. Chạy bằng PM2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup      # chạy đúng lệnh systemd mà PM2 in ra
```

Server tự chạy migration khi khởi động (bao gồm migration KiotViet mới). Kiểm
tra:

```bash
pm2 logs challenge-erp --lines 100
npm run kiotviet:doctor
curl -I http://127.0.0.1:3000
```

### Cập nhật phiên bản mới (PM2)

```bash
cd /opt/warehouse-oms
pm2 stop challenge-erp || true
git pull
npm ci
npm run prisma:generate
npm run build
pm2 restart ecosystem.config.cjs --update-env
pm2 save
```

PM2 chỉ chạy **1 instance** (fork mode) vì worker KiotViet và webhook xử lý tuần
tự; không đổi sang cluster.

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

## 4. Tùy chọn: chạy app bằng Docker

> Chỉ dùng mục này nếu bạn muốn đóng gói **riêng app** vào container. VPS đã có
> PM2 + MySQL thì **bỏ qua**, dùng mục 1. `docker-compose.yml` hiện chỉ có
> service `app` (và `cloudflared` khi bật profile tunnel), **không chạy MySQL
> trong container**.

Docker loại bỏ khác biệt "máy local chạy được, VPS không" vì môi trường Node và
dependency được đóng gói cố định.

```bash
cd /opt/warehouse-oms
cp .env.example .env      # rồi điền DATABASE_URL, JWT_SECRET, KIOTVIET_*
docker compose up -d --build app
docker compose logs -f app
```

Lưu ý `DATABASE_URL` khi app chạy trong Docker còn MySQL nằm trên VPS (ngoài
Docker):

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

## 5. Nginx reverse proxy

Nginx **không ảnh hưởng** chiều đồng bộ chủ động: worker KiotViet gọi thẳng ra
`https://publicfnb.kiotapi.com` bằng HTTPS, không đi qua nginx. Nginx chỉ ảnh
hưởng **webhook KiotViet gọi vào** (`/api/webhooks/kiotviet`) và request của
trình duyệt.

Ba lỗi cấu hình hay gặp:

1. `client_max_body_size` mặc định 1 MB → webhook/import lớn bị `413`. Đặt 25 MB.
2. Thêm Basic Auth / `auth_request` / `limit_req` vào `/api/webhooks/kiotviet`
   → KiotViet nhận `401`/`429`, sự kiện bị mất hoặc retry liên tục.
3. `proxy_read_timeout` mặc định 60 giây → backfill/đồng bộ thủ công chạy dài bị
   `504`. Đặt 300 giây.

### Cấu hình chuẩn (app PM2 ở `127.0.0.1:3000`)

File mẫu đầy đủ nằm trong repo: **`nginx-erp.conf.example`**. Chỉ cần copy và
đổi `server_name`:

```bash
sudo cp nginx-erp.conf.example /etc/nginx/sites-available/challenge-erp
sudo ln -sf /etc/nginx/sites-available/challenge-erp /etc/nginx/sites-enabled/challenge-erp
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

Lần đầu chưa có chứng chỉ: tạm comment block `server { listen 443 ... }`, reload,
chạy `sudo certbot --nginx -d erp.challenge.io.vn` rồi bỏ comment. Nội dung rút
gọn:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name erp.challenge.io.vn;
    # 308 giữ nguyên method + body nếu có client POST qua HTTP
    return 308 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name erp.challenge.io.vn;

    ssl_certificate     /etc/letsencrypt/live/erp.challenge.io.vn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/erp.challenge.io.vn/privkey.pem;

    # Webhook KiotViet tối đa 5 MB ở app; để 25 MB cho import Excel.
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        # WebSocket cho /api/v1/socket.io (dashboard realtime)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Backfill / đồng bộ thủ công có thể chạy lâu
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

Ghi chú:

- **Không cần `location` riêng cho webhook**: `location /` đã chuyển nguyên body
  thô, đúng thứ `X-Hub-Signature` cần để tính HMAC. Chỉ tách riêng nếu bạn muốn
  siết timeout:

```nginx
location = /api/webhooks/kiotviet {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # KHÔNG thêm auth_request / limit_req / basic auth ở đây
    proxy_read_timeout 30s;
}
```

- Nginx forward header `X-Hub-Signature` mặc định. Không bật
  `proxy_pass_request_headers off` và không dùng module rewrite body.
- Chạy sau nginx thì thêm `TRUST_PROXY=1` vào `.env` để `req.ip` (audit log đăng
  nhập) lấy từ `X-Forwarded-For` thay vì `127.0.0.1`.
- Chỉ mở 80/443 ra ngoài; chặn 3000: `sudo ufw allow 80,443/tcp` và
  `sudo ufw deny 3000`.
- Nếu dùng Cloudflare Tunnel trỏ thẳng vào app thì **không cần nginx**. Nếu vẫn
  giữ nginx, cho tunnel trỏ tới `http://127.0.0.1:80` (không phải 3000).

Kiểm tra:

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -i https://erp.challenge.io.vn/api/webhooks/kiotviet   # GET trả JSON health
pm2 logs challenge-erp --lines 100
```

Checklist cho KiotViet:

- Webhook đăng ký trong KiotViet: `https://erp.challenge.io.vn/api/webhooks/kiotviet`
  (endpoint cũ `/invoice` vẫn được hỗ trợ).
- `KIOTVIET_WEBHOOK_SECRET` trong `.env` phải khớp secret KiotViet cấp, nếu không
  webhook trả `401`.
- Đồng bộ chủ động chỉ cần VPS ra được HTTPS 443 tới `publicfnb.kiotapi.com`.
  Kiểm tra: `curl -I https://publicfnb.kiotapi.com`.

### Lỗi certbot: `Error reading HTTP response body: reader size limit exceeded`

Triệu chứng: `curl http://erp.challenge.io.vn/.well-known/acme-challenge/test`
trả về **HTML của SPA** kèm header `x-powered-by: Express`. Nghĩa là request
challenge đang bị Express/SPA nuốt thay vì nginx trả file.

- **Có nginx**: thêm location ACME vào **cả block 80 và 443** (file mẫu đã có),
  đặt trước `location /`, rồi:

  ```bash
  sudo mkdir -p /var/www/html/.well-known/acme-challenge
  echo ok | sudo tee /var/www/html/.well-known/acme-challenge/test
  sudo nginx -t && sudo systemctl reload nginx
  curl -i http://erp.challenge.io.vn/.well-known/acme-challenge/test  # phải là "ok"
  ```

- **Dùng Cloudflare Tunnel**: HTTP-01 không đi tới nginx được. Dùng Cloudflare
  Origin Certificate (SSL/TLS → Origin Server) hoặc xin cert bằng DNS-01
  (`certbot --dns-cloudflare`), không dùng `--webroot`.

## 6. Cloudflare Tunnel

> **Tunnel trỏ thẳng `http://localhost:3000`:** không cần nginx, không cần
> certbot hay chứng chỉ trên VPS. Cloudflare lo TLS ở edge; `cloudflared` nối
> tới app bằng HTTP nội bộ. Đặt SSL/TLS mode = **Full** (không dùng Flexible).
> Chỉ dùng certbot khi bạn cần truy cập trực tiếp không qua Cloudflare.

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
- Nếu dùng chung với nginx: cho tunnel trỏ tới `http://127.0.0.1:80` (nginx),
  không trỏ thẳng `:3000`; hoặc bỏ nginx và trỏ thẳng `http://127.0.0.1:3000`.

```nginx vps

server {
    listen 80;
    listen [::]:80;
    server_name erp.challenge.io.vn;

    # certbot sẽ chèn khối listen 443 ssl + redirect 80 -> 443 vào file này.
    client_max_body_size 25m;

    # Gzip cho SPA
    gzip on;
    gzip_types text/plain text/css application/json application/javascript image/svg+xml;
    gzip_min_length 1024;

    # Webhook KiotViet: yêu cầu phản hồi nhanh (<5s) và giữ nguyên body thô
    # để backend kiểm chữ ký X-Hub-Signature (HMAC SHA-256).
    location /api/webhooks/kiotviet {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_read_timeout 15s;
    }

    root /opt/warehouse-oms/dist;
    index index.html;
    client_max_body_size 20m;

    # API -> backend :3000 (frontend gọi /api/... tương đối nên không cần sửa code)
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;            # WebSocket (socket.io)
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    # SPA fallback cho react-router
    location / {
        try_files $uri $uri/ /index.html;
    }
}

```
