# Inventory Lifecycle V1

## Phạm vi

Inventory V1 chuẩn hóa nhập/xuất kho thủ công và kiểm kê theo kho trên API `/api/v1`, song song với API legacy theo strangler pattern.

### Chứng từ kho thủ công

- Trạng thái: `DRAFT → POSTED → CANCELLED`.
- Chỉ chứng từ có `sourceModule = MANUAL_V1` được sửa, ghi sổ hoặc hủy qua API chứng từ thủ công.
- `DRAFT` không ảnh hưởng tồn kho hoặc ledger.
- `POSTED` khóa chứng từ và từng balance `(packagingId, warehouseId)`, kiểm tra tồn khi xuất, cập nhật projection và tạo immutable ledger trong cùng transaction.
- `CANCELLED` không sửa ledger gốc. Hệ thống tạo chứng từ đảo `REVERSAL_V1`, detail đảo, reversal ledger và cập nhật projection trong cùng transaction.
- Optimistic concurrency dùng trường `version`; version cũ trả `409 VERSION_CONFLICT`.

### Kiểm kê theo kho

- Trạng thái: `DRAFT → COMPLETED → CANCELLED`.
- Mỗi phiếu thuộc đúng một warehouse và lưu snapshot tồn sổ tại **cuối ngày kiểm kê** (`GET /inventory/balances?warehouseId=&date=YYYY-MM-DD`), không dùng tồn hiện tại.
- Sửa phiếu nháp luôn chụp lại snapshot theo ngày/kho đã chọn để sửa được dữ liệu cũ bị lấy sai ngày.
- Khi chốt, hệ thống khóa balance và so với snapshot tại ngày kiểm kê. Bất kỳ thay đổi nào trả `409 BOOK_STOCK_CHANGED` và toàn bộ transaction rollback.
- Chênh lệch tăng/giảm tạo các chứng từ điều chỉnh nhập/xuất riêng với `sourceModule = STOCKTAKE_V1`, detail, ledger và document links.
- Hủy lưu (`unpost`) hoàn nguyên đúng net ảnh hưởng của phiếu, xóa ledger kiểm kê và xóa các chứng từ điều chỉnh tự sinh, tránh còn sót phiếu xuất/nhập.
- Hủy kiểm kê hoàn nguyên net, xóa ledger kiểm kê và dọn chứng từ điều chỉnh; trạng thái cuối là `CANCELLED`.

### Reconciliation

- `productwarehouses` tiếp tục là projection số dư phục vụ vận hành.
- `inventory_ledger` là movement ledger bất biến.
- `inventory_ledger_opening_balances` lưu baseline theo hàng–kho để đối soát dữ liệu legacy mà không ghi trùng movement Purchase/Sales hiện có.
- Công thức đối soát: `opening balance + net ledger = productwarehouses.stock_quantity`.

## API

- `GET/POST /api/v1/inventory/documents`
- `GET/PUT /api/v1/inventory/documents/:id`
- `POST /api/v1/inventory/documents/:id/post`
- `POST /api/v1/inventory/documents/:id/cancel`
- `GET /api/v1/inventory/balances?warehouseId=&date=YYYY-MM-DD`
- `GET /api/v1/inventory/reconciliation`
- `GET/POST /api/v1/inventory/stocktakes`
- `GET/PUT /api/v1/inventory/stocktakes/:id`
- `POST /api/v1/inventory/stocktakes/:id/complete`
- `POST /api/v1/inventory/stocktakes/:id/cancel` — body `{ version, reason, force? }`
- `POST /api/v1/inventory/stocktakes/:id/unpost` — body `{ version, force? }`

## Quyền

- `inventory.view`
- `inventory.manage`
- `inventory.post`
- `inventory.cancel`
- `inventory.stocktake`

Ba quyền lifecycle mới được cấp mặc định cho `ADMIN` và `W_MANAGER` trong migration `007_inventory_lifecycle`.

## UI

- Trang Nhập/Xuất kho có các tab Chứng từ, Tồn theo kho và Đối soát ledger.
- Trang Kiểm kê bắt buộc chọn kho, nạp snapshot theo kho **và ngày kiểm kê**, hỗ trợ lưu/sửa nháp, chốt và hủy lưu.
- Frontend dùng TanStack Query và helper `apiV1`, bao gồm refresh-token rotation hiện có.

## Khôi phục tồn kho trước kiểm kê

Khi một phiếu kiểm kê đã chốt bị sai, dùng script vận hành để hoàn nguyên đúng phần net ảnh hưởng, xóa ledger kiểm kê và xóa chứng từ điều chỉnh tự sinh (kể cả phiếu mồ côi không còn link):

```bash
# Xem danh sách phiếu (lọc theo tháng nếu cần)
npx tsx scripts/restore-stocktake.ts --list
npx tsx scripts/restore-stocktake.ts --list --month=2026-11

# Chạy thử, không sửa dữ liệu
npx tsx scripts/restore-stocktake.ts --code=KK00001
npx tsx scripts/restore-stocktake.ts --month=2026-11

# Áp dụng thật (tự sao lưu vào backups/, dọn phiếu mồ côi, tính lại tồn theo sổ kho)
npx tsx scripts/restore-stocktake.ts --month=2026-11 --apply --yes --clean-orphans --recalc

# Nếu hàng đã bị dùng sau kiểm kê và chấp nhận tồn âm
npx tsx scripts/restore-stocktake.ts --month=2026-11 --apply --yes --force --clean-orphans --recalc

# Xóa hẳn các phiếu kiểm kê nháp của tháng
npx tsx scripts/restore-stocktake.ts --month=2026-11 --drafts-only --purge-drafts --apply --yes
```

Mặc định script giữ trạng thái hủy nếu phiếu đã `CANCELLED`, còn phiếu `COMPLETED` được đưa về `DRAFT`; dùng `--status=draft|cancelled` để ép trạng thái.

Trên giao diện, các thao tác này nằm trong **DevTools → Kiểm kê kho** (và vẫn hiện trong tab **Script** ở nhóm cùng tên):

- `Khôi phục kiểm kê (xem trước)` — chạy thử theo `month`, `code` hoặc `id`.
- `Khôi phục kiểm kê (áp dụng)` — hoàn nguyên, dọn phiếu điều chỉnh/mồ côi, tính lại tồn.
- `Khôi phục kiểm kê (cưỡng bức)` — như trên nhưng cho phép tồn âm.
- `Xóa phiếu kiểm kê nháp theo tháng` — dọn các phiếu `DRAFT` sau khi đã khôi phục.

Các script khác được nhóm theo mục đích: **Tồn kho & công nợ**, **Sản xuất**, **Dọn dẹp dữ liệu** và **Hệ thống**.

## Dọn dòng tồn kho 0 sai kho

Khi một mã hàng hiện trong báo cáo tồn kho của kho không phải kho mặc định (ví dụ nguyên vật liệu `FP006` — Hương R1006 nằm trong Kho thành phẩm với tồn 0), dùng script dọn dòng tồn 0:

```bash
# Chạy thử theo mã hàng
npx tsx scripts/cleanup-warehouse-balances.ts --sku=FP006

# Chạy thử theo kho (ID hoặc tên) + nhóm hàng
npx tsx scripts/cleanup-warehouse-balances.ts --warehouse=1 --category=MATERIAL
# --warehouse cũng nhận tên kho: --warehouse="Kho thành phẩm"

# Áp dụng thật (tự sao lưu vào backups/)
npx tsx scripts/cleanup-warehouse-balances.ts --sku=FP006 --warehouse=1 --apply --yes
```

Script chỉ xóa khi đồng thời: tồn hiện tại bằng 0, không có bút toán sổ kho, không có tồn đầu kỳ, và kho đó không phải kho mặc định của sản phẩm/quy cách. Trên DevTools, dùng nhóm **Tồn kho & công nợ** → `Dọn dòng tồn 0 sai kho (xem trước)` rồi `(áp dụng)`.

## Verification ngày 29/08/2026

Đã đạt:

- Migration `007_inventory_lifecycle` đã áp dụng và có marker trong `schema_migrations`.
- Live schema có đủ lifecycle columns, `inventory_ledger_opening_balances`, `stocktake_document_links_v1`, foreign key/index warehouse và permission grants cho `ADMIN`/`W_MANAGER`.
- Prisma schema validation và Prisma Client generation 6.19.2 đạt exit code `0`.
- TypeScript frontend/root, `@challenge/api`, `@challenge/contracts` và `@challenge/database` đạt exit code `0`.
- Production build đạt exit code `0`: Vite transform 2.821 modules và tạo `dist/index.html` trong 10,79 giây.
- Bundle còn cảnh báo kích thước chunk lớn hơn 500 kB; đây là tối ưu hiệu năng tiếp theo, không phải build error.

Integration test đã chạy qua HTTP API thật và cleanup thành công:

- Import `DRAFT → POSTED → CANCELLED`; duplicate post/cancel trả `409`; tồn trở về baseline.
- Export vượt tồn trả `409 NEGATIVE_STOCK`.
- Export hợp lệ post/cancel và tồn trở về baseline.
- Kiểm kê stale snapshot trả `409 BOOK_STOCK_CHANGED`.
- Update kiểm kê trong cùng warehouse giữ nguyên snapshot ban đầu.
- Kiểm kê có cả chênh lệch tăng/giảm tạo hai adjustment documents, ledger và links.
- Hủy kiểm kê tạo hai reversal documents, reversal ledger/links và phục hồi cả hai balance.
- Duplicate stocktake cancel trả `409`.
- Reconciliation của hai balance được kiểm thử có difference bằng `0`.
- Dữ liệu chứng từ, ledger, audit log và refresh token kiểm thử đã được cleanup.
- Port API `3000` được dừng sau verification; MariaDB tại `3306` tiếp tục hoạt động.

## Ngoài phạm vi

Chuyển kho hai bước `DRAFT → IN_TRANSIT → RECEIVED/CANCELLED` được giữ cho vertical slice tiếp theo.