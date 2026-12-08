import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { decimal, money, prisma } from "../packages/database/src/index";
import { recordAudit } from "../apps/api/src/common/audit";

/**
 * Vá giá vốn cho các dòng xuất NVL sản xuất đang có đơn giá 0 trong một tháng.
 *
 * Mặc định lấy giá từ product_prices.COST, sau đó fallback sổ kho / giá mua / tồn đầu kỳ.
 * Cập nhật:
 *  - inventorytransactiondetails.unitCost/totalValue
 *  - inventory_ledger.unitCost/totalValue
 *  - production_order_materials_v1 của lệnh sản xuất liên quan
 *
 * Chạy thử:
 *   npx tsx scripts/fix-zero-cost-material-exports.ts --month=2026-11
 *
 * Áp dụng:
 *   npx tsx scripts/fix-zero-cost-material-exports.ts --month=2026-11 --apply --yes
 */

type CliOptions = {
  month: string;
  apply: boolean;
  yes: boolean;
};

type CostInfo = {
  packagingId: number;
  productCost: number;
  ledgerCost: number;
  purchaseCost: number;
  openingCost: number;
};

type PlanLine = {
  transactionId: number;
  transactionCode: string;
  transactionDate: string;
  detailId: number;
  packagingId: number;
  sku: string;
  packagingName: string;
  unit: string;
  quantity: number;
  oldUnitCost: number;
  oldTotalValue: number;
  newUnitCost: number;
  newTotalValue: number;
  orderId: number | null;
  orderCode: string | null;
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
  apply: has("apply"),
  yes: has("yes"),
};

const usage = () => {
  console.log(`
Vá giá vốn các dòng xuất NVL sản xuất đang có đơn giá 0.

Chạy thử:
  npx tsx scripts/fix-zero-cost-material-exports.ts --month=2026-11

Áp dụng:
  npx tsx scripts/fix-zero-cost-material-exports.ts --month=2026-11 --apply --yes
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

async function loadCosts(packagingIds: number[]) {
  if (!packagingIds.length) return new Map<number, CostInfo>();
  const placeholders = packagingIds.map(() => "?").join(",");
  const rows = await prisma.$queryRawUnsafe<CostInfo[]>(
    `SELECT pp.id packagingId,
      COALESCE((SELECT price FROM product_prices WHERE packagingId=pp.id AND priceType='COST' AND isActive=1 ORDER BY id DESC LIMIT 1),0) productCost,
      COALESCE((SELECT unitCost FROM inventory_ledger WHERE packagingId=pp.id AND direction='IN' AND unitCost>0 ORDER BY occurredAt DESC, id DESC LIMIT 1),0) ledgerCost,
      COALESCE((SELECT unitPrice FROM purchase_document_details WHERE packagingId=pp.id ORDER BY id DESC LIMIT 1),0) purchaseCost,
      COALESCE((SELECT unitCost FROM opening_inventory_lines WHERE packagingId=pp.id AND unitCost>0 ORDER BY id DESC LIMIT 1),0) openingCost
    FROM productpackagings pp WHERE pp.id IN (${placeholders})`,
    ...packagingIds,
  );
  return new Map(
    rows.map(row => [
      Number(row.packagingId),
      {
        packagingId: Number(row.packagingId),
        productCost: Number(row.productCost || 0),
        ledgerCost: Number(row.ledgerCost || 0),
        purchaseCost: Number(row.purchaseCost || 0),
        openingCost: Number(row.openingCost || 0),
      },
    ]),
  );
}

const chooseCost = (cost: CostInfo | undefined) => {
  if (!cost) return 0;
  return (
    (cost.productCost > 0 ? cost.productCost : 0) ||
    (cost.ledgerCost > 0 ? cost.ledgerCost : 0) ||
    (cost.purchaseCost > 0 ? cost.purchaseCost : 0) ||
    (cost.openingCost > 0 ? cost.openingCost : 0)
  );
};

async function main() {
  if (has("help") || !options.month) {
    usage();
    process.exit(options.month ? 0 : 1);
  }
  const range = monthRange(options.month);

  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT it.id transactionId, it.code, it.transaction_date, it.reason, it.note, it.sourceModule,
       itd.id detailId, itd.packagingId, itd.productionOrderId, itd.batchNumber,
       pp.sku, pp.name packagingName, pp.unit,
       itd.quantity, itd.unitCost, itd.totalValue
     FROM inventorytransactions it
     JOIN inventorytransactiondetails itd ON itd.transactionId=it.id
     JOIN productpackagings pp ON pp.id=itd.packagingId
     WHERE it.type='EXPORT' AND it.documentStatus='POSTED' AND it.cancelledAt IS NULL
       AND it.transaction_date>=? AND it.transaction_date<?
       AND (it.reason LIKE 'Xuất NVL%' OR it.sourceModule='PRODUCTION_MATERIAL_V1')
       AND (itd.unitCost IS NULL OR itd.unitCost=0 OR itd.totalValue IS NULL OR itd.totalValue=0)
       AND itd.quantity > 0
     ORDER BY it.transaction_date, it.code, pp.sku`,
    range.start,
    range.next,
  );

  if (!rows.length) {
    console.log(`Không có dòng xuất NVL nào có giá vốn 0 trong ${range.label}.`);
    return;
  }

  const packagingIds = [...new Set(rows.map(row => Number(row.packagingId)))];
  const costs = await loadCosts(packagingIds);

  const plans: PlanLine[] = [];
  for (const row of rows) {
    const quantity = Number(row.quantity || 0);
    const newUnitCost = chooseCost(costs.get(Number(row.packagingId)));
    const orderCodeMatch = /LSX\d+/i.exec(`${row.note || ""} ${row.reason || ""}`);
    const orderCode = orderCodeMatch ? orderCodeMatch[0].toUpperCase() : null;
    const order = orderCode
      ? await prisma.productionorders.findUnique({ where: { code: orderCode }, select: { id: true, code: true } })
      : row.productionOrderId
        ? await prisma.productionorders.findUnique({ where: { id: Number(row.productionOrderId) }, select: { id: true, code: true } })
        : null;
    plans.push({
      transactionId: Number(row.transactionId),
      transactionCode: row.code || "",
      transactionDate: String(row.transaction_date || "").slice(0, 10),
      detailId: Number(row.detailId),
      packagingId: Number(row.packagingId),
      sku: row.sku || "",
      packagingName: row.packagingName || "",
      unit: row.unit || "kg",
      quantity,
      oldUnitCost: Number(row.unitCost || 0),
      oldTotalValue: Number(row.totalValue || 0),
      newUnitCost,
      newTotalValue: round2(quantity * newUnitCost),
      orderId: order?.id ?? null,
      orderCode: order?.code ?? orderCode,
    });
  }

  const skipped = plans.filter(line => line.newUnitCost <= 0);
  const applicable = plans.filter(line => line.newUnitCost > 0);

  console.log("\n=== VÁ GIÁ VỐN NVL XUẤT 0 ===");
  console.log(`Tháng: ${range.label}`);
  console.log(`Dòng cần vá: ${plans.length}`);
  console.log(`Có giá vốn: ${applicable.length}`);
  console.log(`Không tìm được giá: ${skipped.length}`);
  console.table(
    applicable.map(line => ({
      "Phiếu xuất": line.transactionCode,
      Ngày: line.transactionDate,
      Lệnh: line.orderCode || "",
      SKU: line.sku,
      "Tên NVL": line.packagingName,
      SL: line.quantity,
      "Giá cũ": line.oldUnitCost,
      "Giá mới": line.newUnitCost,
      "Thành tiền mới": line.newTotalValue,
    })),
  );
  if (skipped.length) {
    console.table(
      skipped.map(line => ({
        "Phiếu xuất": line.transactionCode,
        SKU: line.sku,
        "Tên NVL": line.packagingName,
        SL: line.quantity,
      })),
    );
    console.log("Các dòng trên không có giá cost/sổ kho/giá mua/tồn đầu kỳ để vá.");
  }

  if (!applicable.length) return;
  if (!options.apply) {
    console.log("\nĐây là chạy thử. Thêm --apply --yes để ghi dữ liệu.");
    return;
  }
  if (!options.yes && !(await ask("Xác nhận vá giá vốn các dòng trên? Gõ y để tiếp tục: "))) {
    console.log("Đã hủy.");
    return;
  }

  const backupDir = resolve(process.cwd(), "backups");
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = resolve(backupDir, `zero-material-cost-${options.month}-${stamp}.json`);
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

  const orderTotals = new Map<string, { orderId: number; orderCode: string; packagingId: number; quantity: number; totalValue: number; unit: string; sku: string }>();
  let updatedLines = 0;

  await prisma.$transaction(
    async (tx: any) => {
      for (const line of applicable) {
        await tx.inventorytransactiondetails.update({
          where: { id: line.detailId },
          data: {
            unitCost: decimal(line.newUnitCost),
            totalValue: money(line.newTotalValue),
          },
        });
        await tx.inventory_ledger.updateMany({
          where: {
            sourceType: "INVENTORY_DOCUMENT",
            sourceId: line.transactionId,
            sourceLineId: line.detailId,
            direction: "OUT",
            packagingId: line.packagingId,
          },
          data: {
            unitCost: decimal(line.newUnitCost),
            totalValue: money(line.newTotalValue),
          },
        });
        updatedLines += 1;

        if (line.orderId) {
          const key = `${line.orderId}:${line.packagingId}`;
          const current = orderTotals.get(key);
          if (current) {
            current.quantity += line.quantity;
            current.totalValue = round2(current.totalValue + line.newTotalValue);
          } else {
            orderTotals.set(key, {
              orderId: line.orderId,
              orderCode: line.orderCode || "",
              packagingId: line.packagingId,
              quantity: line.quantity,
              totalValue: line.newTotalValue,
              unit: line.unit,
              sku: line.sku,
            });
          }
        }
      }

      for (const item of orderTotals.values()) {
        const existing = await tx.production_order_materials_v1.findFirst({
          where: { orderId: item.orderId, packagingId: item.packagingId },
        });
        const unitCost = item.quantity > 0 ? item.totalValue / item.quantity : 0;
        if (existing) {
          await tx.production_order_materials_v1.update({
            where: { id: existing.id },
            data: {
              actualQuantity: decimal(item.quantity),
              unitCost: decimal(unitCost),
              totalValue: money(item.totalValue),
              unit: item.unit,
            },
          });
        } else {
          await tx.production_order_materials_v1.create({
            data: {
              orderId: item.orderId,
              packagingId: item.packagingId,
              plannedQuantity: decimal(0),
              actualQuantity: decimal(item.quantity),
              unitCost: decimal(unitCost),
              totalValue: money(item.totalValue),
              unit: item.unit,
            },
          });
        }
        await recordAudit(tx, {
          action: "Vá giá vốn NVL lệnh sản xuất",
          details: `${item.orderCode} · ${item.sku}`,
          entityType: "PRODUCTION_ORDER",
          entityId: item.orderId,
          entityCode: item.orderCode,
          changes: [
            {
              field: "materialValue",
              label: "Giá trị NVL",
              oldValue: 0,
              newValue: item.totalValue,
            },
            {
              field: "actualQuantity",
              label: "Số lượng NVL thực tế",
              oldValue: 0,
              newValue: item.quantity,
            },
          ],
        });
      }

      for (const transactionId of [...new Set(applicable.map(line => line.transactionId))]) {
        const lines = applicable.filter(line => line.transactionId === transactionId);
        await recordAudit(tx, {
          action: "Vá giá vốn phiếu xuất NVL",
          details: `${lines[0].transactionCode}: ${lines.length} dòng`,
          entityType: "INVENTORY_DOCUMENT",
          entityId: transactionId,
          entityCode: lines[0].transactionCode,
          changes: [
            {
              field: "totalValue",
              label: "Giá trị xuất NVL",
              oldValue: lines.reduce((sum, line) => sum + line.oldTotalValue, 0),
              newValue: lines.reduce((sum, line) => sum + line.newTotalValue, 0),
            },
          ],
        });
      }
    },
    { timeout: 60_000 },
  );

  console.log(`\nĐã vá ${updatedLines} dòng xuất NVL.`);
  console.log("Chạy lại báo cáo giá thành để kiểm tra.");
}

main()
  .catch(error => {
    console.error(`\nLỗi: ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
