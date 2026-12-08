import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { decimal, money, prisma } from "../packages/database/src/index";
import { recordAudit } from "../apps/api/src/common/audit";

/**
 * Sửa thuế VAT của phiếu mua hàng trong một tháng.
 *
 * Mặc định: đổi các dòng đang 8% về 0% và cập nhật lại tiền thuế, tổng tiền,
 * công nợ, phiếu chi/thanh toán liên quan.
 *
 * Chạy thử:
 *   npx tsx scripts/fix-purchase-vat.ts --month=2026-11
 *
 * Áp dụng:
 *   npx tsx scripts/fix-purchase-vat.ts --month=2026-11 --apply --yes
 *
 * Tùy chọn:
 *   --from=8 --to=0     Thuế suất nguồn/đích (mặc định 8 → 0)
 *   --status=ALL        ALL | POSTED | DRAFT (mặc định ALL)
 *   --apply --yes       Ghi dữ liệu thật
 */

type CliOptions = {
  month: string;
  fromRate: number;
  toRate: number;
  status: "ALL" | "POSTED" | "DRAFT";
  apply: boolean;
  yes: boolean;
};

type Plan = {
  doc: any;
  details: any[];
  payableCharge: any | null;
  payablePayments: any[];
  allocations: any[];
  vouchers: any[];
  supplierPayments: any[];
  lines: Array<{
    id: number;
    oldRate: number;
    newRate: number;
    lineAmount: number;
    oldTax: number;
    newTax: number;
  }>;
  oldTax: number;
  newTax: number;
  oldTotal: number;
  newTotal: number;
  oldPaid: number;
  newPaid: number;
  paymentReduction: number;
  oldPaymentStatus: string;
  newPaymentStatus: string;
};

const args = process.argv.slice(2);
const valueOf = (name: string) => {
  const prefix = `--${name}=`;
  const hit = args.find(arg => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
};
const has = (name: string) => args.includes(`--${name}`);
const round2 = (value: number) => Math.round(value * 100) / 100;

const options: CliOptions = {
  month: valueOf("month")?.trim() || "",
  fromRate: Number(valueOf("from") ?? 8),
  toRate: Number(valueOf("to") ?? 0),
  status: (valueOf("status")?.trim().toUpperCase() as CliOptions["status"]) || "ALL",
  apply: has("apply"),
  yes: has("yes"),
};

const usage = () => {
  console.log(`
Sửa VAT phiếu mua hàng theo tháng.

Chạy thử:
  npx tsx scripts/fix-purchase-vat.ts --month=2026-11

Áp dụng:
  npx tsx scripts/fix-purchase-vat.ts --month=2026-11 --apply --yes

Tùy chọn:
  --month=YYYY-MM     Tháng chứng từ (bắt buộc)
  --from=8            Thuế suất cần đổi (mặc định 8)
  --to=0              Thuế suất mới (mặc định 0)
  --status=ALL        ALL | POSTED | DRAFT
  --apply             Ghi dữ liệu thật
  --yes               Không hỏi xác nhận
`);
};

const monthRange = (month: string) => {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new Error("Tháng không hợp lệ. Định dạng đúng là YYYY-MM.");
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) throw new Error("Tháng không hợp lệ.");
  const pad = (value: number) => String(value).padStart(2, "0");
  const next = new Date(Date.UTC(year, monthNumber, 1));
  return {
    start: `${year}-${pad(monthNumber)}-01`,
    next: `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-01`,
    label: `T${pad(monthNumber)}.${year}`,
  };
};

const ask = async (message: string) => {
  if (!process.stdin.isTTY) return false;
  const readline = await import("node:readline/promises");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(message);
  rl.close();
  return /^(y|yes|c|co|có)$/i.test(answer.trim());
};

async function buildPlan(
  client: any,
  documentId: number,
  fromRate: number,
  toRate: number,
): Promise<Plan> {
  const doc = await client.purchase_documents.findUnique({
    where: { id: documentId },
    include: { purchase_document_details: true },
  });
  if (!doc) throw new Error(`Không tìm thấy phiếu mua #${documentId}`);

  const [payableCharge, payablePayments, allocations, supplierPayments] =
    await Promise.all([
      client.payable_transactions.findFirst({
        where: {
          sourceType: "PURCHASE",
          sourceId: documentId,
          entryType: "CHARGE",
          reversalOfId: null,
        },
      }),
      client.payable_transactions.findMany({
        where: {
          sourceType: "PURCHASE_PAYMENT",
          sourceId: documentId,
          entryType: "PAYMENT",
        },
        orderBy: { id: "asc" },
      }),
      client.payment_voucher_allocations.findMany({
        where: { purchaseDocumentId: documentId },
        orderBy: { amount: "desc" },
      }),
      client.supplier_payments.findMany({
        where: { purchaseDocumentId: documentId },
        orderBy: { id: "asc" },
      }),
    ]);

  const voucherIds = allocations.map((allocation: any) => allocation.paymentVoucherId);
  const vouchers = voucherIds.length
    ? await client.payment_vouchers.findMany({ where: { id: { in: voucherIds } } })
    : [];

  const lines = doc.purchase_document_details.map((line: any) => {
    const oldRate = Number(line.taxRate || 0);
    const newRate = Math.abs(oldRate - fromRate) < 0.0001 ? toRate : oldRate;
    const lineAmount = Number(line.lineAmount || 0);
    return {
      id: line.id,
      oldRate,
      newRate,
      lineAmount,
      oldTax: Number(line.taxAmount || 0),
      newTax: round2((lineAmount * newRate) / 100),
    };
  });

  const goodsAmount =
    Number(doc.goodsAmount || 0) ||
    round2(lines.reduce((sum: number, line: any) => sum + line.lineAmount, 0));
  const purchaseCost = Number(doc.purchaseCost || 0);
  const oldTax = Number(doc.taxAmount || 0);
  const newTax = round2(lines.reduce((sum: number, line: any) => sum + line.newTax, 0));
  const oldTotal = Number(doc.totalAmount || 0);
  const newTotal = round2(goodsAmount + newTax + purchaseCost);
  const oldPaid = Number(doc.paidAmount || 0);
  const newPaid =
    oldTotal > 0 && oldPaid >= oldTotal - 0.01
      ? newTotal
      : oldPaid > newTotal
        ? newTotal
        : oldPaid;
  const paymentReduction = round2(oldPaid - newPaid);
  const oldPaymentStatus = String(doc.paymentStatus || "UNPAID");
  const newPaymentStatus =
    newTotal <= 0
      ? "UNPAID"
      : newPaid >= newTotal - 0.01
        ? "PAID"
        : newPaid > 0
          ? "PARTIAL"
          : "UNPAID";

  return {
    doc,
    details: doc.purchase_document_details,
    payableCharge,
    payablePayments,
    allocations,
    vouchers,
    supplierPayments,
    lines,
    oldTax,
    newTax,
    oldTotal,
    newTotal,
    oldPaid,
    newPaid,
    paymentReduction,
    oldPaymentStatus,
    newPaymentStatus,
  };
}

async function loadDocumentIds(options: CliOptions, range: { start: string; next: string }) {
  const statusClause =
    options.status === "ALL"
      ? "pd.documentStatus IN ('DRAFT','POSTED')"
      : "pd.documentStatus=?";
  const params: any[] = [range.start, range.next];
  if (options.status !== "ALL") params.push(options.status);
  params.push(options.fromRate);
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT pd.id
     FROM purchase_documents pd
     JOIN purchase_document_details pdd ON pdd.documentId=pd.id
     WHERE pd.deletedAt IS NULL
       AND pd.documentDate>=? AND pd.documentDate<?
       AND ${statusClause}
     GROUP BY pd.id
     HAVING SUM(CASE WHEN pdd.taxRate=? THEN 1 ELSE 0 END) > 0
     ORDER BY pd.documentDate, pd.code`,
    ...params,
  );
  return rows.map(row => Number(row.id));
}

async function main() {
  if (has("help") || !options.month) {
    usage();
    process.exit(options.month ? 0 : 1);
  }
  if (!Number.isFinite(options.fromRate) || !Number.isFinite(options.toRate)) {
    throw new Error("Thuế suất không hợp lệ.");
  }
  if (options.fromRate < 0 || options.fromRate > 100 || options.toRate < 0 || options.toRate > 100) {
    throw new Error("Thuế suất phải nằm trong khoảng 0–100.");
  }
  if (!["ALL", "POSTED", "DRAFT"].includes(options.status)) {
    throw new Error("--status chỉ nhận ALL, POSTED hoặc DRAFT.");
  }

  const range = monthRange(options.month);
  const ids = await loadDocumentIds(options, range);
  if (!ids.length) {
    console.log(`Không có phiếu mua nào có VAT ${options.fromRate}% trong ${range.label}.`);
    return;
  }

  const plans: Plan[] = [];
  for (const id of ids) {
    plans.push(await buildPlan(prisma, id, options.fromRate, options.toRate));
  }

  console.log("\n=== SỬA VAT PHIẾU MUA HÀNG ===");
  console.log(`Tháng: ${range.label}`);
  console.log(`Đổi thuế suất: ${options.fromRate}% → ${options.toRate}%`);
  console.log(`Số phiếu: ${plans.length}`);
  console.log(
    `Tổng thuế giảm: ${plans.reduce((sum, plan) => sum + (plan.oldTax - plan.newTax), 0).toLocaleString("vi-VN")}`,
  );
  console.table(
    plans.map(plan => ({
      Code: plan.doc.code,
      Date: plan.doc.documentDate,
      Status: plan.doc.documentStatus,
      "Dòng đổi": plan.lines.filter(line => Math.abs(line.oldRate - options.fromRate) < 0.0001).length,
      "Thuế cũ": plan.oldTax,
      "Thuế mới": plan.newTax,
      "Tổng cũ": plan.oldTotal,
      "Tổng mới": plan.newTotal,
      "Đã trả cũ": plan.oldPaid,
      "Đã trả mới": plan.newPaid,
      "Giảm thanh toán": plan.paymentReduction,
      "Trạng thái mới": plan.newPaymentStatus,
    })),
  );

  if (!options.apply) {
    console.log("\nĐây là chạy thử. Thêm --apply --yes để ghi dữ liệu.");
    return;
  }
  if (!options.yes && !(await ask("Xác nhận sửa VAT các phiếu trên? Gõ y để tiếp tục: "))) {
    console.log("Đã hủy.");
    return;
  }

  const backupDir = resolve(process.cwd(), "backups");
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = resolve(backupDir, `purchase-vat-${options.month}-${stamp}.json`);
  writeFileSync(
    backupPath,
    JSON.stringify(
      { createdAt: new Date().toISOString(), options, plans },
      (_key, value) => (typeof value === "bigint" ? value.toString() : value),
      2,
    ),
    "utf8",
  );
  console.log(`\nĐã sao lưu: ${backupPath}`);

  let updated = 0;
  await prisma.$transaction(
    async (tx: any) => {
      for (const id of ids) {
        const locked = await tx.$queryRawUnsafe<any[]>(
          "SELECT id,version,documentStatus FROM purchase_documents WHERE id=? FOR UPDATE",
          id,
        );
        if (!locked[0]) throw new Error(`Không tìm thấy phiếu mua #${id}`);
        const plan = await buildPlan(tx, id, options.fromRate, options.toRate);

        for (const line of plan.lines) {
          if (
            Math.abs(line.oldRate - line.newRate) > 0.0001 ||
            Math.abs(line.oldTax - line.newTax) > 0.0001
          ) {
            await tx.purchase_document_details.update({
              where: { id: line.id },
              data: {
                taxRate: decimal(line.newRate),
                taxAmount: money(line.newTax),
              },
            });
          }
        }

        if (plan.doc.documentStatus === "POSTED") {
          if (!plan.payableCharge) {
            throw new Error(
              `Phiếu ${plan.doc.code}: không tìm thấy bút toán công nợ CHARGE; dừng để tránh lệch sổ.`,
            );
          }
          await tx.payable_transactions.update({
            where: { id: plan.payableCharge.id },
            data: { amount: money(plan.newTotal) },
          });
        }

        if (plan.paymentReduction > 0.005) {
          let remaining = plan.paymentReduction;

          const voucherReductions = new Map<string, number>();
          for (const allocation of plan.allocations) {
            if (remaining <= 0.005) break;
            const amount = Number(allocation.amount || 0);
            const cut = Math.min(amount, remaining);
            if (cut <= 0) continue;
            await tx.payment_voucher_allocations.update({
              where: { id: allocation.id },
              data: { amount: money(round2(amount - cut)) },
            });
            const key = String(allocation.paymentVoucherId);
            voucherReductions.set(key, (voucherReductions.get(key) ?? 0) + cut);
            remaining = round2(remaining - cut);
          }
          if (remaining > 0.005) {
            console.warn(
              `  ! ${plan.doc.code}: thiếu allocation cho ${remaining} giảm thanh toán; đã bỏ qua phần còn lại.`,
            );
          }
          for (const [voucherId, cut] of voucherReductions) {
            const voucher = plan.vouchers.find(
              (item: any) => String(item.id) === voucherId,
            );
            if (!voucher) {
              console.warn(
                `  ! ${plan.doc.code}: không tìm thấy phiếu chi #${voucherId}; bỏ qua điều chỉnh phiếu chi.`,
              );
              continue;
            }
            await tx.payment_vouchers.update({
              where: { id: voucher.id },
              data: { amount: money(round2(Number(voucher.amount || 0) - cut)) },
            });
          }

          let remainingPayment = plan.paymentReduction;
          if (!plan.payablePayments.length) {
            console.warn(
              `  ! ${plan.doc.code}: không có bút toán công nợ thanh toán; bỏ qua điều chỉnh công nợ.`,
            );
          }
          for (const payment of plan.payablePayments) {
            if (remainingPayment <= 0.005) break;
            const amount = Number(payment.amount || 0);
            const cut = Math.min(Math.abs(amount), remainingPayment);
            if (cut <= 0) continue;
            await tx.payable_transactions.update({
              where: { id: payment.id },
              data: { amount: money(round2(amount + cut)) },
            });
            remainingPayment = round2(remainingPayment - cut);
          }
          if (remainingPayment > 0.005 && plan.payablePayments.length) {
            console.warn(
              `  ! ${plan.doc.code}: chưa phân bổ hết giảm công nợ thanh toán (còn ${remainingPayment}).`,
            );
          }

          let remainingSupplier = plan.paymentReduction;
          if (!plan.supplierPayments.length) {
            console.warn(
              `  ! ${plan.doc.code}: không có thanh toán nhà cung cấp; bỏ qua điều chỉnh.`,
            );
          }
          for (const payment of plan.supplierPayments) {
            if (remainingSupplier <= 0.005) break;
            const amount = Number(payment.amount || 0);
            const cut = Math.min(amount, remainingSupplier);
            if (cut <= 0) continue;
            await tx.supplier_payments.update({
              where: { id: payment.id },
              data: { amount: money(round2(amount - cut)) },
            });
            remainingSupplier = round2(remainingSupplier - cut);
          }
          if (remainingSupplier > 0.005 && plan.supplierPayments.length) {
            console.warn(
              `  ! ${plan.doc.code}: chưa phân bổ hết giảm thanh toán nhà cung cấp (còn ${remainingSupplier}).`,
            );
          }
        }

        await tx.purchase_documents.update({
          where: { id },
          data: {
            taxAmount: money(plan.newTax),
            totalAmount: money(plan.newTotal),
            paidAmount: money(plan.newPaid),
            paymentStatus: plan.newPaymentStatus,
            version: { increment: 1 },
            updatedAt: new Date().toISOString(),
          },
        });

        await recordAudit(tx, {
          action: "Sửa VAT phiếu mua",
          details: `${plan.doc.code}: ${options.fromRate}% → ${options.toRate}%`,
          entityType: "PURCHASE_DOCUMENT",
          entityId: id,
          entityCode: plan.doc.code,
          changes: [
            {
              field: "taxAmount",
              label: "Tiền thuế",
              oldValue: plan.oldTax,
              newValue: plan.newTax,
            },
            {
              field: "totalAmount",
              label: "Tổng tiền",
              oldValue: plan.oldTotal,
              newValue: plan.newTotal,
            },
            {
              field: "paidAmount",
              label: "Đã trả",
              oldValue: plan.oldPaid,
              newValue: plan.newPaid,
            },
            {
              field: "paymentStatus",
              label: "Trạng thái thanh toán",
              oldValue: plan.oldPaymentStatus,
              newValue: plan.newPaymentStatus,
            },
            {
              field: "taxRate",
              label: "Thuế suất",
              oldValue: `${options.fromRate}%`,
              newValue: `${options.toRate}%`,
            },
          ],
        });
        updated += 1;
      }
    },
    { timeout: 120_000 },
  );

  console.log(`\nĐã cập nhật ${updated} phiếu mua.`);
  console.log("Mở lại phiếu mua / công nợ / phiếu chi để kiểm tra.");
}

main()
  .catch(error => {
    console.error(`\nLỗi: ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
