import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prisma } from "../packages/database/src/index";
import { recordAudit } from "../apps/api/src/common/audit";

/**
 * Dọn các dòng tồn kho 0 bị tạo sai kho.
 *
 * Ví dụ: nguyên vật liệu "Hương R1006" (FP006) có dòng 0 trong "Kho thành phẩm"
 * dù kho mặc định của nó là "Kho nguyên liệu". Dòng 0 này làm mã hàng xuất hiện
 * trong báo cáo tồn kho thành phẩm.
 *
 * Script chỉ xóa khi thỏa TẤT CẢ:
 *  - tồn kho hiện tại = 0;
 *  - không có bút toán sổ kho nào cho cặp hàng hóa/kho;
 *  - không có tồn đầu kỳ khác 0;
 *  - kho đó không phải kho mặc định của sản phẩm/quy cách.
 *
 * Chạy thử:
 *   npx tsx scripts/cleanup-warehouse-balances.ts --sku=FP006
 *   npx tsx scripts/cleanup-warehouse-balances.ts --warehouse=1 --category=MATERIAL
 *
 * Áp dụng:
 *   npx tsx scripts/cleanup-warehouse-balances.ts --sku=FP006 --warehouse=1 --apply --yes
 */

type CliOptions = {
  sku?: string;
  warehouse?: string;
  category?: string;
  apply: boolean;
  yes: boolean;
  force: boolean;
};

const args = process.argv.slice(2);
const valueOf = (name: string) => {
  const prefix = `--${name}=`;
  const hit = args.find(arg => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
};
const has = (name: string) => args.includes(`--${name}`);

const options: CliOptions = {
  sku: valueOf("sku")?.trim() || undefined,
  warehouse: valueOf("warehouse")?.trim() || undefined,
  category: valueOf("category")?.trim().toUpperCase() || undefined,
  apply: has("apply"),
  yes: has("yes"),
  force: has("force"),
};

const EPSILON = 0.0001;
const nearZero = (value: number) => Math.abs(value) < EPSILON;

type Candidate = {
  packagingId: number;
  warehouseId: number;
  sku: string;
  productName: string;
  packagingName: string;
  category: string;
  unit: string;
  warehouseName: string;
  stock: number;
  ledgerEntries: number;
  openingQuantity: number;
  openingDocumentLines: number;
  defaultWarehouseId: number | null;
  packagingWarehouseId: number | null;
  deletable: boolean;
  reason: string;
};

const main = async () => {
  let warehouse: { id: number; name: string } | null = null;
  if (options.warehouse) {
    if (/^\d+$/.test(options.warehouse)) {
      warehouse = await prisma.warehouses.findUnique({ where: { id: Number(options.warehouse) } });
    } else {
      const matches = await prisma.warehouses.findMany({
        where: { name: { contains: options.warehouse } },
        orderBy: { id: "asc" },
      });
      if (matches.length > 1) {
        console.error(`Tên kho "${options.warehouse}" khớp nhiều kho, dùng ID thay vì tên:`);
        for (const item of matches) console.error(`  #${item.id} ${item.name}`);
        process.exit(1);
      }
      warehouse = matches[0] ?? null;
    }
    if (!warehouse) {
      console.error(`Không tìm thấy kho "${options.warehouse}"`);
      process.exit(1);
    }
  }
  const warehouseId = warehouse?.id;

  const where: any = {};
  if (warehouseId) where.warehouseId = warehouseId;
  const packagingWhere: any = {};
  if (options.sku) {
    packagingWhere.OR = [
      { sku: { contains: options.sku } },
      { name: { contains: options.sku } },
      { products: { is: { OR: [{ sku: { contains: options.sku } }, { name: { contains: options.sku } }] } } },
    ];
  }
  if (options.category) {
    packagingWhere.products = { is: { category: options.category } };
  }
  if (Object.keys(packagingWhere).length) where.productpackagings = packagingWhere;

  const rows = await prisma.productwarehouses.findMany({
    where,
    include: {
      warehouses: { select: { id: true, name: true } },
      productpackagings: {
        include: {
          products: {
            select: { sku: true, name: true, category: true, defaultWarehouseId: true },
          },
        },
      },
    },
    orderBy: [{ warehouseId: "asc" }, { packagingId: "asc" }],
    take: 2000,
  });

  const packagingIds = [...new Set(rows.map(row => row.packagingId))];
  const warehouseIds = [...new Set(rows.map(row => row.warehouseId))];

  const ledgerCounts = packagingIds.length
    ? await prisma.inventory_ledger.groupBy({
        by: ["packagingId", "warehouseId"],
        where: { packagingId: { in: packagingIds }, warehouseId: { in: warehouseIds } },
        _count: { _all: true },
      })
    : [];
  const ledgerMap = new Map(
    ledgerCounts.map(item => [`${item.packagingId}:${item.warehouseId}`, item._count._all]),
  );

  const openingBalances = packagingIds.length
    ? await prisma.inventory_ledger_opening_balances.findMany({
        where: { packagingId: { in: packagingIds }, warehouseId: { in: warehouseIds } },
        select: { packagingId: true, warehouseId: true, quantity: true },
      })
    : [];
  const openingMap = new Map(
    openingBalances.map(item => [
      `${item.packagingId}:${item.warehouseId}`,
      Number(item.quantity ?? 0),
    ]),
  );

  const openingLines = packagingIds.length
    ? await prisma.opening_inventory_lines.findMany({
        where: {
          packagingId: { in: packagingIds },
          document: { warehouseId: { in: warehouseIds } },
        },
        select: { packagingId: true, quantity: true, document: { select: { warehouseId: true } } },
      })
    : [];
  const openingLineMap = new Map<string, number>();
  for (const line of openingLines) {
    const key = `${line.packagingId}:${line.document.warehouseId}`;
    openingLineMap.set(key, (openingLineMap.get(key) ?? 0) + 1);
  }

  const candidates: Candidate[] = rows.map(row => {
    const packaging = row.productpackagings;
    const product = packaging.products;
    const key = `${row.packagingId}:${row.warehouseId}`;
    const stock = Number(row.stock_quantity ?? 0);
    const ledgerEntries = ledgerMap.get(key) ?? 0;
    const openingQuantity = openingMap.get(key) ?? 0;
    const openingDocumentLines = openingLineMap.get(key) ?? 0;
    const defaultWarehouseId = product?.defaultWarehouseId ?? null;
    const packagingWarehouseId = packaging.warehouseId ?? null;

    let reason = "";
    if (!nearZero(stock)) reason = "Còn tồn khác 0";
    else if (ledgerEntries > 0 && !options.force) reason = `Có ${ledgerEntries} bút toán sổ kho`;
    else if (!nearZero(openingQuantity)) reason = "Có tồn đầu kỳ khác 0";
    else if (openingDocumentLines > 0 && !options.force) reason = "Có dòng tồn đầu kỳ";
    else if (defaultWarehouseId === row.warehouseId) reason = "Là kho mặc định của sản phẩm";
    else if (packagingWarehouseId === row.warehouseId) reason = "Là kho gán của quy cách";

    return {
      packagingId: row.packagingId,
      warehouseId: row.warehouseId,
      sku: packaging.sku || product?.sku || String(row.packagingId),
      productName: product?.name || "",
      packagingName: packaging.name || "",
      category: product?.category || "",
      unit: packaging.unit || "",
      warehouseName: row.warehouses?.name || String(row.warehouseId),
      stock,
      ledgerEntries,
      openingQuantity,
      openingDocumentLines,
      defaultWarehouseId,
      packagingWarehouseId,
      deletable: reason === "",
      reason: reason || "Có thể xóa",
    };
  });

  const deletable = candidates.filter(item => item.deletable);
  const skipped = candidates.filter(item => !item.deletable);

  console.log("\n=== DỌN DÒNG TỒN KHO 0 SAI KHO ===");
  const scope: string[] = [];
  if (options.sku) scope.push(`mã chứa "${options.sku}"`);
  if (warehouse) scope.push(`kho "${warehouse.name}" (#${warehouse.id})`);
  if (options.category) scope.push(`nhóm ${options.category}`);
  console.log(`Phạm vi: ${scope.length ? scope.join(" · ") : "toàn bộ tồn kho"}`);
  console.log(`Dòng khớp bộ lọc: ${candidates.length}`);
  console.log(`Có thể xóa: ${deletable.length}`);
  console.log(`Bỏ qua: ${skipped.length}`);

  const printRows = (items: Candidate[]) =>
    items.map(item => ({
      SKU: item.sku,
      "Hàng hóa": item.productName,
      "Quy cách": item.packagingName,
      "Nhóm": item.category,
      Kho: item.warehouseName,
      "Tồn": item.stock,
      "Bút toán": item.ledgerEntries,
      "Đầu kỳ": item.openingQuantity,
      "Kết quả": item.reason,
    }));

  if (deletable.length) {
    console.log("\nSẽ xóa:");
    console.table(printRows(deletable.slice(0, 50)));
    if (deletable.length > 50) console.log(`  ... và ${deletable.length - 50} dòng khác`);
  }

  if (skipped.length && (options.sku || options.warehouse)) {
    console.log("\nBỏ qua:");
    console.table(printRows(skipped.slice(0, 30)));
    if (skipped.length > 30) console.log(`  ... và ${skipped.length - 30} dòng khác`);
  }

  if (!deletable.length) {
    console.log("\nKhông có dòng nào đủ điều kiện để xóa.");
    return;
  }

  if (!options.apply) {
    console.log("\nĐây là chạy thử. Thêm --apply --yes để xóa thật.");
    return;
  }
  if (!options.yes) {
    console.error("\nCần thêm --yes để xác nhận xóa.");
    process.exit(1);
  }

  const backupDir = resolve(process.cwd(), "backups");
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = resolve(backupDir, `cleanup-zero-balance-${stamp}.json`);
  writeFileSync(
    backupPath,
    JSON.stringify(
      { createdAt: new Date().toISOString(), options, candidates: deletable },
      (_key, value) => (typeof value === "bigint" ? value.toString() : value),
      2,
    ),
    "utf8",
  );
  console.log(`\nĐã sao lưu: ${backupPath}`);

  let deleted = 0;
  await prisma.$transaction(
    async (tx: any) => {
      for (const item of deletable) {
        // Kiểm tra lại trong transaction để tránh xóa nhầm dữ liệu vừa phát sinh.
        const live = await tx.$queryRawUnsafe(
          "SELECT stock_quantity FROM productwarehouses WHERE packagingId=? AND warehouseId=? FOR UPDATE",
          item.packagingId,
          item.warehouseId,
        ) as any[];
        if (!live[0]) continue;
        if (!nearZero(Number(live[0].stock_quantity ?? 0))) {
          console.log(`  bỏ qua ${item.sku} @ ${item.warehouseName}: tồn vừa thay đổi`);
          continue;
        }
        const ledger = await tx.$queryRawUnsafe(
          `SELECT COUNT(*) count FROM inventory_ledger WHERE packagingId=? AND warehouseId=?`,
          item.packagingId,
          item.warehouseId,
        ) as any[];
        if (Number(ledger[0]?.count ?? 0) > 0 && !options.force) {
          console.log(`  bỏ qua ${item.sku} @ ${item.warehouseName}: vừa có bút toán sổ kho`);
          continue;
        }

        await tx.productwarehouses.delete({
          where: {
            packagingId_warehouseId: {
              packagingId: item.packagingId,
              warehouseId: item.warehouseId,
            },
          },
        });
        await tx.inventory_ledger_opening_balances.deleteMany({
          where: { packagingId: item.packagingId, warehouseId: item.warehouseId },
        });
        await recordAudit(tx, {
          action: "Xóa dòng tồn kho 0 sai kho",
          details: `${item.sku} · ${item.warehouseName}`,
          entityType: "PRODUCT_WAREHOUSE",
          entityId: `${item.packagingId}:${item.warehouseId}`,
          entityCode: item.sku,
          changes: [
            {
              field: "stock_quantity",
              label: "Tồn kho",
              oldValue: item.stock,
              newValue: null,
            },
          ],
        });
        deleted += 1;
      }
    },
    { timeout: 60_000 },
  );

  console.log(`\nĐã xóa ${deleted} dòng tồn kho 0.`);
  console.log("Mở lại trang Tồn kho / báo cáo để kiểm tra.");
};

main()
  .catch(error => {
    console.error(`\nLỗi: ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
