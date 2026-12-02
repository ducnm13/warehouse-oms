# KiotViet FnB — Tích hợp 26 phân hệ

Tài liệu vận hành module `apps/api/src/modules/kiotviet` và workspace `/kiotviet`.

## 1. Kiến trúc

```
apps/api/src/modules/kiotviet/
├── kiotviet.client.ts     # facade tương thích ngược (config, client)
├── kiotviet.sdk.ts        # OAuth2, HTTP client, metadata 26 phân hệ, CRUD/bulk, QR, webhook
├── kiotviet.normalize.ts  # chuẩn hóa PascalCase (webhook) & camelCase (REST)
├── kiotviet.resources.ts  # handler upsert/markDeleted cho từng bảng kv_*
├── kiotviet.query.ts      # metadata truy vấn danh sách/chi tiết
├── kiotviet.sync.ts       # sync engine: cursor, log, full/incremental, chống chạy trùng
├── kiotviet.worker.ts     # polling dự phòng: transaction 30s, master 15 phút
├── kiotviet.events.ts     # router sự kiện webhook
├── kiotviet.webhook.ts    # endpoint /api/webhooks/kiotviet + HMAC
├── kiotviet.controller.ts # API nội bộ, CRUD 2 chiều, QR, webhook
└── kiotviet.routes.ts     # khai báo route /api/v1/kiotviet
```

Frontend: `src/pages/KiotVietWorkspace.tsx` (6 tab) và
`src/components/kiotviet/KiotVietResourceBrowser.tsx` (bảng, lọc, form 2 chiều).
Bảng dữ liệu tự tra cứu tên cho các cột id (`productId` → tên hàng, `branchId` →
chi nhánh, `categoryId` → nhóm hàng…) nên không hiển thị id thô. Chi tiết hóa đơn
có chế độ **phiếu tính tiền** (bill 80mm) kèm nút in.

## 2. Cấu hình

```env
KIOTVIET_CLIENT_ID=...
KIOTVIET_CLIENT_SECRET=...
KIOTVIET_RETAILER=baominhcoffee
KIOTVIET_WEBHOOK_SECRET=...        # dùng để xác thực X-Hub-Signature
KIOTVIET_SYNC_ENABLED=true
KIOTVIET_SYNC_INTERVAL_SECONDS=30  # chu kỳ transaction
KIOTVIET_MASTER_SYNC_MINUTES=15    # chu kỳ master
KIOTVIET_MAX_PAGES=1000
```

- OAuth2: `POST https://api.fnb.kiotviet.vn/identity/connect/token`
  (`grant_type=client_credentials`, `scope=PublicApi.Access.FNB`).
- Base URL: `https://publicfnb.kiotapi.com`, header `Retailer` + `Authorization: Bearer`.
- Token cache trong RAM 24h, tự refresh trước 5 phút; retry 429/5xx.

## 3. Trạng thái 26 phân hệ

Metadata duy nhất nằm ở `KIOTVIET_RESOURCES` (`kiotviet.sdk.ts`). Mỗi phân hệ có
`supported` (endpoint đã mở trên tenant) và `webhook` (nhận dữ liệu qua webhook).

| Nhóm | Phân hệ đang gọi REST | Phân hệ chỉ nhận webhook / chưa mở |
| --- | --- | --- |
| Danh mục | branches, users, categories, products, productInventories, customers | bankAccounts, saleChannels, locations, settings, trademarks, productAttributes, pricebooks, pricebookDetails, customerGroups, suppliers |
| Giao dịch | invoices | orders, returns, purchaseOrders, transfers |
| Tài chính / Marketing | — | surcharges, cashflows, coupons, vouchers, qrTransactions |

> 18 phân hệ còn lại trả `404` trên Public FnB API của tenant hiện tại. Chúng vẫn
> có bảng `kv_*`, handler webhook và màn hình danh sách; khi KiotViet mở endpoint
> chỉ cần đổi `supported: false` → `true` trong metadata.

### 3.1. Nhập hàng & Chuyển hàng

Tài liệu `purchaseorders` / `transfers` của KiotViet là **Retail API**
(`https://public.kiotapi.com`), không phải FnB API. Đã kiểm tra tenant hiện tại
ngày 02/12/2026: `GET /purchaseorders` và `GET /transfers` trên
`https://publicfnb.kiotapi.com` đều trả `404`, nên hai phân hệ vẫn để
`supported: false` và không đưa vào lịch polling (tránh log 404 mỗi chu kỳ).

Schema và normalize đã map sẵn theo tài liệu để dùng được ngay khi endpoint mở
hoặc khi có dữ liệu qua webhook/nhập tay:

- `kv_purchase_orders`: `purchaseDate` → `orderDate`, `supplierCode`,
  `partnerType`, `purchaseById/purchaseName`, `discountRatio`, `totalTax`.
- `kv_purchase_order_items`: `serialNumbers`, `productBatchExpire`
  (`batchId/batchName/batchExpireDate`), tổng `purchaseOrderDetailTaxes` → `taxAmount`.
- `kv_purchase_order_payments`: khối `payments` (method, status, transDate → `paidDate`).
- `kv_transfers`: `transferredDate`, `receivedDate`, `createdBy`,
  `noteBySource`, `noteByDestination`.
- `kv_transfer_items`: `sendQuantity`, `receiveQuantity`, `sendPrice`,
  `receivePrice`, `totalTransfer`, `totalReceive`.

Khi KiotViet mở endpoint: đổi `supported: true` trong `KIOTVIET_RESOURCES` và
thêm `purchaseOrders`, `transfers` vào `KIOTVIET_SYNC_GROUPS.transaction`.
`GET /api/v1/kiotviet/{resource}` đã tự nạp dòng hàng và thanh toán cho drawer
chi tiết.

Mọi bảng có `rawData` (JSON gốc), `isDeleted` (xử lý sự kiện `.delete`) và
`syncedAt`. Lịch sử đồng bộ lưu ở `kv_sync_logs`, con trỏ ở `kv_sync_cursors`.

## 4. Đồng bộ

- Worker polling dự phòng chạy khi `KIOTVIET_SYNC_ENABLED=true`:
  - `transaction` (hóa đơn): mỗi 30 giây.
  - `master` (chi nhánh, người dùng, nhóm hàng, hàng hóa, khách hàng): mỗi 15 phút.
- Lần đầu chưa có cursor sẽ tải toàn bộ lịch sử (`lastModifiedFrom=2000-01-01`).
- Dữ liệu được xử lý **theo từng trang** (100 bản ghi/trang) và upsert ngay, nên
  tiến độ hiển thị dần và không giữ toàn bộ 50k+ bản ghi trong RAM. Log đồng bộ
  cập nhật số bản ghi đã tải mỗi 5 trang.
- Phân trang luôn gửi kèm `orderBy` + `orderDirection=Asc` (metadata từng phân hệ:
  `id`, riêng `categories` dùng `categoryId`). Nếu không chỉ định, API KiotViet trả
  trang đầu theo thứ tự giảm dần khiến `currentItem` bị trùng/thiếu bản ghi.
- Một lượt đồng bộ bị chặn trên bởi `KIOTVIET_MAX_PAGES` (mặc định 1000 trang ≈
  100.000 bản ghi). Nếu chạm giới hạn khi vẫn còn dữ liệu, log/cursor được đánh
  dấu `PARTIAL` kèm thông báo, không báo nhầm là đã tải đủ.
- Nút **Đồng bộ toàn bộ** chạy incremental; nút **Tải lại lịch sử** bỏ qua cursor.
  Tải lại lịch sử chạy nền (HTTP `202`) vì tenant hiện có ~50k khách hàng; theo dõi
  tiến độ ở bảng *Trạng thái từng phân hệ*.
- **Backfill hóa đơn theo tháng** (tab *Sổ quỹ & Cấu hình Sync*): tải lịch sử hóa đơn
  theo từng tháng bằng `fromPurchaseDate`/`toPurchaseDate`, chạy nền tuần tự và tự bỏ
  qua tháng đã `SUCCESS`. Mỗi tháng là một log riêng (`backfill:invoices:YYYY-MM`),
  không đụng tới cursor polling. Nếu server restart giữa chừng, tháng đang dở được
  đánh dấu `ERROR` và sẽ được chạy lại ở lần tiếp theo. Với tenant ~950k hóa đơn, mỗi
  tháng ~50k bản ghi mất khoảng 15–20 phút; toàn bộ lịch sử có thể mất vài giờ, nên
  chạy qua đêm trên môi trường production (PM2 giữ tiến trình).
- Chống chạy trùng: mỗi phân hệ chỉ có một tiến trình tại một thời điểm. Khi server
  khởi động, mọi log `RUNNING` còn sót lại (không thể sống sót qua restart) được
  đánh dấu `ERROR` để không hiển thị tiến trình "treo".

API:

| Method | Đường dẫn | Mô tả |
| --- | --- | --- |
| GET | `/api/v1/kiotviet/resources` | Metadata 26 phân hệ |
| GET | `/api/v1/kiotviet/sync-overview` | Cursor + 30 log gần nhất |
| POST | `/api/v1/kiotviet/sync-now` | `{ full?: boolean, fromDate?, toDate?, branchIds? }` |
| POST | `/api/v1/kiotviet/sync-resource/:resource` | Đồng bộ một phân hệ |
| POST | `/api/v1/kiotviet/backfill` | `{ fromMonth?, toMonth?, force? }` — backfill hóa đơn theo tháng (202) |
| GET | `/api/v1/kiotviet/backfill-status` | `?fromMonth=&toMonth=` — tiến độ backfill + số hóa đơn trong DB |
| GET | `/api/v1/kiotviet/:resource` | Danh sách (lọc chi nhánh/ngày/trạng thái/tìm kiếm) |
| GET | `/api/v1/kiotviet/:resource/:id` | Chi tiết (hóa đơn kèm items/payments) |
| POST/PUT/DELETE | `/api/v1/kiotviet/:resource[/:id]` | Ghi 2 chiều sang KiotViet |

## 5. Webhook

- Endpoint duy nhất: `POST /api/webhooks/kiotviet` (health-check bằng `GET`).
  Alias cũ `POST /api/webhooks/kiotviet/invoice` vẫn hoạt động.
- Xác thực `X-Hub-Signature` = HMAC-SHA256(raw body, secret); chấp nhận secret
  dạng raw UTF-8 hoặc Base64, digest hex hoặc Base64.
- Trả `200` ngay, xử lý nền tuần tự để giữ thứ tự create/update/delete.
- Sự kiện: `customer/product/order/invoice/category/branch/pricebook/pricebookdetail`
  `.update|.delete`, `stock.update`, `payment.qr.update`.
- Đăng ký/hủy qua API nội bộ (`/api/v1/kiotviet/webhooks`) hoặc portal KiotViet.
  URL production: `https://erp.challenge.io.vn/api/webhooks/kiotviet`.

## 6. Deploy `erp.challenge.io.vn`

1. Backup DB trước khi chạy migration:
   ```bash
   npm run db:dump
   ```
2. Cập nhật `.env` production (đặc biệt `DATABASE_URL`, `JWT_SECRET`,
   `KIOTVIET_*`, `KIOTVIET_WEBHOOK_SECRET`).
3. Build & chạy:
   ```bash
   npm ci
   npm run prisma:generate
   npm run build
   pm2 start ecosystem.config.cjs
   pm2 save
   ```
   `ecosystem.config.cjs` chạy 1 instance (fork) vì worker polling và token cache
   nằm trong RAM; không dùng cluster.
4. Nginx: dùng `nginx-erp.conf.example`, trỏ `server_name erp.challenge.io.vn`,
   proxy `/api/webhooks/kiotviet` trước các location khác và **không** buffer body
   webhook.
5. Migration `048`–`051` được runner nội bộ áp dụng khi server khởi động. Kiểm tra:
   ```sql
   SELECT id FROM schema_migrations WHERE id LIKE '%kiotviet%';
   ```
6. Đăng ký webhook trên KiotViet trỏ tới URL production, chọn 16 sự kiện.

## 7. Kiểm thử nhanh

Lấy JWT hợp lệ (đăng nhập ERP) rồi kiểm tra các endpoint chính:

```bash
# Metadata 26 phân hệ + trạng thái đồng bộ
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/v1/kiotviet/resources
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/v1/kiotviet/sync-overview

# Danh sách / chi tiết (hóa đơn trả kèm items + payments)
curl -H "Authorization: Bearer $TOKEN" "http://localhost:3000/api/v1/kiotviet/products?pageSize=3"
curl -H "Authorization: Bearer $TOKEN" "http://localhost:3000/api/v1/kiotviet/invoices?status=1&pageSize=3"

# Tải lại lịch sử một phân hệ (chạy nền, trả 202)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"full":true}' http://localhost:3000/api/v1/kiotviet/sync-resource/customers
```

Webhook health-check và chữ ký:

```bash
curl http://localhost:3000/api/webhooks/kiotviet
# POST kèm X-Hub-Signature = HMAC-SHA256(raw body, KIOTVIET_WEBHOOK_SECRET)
```

## 8. Lưu ý

- `kv_invoices.id` và `kv_invoice_items.id` là `BIGINT`; API đã có JSON replacer
  chuyển BigInt sang chuỗi.
- Endpoint QR (`/qr/generate`, `/qr/transactions/:id`) trả `404` trên tenant hiện
  tại. UI hiển thị dữ liệu QR nhận qua webhook và báo lỗi thân thiện khi sinh mã.
- Dashboard chỉ tính hóa đơn `status=1` và bỏ bản ghi `isDeleted=true`.
- Không commit `notes.txt`, `.history/`, `.env`.

## 9. Phân quyền xem KiotViet

Module KiotViet chỉ yêu cầu quyền `kiotviet.view`, không còn bắt buộc vai trò
cấp quản trị. Migration `051_kiotviet_view_role` tạo vai trò hệ thống
**KIOTVIET_VIEW** ("Xem KiotViet") chỉ gắn đúng quyền xem.

Cách cấp cho một tài khoản đang có vai trò khác:

1. Vào **Người dùng** → sửa tài khoản.
2. Tick thêm **Xem KiotViet** bên cạnh vai trò chính (hệ thống lưu nhiều vai
   trò trong `user_roles`).
3. Đăng xuất/đăng nhập lại để nhận danh sách quyền mới.

Vai trò này **không** có `kiotviet.manage`, nên không bấm được đồng bộ, sửa
hoặc xóa dữ liệu KiotViet.

## 10. "Cơ cấu thanh toán" trống

API danh sách hóa đơn của KiotViet chỉ trả `invoiceDetails` và `payments` khi
gửi `includePayment=true`. Worker và backfill đã được sửa để luôn gửi tham số
này, nhưng các hóa đơn đồng bộ **trước** bản sửa vẫn thiếu thanh toán.

Khi server khởi động, job `refresh:invoices:details` tự tải lại 3 ngày gần
nhất. Muốn bổ sung thêm lịch sử:

```bash
npm run kiotviet:refresh-details -- 30   # 30 ngày gần nhất
```

Hoặc chạy backfill lại từng tháng trong **Không gian KiotViet → Sổ quỹ &
Cấu hình Sync → Backfill** (bật "chạy lại/thay thế" nếu tháng đã SUCCESS).

Kiểm tra nhanh dữ liệu thanh toán:

```sql
SELECT DATE(i.purchaseDate) AS ngay, p.paymentMethod,
       COUNT(*) AS so_dong, SUM(p.amount) AS so_tien
FROM kv_invoice_payments p
JOIN kv_invoices i ON i.id = p.invoiceId
WHERE i.purchaseDate >= CURDATE() - INTERVAL 7 DAY
GROUP BY DATE(i.purchaseDate), p.paymentMethod
ORDER BY ngay DESC;
```
