/**
 * Làm mới dòng hàng + thanh toán của hóa đơn trong N ngày gần nhất.
 *
 * Chạy tại thư mục gốc dự án (nơi có .env):
 *   npm run kiotviet:refresh-details            # mặc định 3 ngày
 *   npm run kiotviet:refresh-details -- 30      # 30 ngày gần nhất
 *
 * Vì sao cần script này?
 *   API danh sách hóa đơn của KiotViet chỉ trả `invoiceDetails` và `payments`
 *   khi gửi includePayment=true. Các bản ghi được đồng bộ trước khi sửa lỗi
 *   không có thanh toán, nên "Cơ cấu thanh toán" trên dashboard bị trống.
 *   Script tải lại đúng khoảng ngày và ghi đè phần dòng hàng/thanh toán
 *   (không đụng tới cursor đồng bộ, không xóa hóa đơn).
 */
import "dotenv/config";
import { refreshRecentInvoiceDetails } from "../apps/api/src/modules/kiotviet/kiotviet.sync";
import { prisma } from "@challenge/database";

const days = Math.max(1, Math.min(365, Number(process.argv[2] || 3) || 3));

async function main() {
  console.log(`Làm mới dòng hàng/thanh toán cho ${days} ngày gần nhất...`);
  const result = await refreshRecentInvoiceDetails(days);
  if (result.skipped) {
    console.log("Bỏ qua: worker đang chạy refresh hoặc chưa cấu hình KiotViet.");
    return;
  }
  console.log(
    `Xong: fetched=${result.fetched} processed=${result.processed} failed=${result.failed}` +
      ("error" in result && result.error ? ` · lỗi: ${result.error}` : ""),
  );

  const since = new Date();
  since.setDate(since.getDate() - (days - 1));
  since.setHours(0, 0, 0, 0);
  const [invoices, payments] = await Promise.all([
    prisma.kv_invoices.count({ where: { purchaseDate: { gte: since }, isDeleted: false } }),
    prisma.kv_invoice_payments.count({
      where: { invoice: { purchaseDate: { gte: since }, isDeleted: false } },
    }),
  ]);
  console.log(`Kiểm tra lại: ${invoices.toLocaleString("vi-VN")} hóa đơn, ${payments.toLocaleString("vi-VN")} dòng thanh toán.`);
}

main()
  .catch(error => {
    console.error("Lỗi:", error?.message || error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
