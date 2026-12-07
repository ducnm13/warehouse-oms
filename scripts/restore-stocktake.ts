import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { decimal, prisma } from "../packages/database/src/index";
import { recordAudit } from "../apps/api/src/common/audit";

/**
 * Khôi phục tồn kho về trạng thái trước khi chốt kiểm kê.
 *
 * Có thể chọn một phiếu (--code/--id) hoặc toàn bộ phiếu của một tháng (--month).
 * Script hoàn nguyên đúng phần net ảnh hưởng của kiểm kê, xóa ledger kiểm kê và
 * dọn các phiếu nhập/xuất điều chỉnh tự sinh (kể cả phiếu mồ côi không còn link).
 *
 * Chạy thử (không sửa dữ liệu):
 *   npx tsx scripts/restore-stocktake.ts --code=KK00001
 *   npx tsx scripts/restore-stocktake.ts --month=2026-11
 *
 * Áp dụng thật:
 *   npx tsx scripts/restore-stocktake.ts --month=2026-11 --apply --yes --recalc
 *
 * Cho phép tồn âm nếu hàng đã bị dùng sau khi kiểm kê:
 *   npx tsx scripts/restore-stocktake.ts --month=2026-11 --apply --yes --force --recalc
 */

type CliOptions = {
  id?: number;
  code?: string;
  month?: string;
  apply: boolean;
  force: boolean;
  yes: boolean;
  list: boolean;
  status: "keep" | "draft" | "cancelled";
  purgeDrafts: boolean;
  draftsOnly: boolean;
  recalc: boolean;
  cleanOrphans: boolean;
};

const STOCKTAKE_SOURCES = ["STOCKTAKE", "STOCKTAKE_CANCEL"] as const;
const EPSILON = 0.0001;

const formatQty = (value: number) =>
  new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 }).format(value);

function readOption(args: string[], name: string) {
  const prefix = `--${name}=`;
  const inline = args.find(arg => arg.startsWith(prefix));
  if (inline) {
    const value = inline.slice(prefix.length).trim();
    return value || undefined;
  }
  const index = args.indexOf(`--${name}`);
  if (index >= 0) {
    const value = args[index + 1]?.trim();
    return value && !value.startsWith("--") ? value : undefined;
  }
  return undefined;
}

function parseOptions(): CliOptions {
  const args = process.argv.slice(2);
  const statusRaw = (readOption(args, "status") || "keep").toLowerCase();
  if (!["keep", "draft", "cancelled"].includes(statusRaw)) {
    throw new Error("--status chỉ nhận keep, draft hoặc cancelled");
  }
  const month = readOption(args, "month");
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error(`--month không hợp lệ: ${month}. Định dạng đúng: YYYY-MM`);
  }
  const idRaw = readOption(args, "id");
  const code = readOption(args, "code");
  const list = args.includes("--list");
  const help = args.includes("--help");
  if (!code && !idRaw && !month && !list && !help) {
    throw new Error(
      "Thiếu --code=KK00001, --id=<số> hoặc --month=YYYY-MM. Dùng --list để xem danh sách.",
    );
  }
  const id = idRaw ? Number(idRaw) : undefined;
  if (idRaw && (!Number.isInteger(id) || Number(id) <= 0)) {
    throw new Error(`--id không hợp lệ: ${idRaw}`);
  }
  return {
    id,
    code,
    month,
    apply: args.includes("--apply"),
    force: args.includes("--force"),
    yes: args.includes("--yes"),
    list,
    status: statusRaw as CliOptions["status"],
    purgeDrafts: args.includes("--purge-drafts"),
    draftsOnly: args.includes("--drafts-only"),
    recalc: args.includes("--recalc"),
    cleanOrphans: args.includes("--clean-orphans"),
  };
}

function monthRange(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    start: `${month}-01`,
    end: new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10),
  };
}

function stocktakeWhere(options: CliOptions) {
  let base: any = {};
  if (options.code) base = { code: options.code };
  else if (options.id) base = { id: options.id };
  else if (options.month) {
    const { start, end } = monthRange(options.month);
    base = {
      OR: [
        { date: { gte: start, lt: end } },
        { createdAt: { startsWith: options.month } },
      ],
    };
  }
  return options.draftsOnly ? { AND: [base, { status: "DRAFT" }] } : base;
}

const stocktakeInclude = {
  warehouses: { select: { name: true } },
  stocktake_document_links_v1: true,
  stocktake_details: { orderBy: { id: "asc" as const } },
};

const documentSelect = {
  id: true,
  code: true,
  type: true,
  transaction_date: true,
  documentStatus: true,
  sourceModule: true,
  note: true,
  postedAt: true,
} as const;

async function ask(message: string) {
  if (!process.stdin.isTTY) return false;
  const readline = await import("node:readline/promises");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(message);
  rl.close();
  return /^(y|yes|c|co|có)$/i.test(answer.trim());
}

async function listStocktakes(options: CliOptions) {
  const where = stocktakeWhere(options);
  const rows = await prisma.stocktakes.findMany({
    where,
    orderBy: [{ id: "desc" }],
    take: 50,
    select: {
      id: true,
      code: true,
      date: true,
      status: true,
      warehouseId: true,
      createdAt: true,
      version: true,
      warehouses: { select: { name: true } },
    },
  });
  if (!rows.length) {
    console.log("Không có phiếu kiểm kê phù hợp.");
    return;
  }
  console.table(
    rows.map(row => ({
      ID: row.id,
      Code: row.code,
      Date: row.date,
      Status: row.status,
      Warehouse: row.warehouses?.name || row.warehouseId,
      Version: row.version,
      CreatedAt: row.createdAt,
    })),
  );
}

type NetLine = {
  packagingId: number;
  warehouseId: number;
  net: number;
  inQty: number;
  outQty: number;
  entries: number;
  currentBalance: number;
  sku?: string;
  productName?: string;
  packagingName?: string;
  unit?: string;
};

type Pair = { packagingId: number; warehouseId: number };

const pairKey = (packagingId: number, warehouseId: number) =>
  `${packagingId}:${warehouseId}`;

async function buildNetTotals(db: any, stocktakeIds: number[]) {
  const entries = await db.inventory_ledger.findMany({
    where: {
      sourceId: { in: stocktakeIds },
      sourceType: { in: [...STOCKTAKE_SOURCES] },
    },
    orderBy: { id: "asc" },
  });
  const nets = new Map<string, NetLine>();
  for (const entry of entries) {
    const key = pairKey(entry.packagingId, entry.warehouseId);
    const line = nets.get(key) || {
      packagingId: entry.packagingId,
      warehouseId: entry.warehouseId,
      net: 0,
      inQty: 0,
      outQty: 0,
      entries: 0,
      currentBalance: 0,
    };
    const quantity = Number(entry.quantity);
    if (entry.direction === "IN") {
      line.net += quantity;
      line.inQty += quantity;
    } else {
      line.net -= quantity;
      line.outQty += quantity;
    }
    line.entries += 1;
    nets.set(key, line);
  }
  return { entries, lines: [...nets.values()] };
}

async function enrichLines(db: any, lines: NetLine[]) {
  const packagingIds = [...new Set(lines.map(line => line.packagingId))];
  const packagings = packagingIds.length
    ? await db.productpackagings.findMany({
        where: { id: { in: packagingIds } },
        select: {
          id: true,
          sku: true,
          name: true,
          unit: true,
          products: { select: { name: true } },
        },
      })
    : [];
  const packagingMap = new Map(packagings.map((item: any) => [item.id, item]));

  const balances = lines.length
    ? await db.productwarehouses.findMany({
        where: {
          OR: lines.map(line => ({
            packagingId: line.packagingId,
            warehouseId: line.warehouseId,
          })),
        },
      })
    : [];
  const balanceMap = new Map(
    balances.map((item: any) => [
      pairKey(item.packagingId, item.warehouseId),
      Number(item.stock_quantity || 0),
    ]),
  );

  for (const line of lines) {
    const packaging: any = packagingMap.get(line.packagingId);
    line.sku = packaging?.sku || "";
    line.productName = packaging?.products?.name || "";
    line.packagingName = packaging?.name || "";
    line.unit = packaging?.unit || "";
    line.currentBalance =
      balanceMap.get(pairKey(line.packagingId, line.warehouseId)) || 0;
  }
  return lines;
}

function collectPairs(stocktakes: any[], lines: NetLine[]) {
  const pairs = new Map<string, Pair>();
  for (const line of lines) {
    pairs.set(pairKey(line.packagingId, line.warehouseId), {
      packagingId: line.packagingId,
      warehouseId: line.warehouseId,
    });
  }
  for (const stocktake of stocktakes) {
    if (!stocktake.warehouseId) continue;
    for (const detail of stocktake.stocktake_details || []) {
      if (!detail.packagingId) continue;
      pairs.set(pairKey(detail.packagingId, stocktake.warehouseId), {
        packagingId: detail.packagingId,
        warehouseId: stocktake.warehouseId,
      });
    }
  }
  return [...pairs.values()];
}

async function loadAdjustmentDocuments(db: any, stocktakes: any[]) {
  const ids = new Set<number>();
  for (const stocktake of stocktakes) {
    for (const link of stocktake.stocktake_document_links_v1 || []) {
      const id = Number(link.linkedId);
      if (id) ids.add(id);
    }
    if (stocktake.adjustmentTransactionId) ids.add(stocktake.adjustmentTransactionId);
    if (stocktake.reversalTransactionId) ids.add(stocktake.reversalTransactionId);
  }
  const codes = stocktakes
    .map(stocktake => stocktake.code)
    .filter((code: unknown): code is string => typeof code === "string" && Boolean(code));
  const or: any[] = [];
  if (ids.size) or.push({ id: { in: [...ids] } });
  for (const code of codes) or.push({ note: { contains: code } });

  const documents = or.length
    ? await db.inventorytransactions.findMany({
        where: { sourceModule: "STOCKTAKE_V1", OR: or },
        select: documentSelect,
        orderBy: { id: "asc" },
      })
    : [];
  return documents.filter((doc: any) => doc.sourceModule === "STOCKTAKE_V1");
}

async function findOrphanDocuments(db: any) {
  const links = await db.stocktake_document_links_v1.findMany({
    select: { linkedId: true },
  });
  const linkedIds = new Set(links.map((link: any) => String(link.linkedId)));
  const documents = await db.inventorytransactions.findMany({
    where: { sourceModule: "STOCKTAKE_V1" },
    select: documentSelect,
    orderBy: { id: "asc" },
  });
  return documents.filter((doc: any) => !linkedIds.has(String(doc.id)));
}

async function deleteDocuments(db: any, ids: number[]) {
  const uniqueIds = [...new Set(ids.map(Number).filter(Boolean))];
  if (!uniqueIds.length) return { count: 0, codes: [] as string[] };

  const documents = await db.inventorytransactions.findMany({
    where: { id: { in: uniqueIds }, sourceModule: "STOCKTAKE_V1" },
    select: { id: true, code: true },
  });
  const deletableIds = documents.map((doc: any) => doc.id);
  if (!deletableIds.length) return { count: 0, codes: [] as string[] };

  await db.purchase_inventory_links.deleteMany({
    where: { inventoryTransactionId: { in: deletableIds } },
  });
  await db.inventory_document_links_v1.deleteMany({
    where: {
      OR: [
        { sourceTransactionId: { in: deletableIds } },
        { targetTransactionId: { in: deletableIds } },
      ],
    },
  });
  await db.inventorytransactiondetails.deleteMany({
    where: { transactionId: { in: deletableIds } },
  });
  await db.inventorytransactions.deleteMany({ where: { id: { in: deletableIds } } });

  return {
    count: deletableIds.length,
    codes: documents.map((doc: any) => String(doc.code || `#${doc.id}`)),
  };
}

async function recalculatePairs(db: any, pairs: Pair[], nowString: string) {
  const results: Array<Pair & { quantity: number }> = [];
  for (const pair of pairs) {
    const rows = (await db.$queryRawUnsafe(
      `SELECT
        COALESCE((SELECT quantity FROM inventory_ledger_opening_balances
          WHERE packagingId=? AND warehouseId=?),0)
        + COALESCE((SELECT SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END)
          FROM inventory_ledger WHERE packagingId=? AND warehouseId=?),0) AS quantity`,
      pair.packagingId,
      pair.warehouseId,
      pair.packagingId,
      pair.warehouseId,
    )) as any[];
    const quantity = Number(rows[0]?.quantity || 0);
    await db.$executeRawUnsafe(
      `INSERT INTO productwarehouses (packagingId,warehouseId,stock_quantity,updatedAt)
       VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE stock_quantity=?, updatedAt=?`,
      pair.packagingId,
      pair.warehouseId,
      quantity,
      nowString,
      quantity,
      nowString,
    );
    results.push({ ...pair, quantity });
  }
  return results;
}

function resolveStatus(stocktake: any, requested: CliOptions["status"]) {
  const original = String(stocktake.status || "DRAFT").toUpperCase();
  if (requested === "draft") return "DRAFT";
  if (requested === "cancelled") return "CANCELLED";
  // keep: phiếu đã chốt bị hoàn nguyên thì đưa về nháp để có thể kiểm kê lại.
  return original === "CANCELLED" ? "CANCELLED" : "DRAFT";
}

async function loadStocktakes(options: CliOptions) {
  return prisma.stocktakes.findMany({
    where: stocktakeWhere(options),
    orderBy: { id: "asc" },
    take: 500,
    include: stocktakeInclude,
  });
}

function printHelp() {
  console.log(`
Khôi phục tồn kho về trước khi chốt kiểm kê.

Chạy thử (không sửa dữ liệu):
  npx tsx scripts/restore-stocktake.ts --code=KK00001
  npx tsx scripts/restore-stocktake.ts --month=2026-11
  npx tsx scripts/restore-stocktake.ts --list --month=2026-11

Áp dụng thật:
  npx tsx scripts/restore-stocktake.ts --month=2026-11 --apply --yes --recalc

Cho phép tồn âm:
  npx tsx scripts/restore-stocktake.ts --month=2026-11 --apply --yes --force --recalc

Tùy chọn:
  --code=...          Mã phiếu kiểm kê
  --id=...            ID phiếu kiểm kê
  --month=YYYY-MM     Tất cả phiếu kiểm kê có ngày (hoặc ngày tạo) trong tháng
  --list              Liệt kê phiếu kiểm kê (kết hợp --month để lọc)
  --status=...        keep (mặc định) | draft | cancelled
  --purge-drafts      Xóa hẳn các phiếu đang ở trạng thái DRAFT sau khi dọn
  --drafts-only       Chỉ chọn các phiếu DRAFT (dùng cho chế độ dọn phiếu nháp)
  --clean-orphans     Xóa mọi phiếu STOCKTAKE_V1 không còn liên kết với phiếu kiểm kê
  --recalc            Tính lại tồn của các dòng bị ảnh hưởng từ tồn đầu kỳ + sổ kho
  --apply             Thực sự ghi thay đổi
  --yes               Không hỏi xác nhận
  --force             Vẫn hoàn nguyên nếu tồn sau đó bị âm
`);
}

async function main() {
  if (process.argv.includes("--help")) {
    printHelp();
    return;
  }
  const options = parseOptions();
  if (options.list) {
    await listStocktakes(options);
    return;
  }

  const stocktakes = await loadStocktakes(options);
  if (!stocktakes.length) {
    console.error("Không tìm thấy phiếu kiểm kê phù hợp. Danh sách gần đây:");
    await listStocktakes({
      ...options,
      id: undefined,
      code: undefined,
      month: undefined,
      draftsOnly: false,
    } as CliOptions);
    process.exitCode = 1;
    return;
  }

  const stocktakeIds = stocktakes.map(stocktake => stocktake.id);
  const plan = await buildNetTotals(prisma, stocktakeIds);
  await enrichLines(prisma, plan.lines);
  const documents = await loadAdjustmentDocuments(prisma, stocktakes);
  const orphans = await findOrphanDocuments(prisma);
  const pairs = collectPairs(stocktakes, plan.lines);

  console.log("\n=== KHÔI PHỤC TỒN KHO THEO KIỂM KÊ ===");
  console.log(
    `Phạm vi: ${options.code || (options.id ? `ID ${options.id}` : `tháng ${options.month}`)} — ${stocktakes.length} phiếu`,
  );
  if (options.month && !options.code && !options.id) {
    console.log("(Lọc theo ngày kiểm kê hoặc ngày tạo trong tháng.)");
  }
  console.log(`Tổng bút toán ledger kiểm kê: ${plan.entries.length}`);
  console.log(`Phiếu điều chỉnh tìm thấy: ${documents.length}`);
  console.log(`Phiếu STOCKTAKE_V1 mồ côi (không còn link): ${orphans.length}`);

  console.log("\nDanh sách phiếu:");
  for (const stocktake of stocktakes) {
    const entries = plan.entries.filter(
      (entry: any) => Number(entry.sourceId) === Number(stocktake.id),
    ).length;
    console.log(
      `  - ${stocktake.code || `#${stocktake.id}`} | ${stocktake.date || "?"} | ` +
        `${stocktake.status} | kho ${stocktake.warehouses?.name || stocktake.warehouseId || "?"} | ` +
        `${entries} bút toán`,
    );
  }

  if (documents.length) {
    console.log("\nPhiếu nhập/xuất điều chỉnh sẽ xóa:");
    for (const doc of documents) {
      console.log(
        `  - ${doc.code} | ${doc.type} | ${doc.transaction_date} | ${doc.documentStatus} | ${doc.note || ""}`,
      );
    }
  }

  if (orphans.length) {
    console.log("\nPhiếu điều chỉnh mồ côi (đề nghị dọn):");
    for (const doc of orphans.slice(0, 100)) {
      console.log(
        `  - ${doc.code} | ${doc.type} | ${doc.transaction_date} | ${doc.documentStatus} | ${doc.note || ""}`,
      );
    }
    if (orphans.length > 100) console.log(`  ... và ${orphans.length - 100} phiếu khác`);
    console.log(
      options.cleanOrphans
        ? "  -> Sẽ xóa vì có --clean-orphans."
        : "  -> Chưa xóa. Thêm --clean-orphans nếu muốn dọn.",
    );
  }

  if (!plan.lines.length) {
    console.log("\nKhông có bút toán STOCKTAKE/STOCKTAKE_CANCEL để hoàn nguyên.");
    if (documents.length || orphans.length) {
      console.log("Chỉ còn phiếu điều chỉnh cần dọn; chạy --apply để xóa.");
    }
  } else {
    console.log("\nẢnh hưởng tồn kho (gộp theo hàng hóa/kho):");
    console.table(
      plan.lines.map(line => {
        const after = line.currentBalance - line.net;
        return {
          SKU: line.sku,
          "Hàng hóa": line.productName,
          "Quy cách": line.packagingName,
          Kho: line.warehouseId,
          "Tồn hiện tại": formatQty(line.currentBalance),
          "Ảnh hưởng KK": formatQty(line.net),
          "Tồn sau khôi phục": formatQty(after),
          "Sẽ âm": after < -EPSILON ? "CÓ" : "",
        };
      }),
    );
  }

  const willGoNegative = plan.lines
    .map(line => ({ ...line, after: line.currentBalance - line.net }))
    .filter(line => line.after < -EPSILON);

  if (willGoNegative.length) {
    console.log(`\nCẢNH BÁO: ${willGoNegative.length} dòng sẽ bị âm tồn sau khi khôi phục:`);
    for (const line of willGoNegative) {
      console.log(
        `  - ${line.sku || `#${line.packagingId}`} kho ${line.warehouseId}: ` +
          `${formatQty(line.currentBalance)} - ${formatQty(line.net)} = ${formatQty(line.after)}`,
      );
    }
    if (!options.force) {
      console.log("\nChưa có --force nên script sẽ KHÔNG áp dụng. Thêm --force nếu chấp nhận tồn âm.");
    }
  }

  if (options.purgeDrafts) {
    const drafts = stocktakes.filter(
      stocktake => String(stocktake.status || "").toUpperCase() === "DRAFT",
    );
    console.log(`\nSẽ xóa hẳn ${drafts.length} phiếu kiểm kê DRAFT:`);
    for (const draft of drafts) console.log(`  - ${draft.code || `#${draft.id}`} | ${draft.date}`);
  }

  if (options.recalc) {
    console.log(
      `\nSẽ tính lại tồn theo tồn đầu kỳ + sổ kho cho ${pairs.length} dòng bị ảnh hưởng.`,
    );
  }

  if (!options.apply) {
    console.log("\nĐây là chạy thử. Thêm --apply để thực sự khôi phục.");
    return;
  }
  if (willGoNegative.length && !options.force) {
    throw new Error("Có dòng sẽ âm tồn. Thêm --force nếu muốn tiếp tục.");
  }
  if (!options.yes && !(await ask("Xác nhận khôi phục? Gõ y để tiếp tục: "))) {
    console.log("Đã hủy.");
    return;
  }

  // Sao lưu dữ liệu liên quan trước khi sửa.
  const backupDir = resolve(process.cwd(), "backups");
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const scope = options.code || (options.id ? `id-${options.id}` : options.month) || "stocktakes";
  const backupPath = resolve(backupDir, `stocktake-restore-${scope}-${stamp}.json`);
  writeFileSync(
    backupPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        scope,
        options,
        stocktakes,
        documents,
        orphans,
        lines: plan.lines,
      },
      (_key, value) => (typeof value === "bigint" ? value.toString() : value),
      2,
    ),
    "utf8",
  );
  console.log(`\nĐã sao lưu: ${backupPath}`);

  const now = new Date();
  const nowString = now.toISOString();

  const result = await prisma.$transaction(
    async (tx: any) => {
      // Khóa và kiểm tra version của từng phiếu để tránh ghi đè thay đổi mới.
      for (const stocktake of stocktakes) {
        const locked = (await tx.$queryRawUnsafe(
          "SELECT id,code,status,version FROM stocktakes WHERE id=? FOR UPDATE",
          stocktake.id,
        )) as any[];
        if (!locked[0]) throw new Error(`Không tìm thấy phiếu kiểm kê #${stocktake.id}`);
        const currentVersion = Number(locked[0].version);
        if (currentVersion !== Number(stocktake.version)) {
          throw new Error(
            `Phiếu ${stocktake.code || stocktake.id} đã đổi version ` +
              `(${stocktake.version} -> ${currentVersion}). Chạy lại chạy thử trước khi áp dụng.`,
          );
        }
      }

      // Tính lại net trong transaction để không bỏ sót thay đổi chen giữa.
      const live = await buildNetTotals(tx, stocktakeIds);
      await enrichLines(tx, live.lines);
      const livePairs = collectPairs(stocktakes, live.lines);

      for (const line of live.lines) {
        if (!line.net) continue;
        await tx.$executeRawUnsafe(
          `INSERT INTO productwarehouses (packagingId,warehouseId,stock_quantity,updatedAt)
           VALUES (?,?,0,?) ON DUPLICATE KEY UPDATE updatedAt=updatedAt`,
          line.packagingId,
          line.warehouseId,
          nowString,
        );
        const rows = (await tx.$queryRawUnsafe(
          "SELECT stock_quantity FROM productwarehouses WHERE packagingId=? AND warehouseId=? FOR UPDATE",
          line.packagingId,
          line.warehouseId,
        )) as any[];
        const balance = Number(rows[0]?.stock_quantity || 0);
        const nextBalance = balance - line.net;
        if (nextBalance < -EPSILON && !options.force) {
          throw new Error(
            `Hoàn nguyên sẽ làm âm tồn: ${line.sku || `#${line.packagingId}`} kho #${line.warehouseId} ` +
              `(${balance} - ${line.net} = ${nextBalance}). Thêm --force nếu chấp nhận.`,
          );
        }
        line.currentBalance = balance;
      }

      for (const line of live.lines) {
        if (!line.net) continue;
        await tx.productwarehouses.update({
          where: {
            packagingId_warehouseId: {
              packagingId: line.packagingId,
              warehouseId: line.warehouseId,
            },
          },
          data: { stock_quantity: { decrement: decimal(line.net) }, updatedAt: nowString },
        });
      }

      await tx.inventory_ledger.deleteMany({
        where: {
          sourceId: { in: stocktakeIds },
          sourceType: { in: [...STOCKTAKE_SOURCES] },
        },
      });

      const selectedDocs = await loadAdjustmentDocuments(tx, stocktakes);
      const orphanDocs = options.cleanOrphans ? await findOrphanDocuments(tx) : [];
      const deleted = await deleteDocuments(
        tx,
        [...selectedDocs, ...orphanDocs].map((doc: any) => Number(doc.id)),
      );

      await tx.stocktake_document_links_v1.deleteMany({
        where: { stocktakeId: { in: stocktakeIds } },
      });

      const statusChanges: Array<{ code: string; from: string; to: string }> = [];
      for (const stocktake of stocktakes) {
        const originalStatus = String(stocktake.status || "DRAFT").toUpperCase();
        const targetStatus = resolveStatus(stocktake, options.status);
        const entryCount = live.entries.filter(
          (entry: any) => Number(entry.sourceId) === Number(stocktake.id),
        ).length;
        const hasSelectedDoc = selectedDocs.some((doc: any) =>
          String(doc.note || "").includes(String(stocktake.code || "")),
        );
        const changed = entryCount > 0 || hasSelectedDoc || originalStatus !== targetStatus;
        if (changed) {
          await tx.stocktakes.update({
            where: { id: stocktake.id },
            data:
              targetStatus === "CANCELLED"
                ? {
                    status: "CANCELLED",
                    completedAt: null,
                    completedBy: null,
                    cancelledAt: now,
                    cancelledBy: null,
                    cancelReason: "Khôi phục tồn kho trước kiểm kê (script)",
                    adjustmentTransactionId: null,
                    reversalTransactionId: null,
                    version: { increment: 1 },
                  }
                : {
                    status: "DRAFT",
                    completedAt: null,
                    completedBy: null,
                    cancelledAt: null,
                    cancelledBy: null,
                    cancelReason: null,
                    adjustmentTransactionId: null,
                    reversalTransactionId: null,
                    version: { increment: 1 },
                  },
          });
        }
        if (originalStatus !== targetStatus) {
          statusChanges.push({
            code: String(stocktake.code || `#${stocktake.id}`),
            from: originalStatus,
            to: targetStatus,
          });
        }
      }

      let purgedDrafts = 0;
      if (options.purgeDrafts) {
        const draftIds = stocktakes
          .filter(stocktake => String(stocktake.status || "").toUpperCase() === "DRAFT")
          .map(stocktake => stocktake.id);
        if (draftIds.length) {
          await tx.stocktakes.deleteMany({ where: { id: { in: draftIds } } });
          purgedDrafts = draftIds.length;
        }
      }

      const recalculated = options.recalc
        ? await recalculatePairs(tx, livePairs, nowString)
        : [];

      for (const stocktake of stocktakes) {
        await recordAudit(tx, {
          action: "Khôi phục tồn kho trước kiểm kê (script)",
          details:
            `${stocktake.code}: hoàn nguyên ${live.entries.length} bút toán, ` +
            `xóa ${deleted.count} phiếu điều chỉnh, tính lại ${recalculated.length} dòng`,
          entityType: "STOCKTAKE",
          entityId: stocktake.id,
          entityCode: stocktake.code,
          createdAt: nowString,
          changes: statusChanges
            .filter(change => change.code === String(stocktake.code || `#${stocktake.id}`))
            .map(change => ({
              field: "status",
              label: "Trạng thái",
              oldValue: change.from,
              newValue: change.to,
            })),
        });
      }

      return {
        reversedEntries: live.entries.length,
        deletedDocuments: deleted.count,
        deletedCodes: deleted.codes,
        purgedDrafts,
        recalculated,
        statusChanges,
      };
    },
    { timeout: 300_000 },
  );

  console.log("\nĐã khôi phục xong.");
  console.log(`- Hoàn nguyên bút toán: ${result.reversedEntries}`);
  console.log(`- Xóa phiếu điều chỉnh: ${result.deletedDocuments}`);
  if (result.deletedCodes.length) console.log(`  ${result.deletedCodes.join(", ")}`);
  if (result.purgedDrafts) console.log(`- Xóa phiếu nháp: ${result.purgedDrafts}`);
  if (result.recalculated.length) {
    console.log(`- Tính lại tồn: ${result.recalculated.length} dòng`);
    const negative = result.recalculated.filter((line: any) => line.quantity < -EPSILON);
    if (negative.length) {
      console.log(`\nCẢNH BÁO: ${negative.length} dòng vẫn âm theo sổ kho:`);
      for (const line of negative.slice(0, 100)) {
        console.log(`  - hàng #${line.packagingId} kho #${line.warehouseId}: ${formatQty(line.quantity)}`);
      }
      console.log("Tồn âm này phát sinh từ sổ kho (bán/xuất vượt tồn), không phải do kiểm kê.");
    }
  }
  console.log("- Hãy tải lại trang Kiểm kê / Tồn kho / Phiếu xuất để kiểm tra.");
}

main()
  .catch(error => {
    console.error("\nLỖI:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
