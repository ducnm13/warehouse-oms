import type { InventoryCancelInput, InventoryDeleteInput, InventoryDraftInput, InventoryUpdateInput, StocktakeDraftInput, StocktakeUpdateInput } from "@challenge/contracts";
import { decimal, money, Prisma } from "@challenge/database";
import { HttpError } from "../../common/http-error";
import { mapInventoryDocument, mapStocktake } from "./inventory.mapper";
import { inventoryInclude, inventoryRepository, prisma, stocktakeInclude } from "./inventory.repository";
import { nextDocumentCode, documentCodePrefixes } from "../../common/document-code";
import { syncOrderMaterialsFromIssue } from "../production/production.service";
import { FIELD_LABELS, diffFields, diffLines, recordAudit, snapshotFields, type AuditField } from "../../common/audit";

const nowIso = () => new Date().toISOString();

const HEADER_AUDIT_FIELDS: AuditField[] = [
  { key: "code", label: FIELD_LABELS.code },
  { key: "type", label: FIELD_LABELS.type },
  { key: "transaction_date", label: "Ngày chứng từ" },
  { key: "warehouseId", label: FIELD_LABELS.warehouseId },
  { key: "note", label: FIELD_LABELS.note },
  { key: "reason", label: FIELD_LABELS.reason },
  { key: "recipient", label: "Người nhận/giao" },
  { key: "documentStatus", label: FIELD_LABELS.documentStatus },
];
const LINE_AUDIT_FIELDS: AuditField[] = [
  { key: "packagingId", label: FIELD_LABELS.packagingId },
  { key: "quantity", label: FIELD_LABELS.quantity },
  { key: "unitCost", label: FIELD_LABELS.unitCost },
  { key: "totalValue", label: "Thành tiền" },
  { key: "note", label: FIELD_LABELS.note },
];
const STOCKTAKE_HEADER_FIELDS: AuditField[] = [
  { key: "code", label: FIELD_LABELS.code },
  { key: "date", label: "Ngày kiểm kê" },
  { key: "warehouseId", label: FIELD_LABELS.warehouseId },
  { key: "note", label: FIELD_LABELS.note },
  { key: "status", label: FIELD_LABELS.status },
];
const STOCKTAKE_LINE_FIELDS: AuditField[] = [
  { key: "packagingId", label: FIELD_LABELS.packagingId },
  { key: "expected_qty", label: "Tồn sổ sách" },
  { key: "actual_qty", label: "Tồn thực tế" },
  { key: "difference", label: "Chênh lệch" },
];

async function validateMaster(warehouseId: number, packagingIds: number[]) {
  const [warehouse, ids] = await Promise.all([inventoryRepository.warehouse(warehouseId), inventoryRepository.packagingIds(packagingIds)]);
  if (!warehouse) throw new HttpError(422, "WAREHOUSE_NOT_FOUND", "Kho không tồn tại");
  packagingIds.forEach((id, index) => { if (!ids.has(id)) throw new HttpError(422, "ITEM_NOT_FOUND", `Hàng hóa dòng ${index + 1} không tồn tại`); });
}

async function lockDocument(tx: any, id: number) {
  const rows = await tx.$queryRawUnsafe("SELECT id,documentStatus,version,sourceModule FROM inventorytransactions WHERE id=? FOR UPDATE", id) as any[];
  if (!rows[0]) throw new HttpError(404, "INVENTORY_NOT_FOUND", "Không tìm thấy chứng từ kho");
  return rows[0];
}
async function lockStocktake(tx: any, id: number) {
  const rows = await tx.$queryRawUnsafe("SELECT id,status,version FROM stocktakes WHERE id=? FOR UPDATE", id) as any[];
  if (!rows[0]) throw new HttpError(404, "STOCKTAKE_NOT_FOUND", "Không tìm thấy phiếu kiểm kê");
  return rows[0];
}
const assertVersion = (current: any, version: number) => {
  if (Number(current.version) !== version) throw new HttpError(409, "VERSION_CONFLICT", "Dữ liệu đã được người khác cập nhật");
};

async function lockBalance(tx: any, packagingId: number, warehouseId: number) {
  await tx.$executeRawUnsafe(
    `INSERT INTO productwarehouses (packagingId,warehouseId,stock_quantity,updatedAt)
     VALUES (?,?,0,?) ON DUPLICATE KEY UPDATE updatedAt=updatedAt`, packagingId, warehouseId, nowIso(),
  );
  const rows = await tx.$queryRawUnsafe(
    "SELECT stock_quantity FROM productwarehouses WHERE packagingId=? AND warehouseId=? FOR UPDATE", packagingId, warehouseId,
  ) as any[];
  return Number(rows[0]?.stock_quantity || 0);
}

async function ensureOpening(tx: any, packagingId: number, warehouseId: number, balance: number) {
  const netRows = await tx.$queryRawUnsafe(
    `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END),0) net
     FROM inventory_ledger WHERE packagingId=? AND warehouseId=?`, packagingId, warehouseId,
  ) as any[];
  await tx.inventory_ledger_opening_balances.upsert({
    where: { packagingId_warehouseId: { packagingId, warehouseId } },
    create: { packagingId, warehouseId, quantity: decimal(balance - Number(netRows[0]?.net || 0)) }, update: {},
  });
}

async function availableAtDate(tx: any, packagingId: number, warehouseId: number, at: Date, currentBalance: number) {
  const rows = await tx.$queryRawUnsafe(
    `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END),0) net
     FROM inventory_ledger WHERE packagingId=? AND warehouseId=? AND occurredAt>?`,
    packagingId, warehouseId, at,
  ) as any[];
  return currentBalance - Number(rows[0]?.net || 0);
}

const endOfDay = (date: string) => new Date(`${date}T23:59:59.999Z`);

/**
 * Tồn sổ tại cuối ngày `date`. Lấy tồn hiện tại trừ đi biến động ledger phát sinh
 * sau ngày đó, nhờ vậy kiểm kê lùi ngày vẫn dùng đúng tồn của ngày kiểm kê.
 */
async function balanceAtDate(tx: any, packagingId: number, warehouseId: number, date: string) {
  const currentBalance = await lockBalance(tx, packagingId, warehouseId);
  return availableAtDate(tx, packagingId, warehouseId, endOfDay(date), currentBalance);
}

/**
 * Hoàn nguyên toàn bộ ảnh hưởng tồn kho của một phiếu kiểm kê (gồm cả các bút toán
 * đảo cũ) rồi xóa sạch ledger kiểm kê để lần chốt sau không bị cộng dồn.
 */
async function releaseStocktakeLedger(tx: any, stocktakeId: number, allowNegative: boolean) {
  const entries = await tx.inventory_ledger.findMany({
    where: { sourceId: stocktakeId, sourceType: { in: ["STOCKTAKE", "STOCKTAKE_CANCEL"] } },
  });
  if (!entries.length) return;
  const nets = new Map<string, { packagingId: number; warehouseId: number; net: number }>();
  for (const entry of entries) {
    const key = `${entry.packagingId}:${entry.warehouseId}`;
    const current = nets.get(key) || { packagingId: entry.packagingId, warehouseId: entry.warehouseId, net: 0 };
    current.net += Number(entry.quantity) * (entry.direction === "IN" ? 1 : -1);
    nets.set(key, current);
  }
  for (const item of nets.values()) {
    if (!item.net) continue;
    const balance = await lockBalance(tx, item.packagingId, item.warehouseId);
    if (!allowNegative && item.net > 0 && balance < item.net) {
      throw new HttpError(409, "REVERSAL_STOCK_SHORTAGE", `Không đủ tồn để hoàn nguyên hàng hóa #${item.packagingId} tại kho #${item.warehouseId}. Có thể khôi phục cưỡng bức nếu chấp nhận tồn âm.`);
    }
    await tx.productwarehouses.update({
      where: { packagingId_warehouseId: { packagingId: item.packagingId, warehouseId: item.warehouseId } },
      data: { stock_quantity: { decrement: decimal(item.net) }, updatedAt: nowIso() },
    });
  }
  await tx.inventory_ledger.deleteMany({
    where: { sourceId: stocktakeId, sourceType: { in: ["STOCKTAKE", "STOCKTAKE_CANCEL"] } },
  });
}

/** Xóa các phiếu nhập/xuất điều chỉnh tự sinh của phiếu kiểm kê. */
async function deleteStocktakeDocuments(tx: any, stocktakeId: number) {
  const stocktake = await tx.stocktakes.findUnique({
    where: { id: stocktakeId },
    select: { code: true, adjustmentTransactionId: true, reversalTransactionId: true },
  });
  const links = await tx.stocktake_document_links_v1.findMany({
    where: { stocktakeId },
    select: { linkedId: true },
  });
  const ids = new Set<number>();
  for (const link of links) {
    const id = Number(link.linkedId);
    if (id) ids.add(id);
  }
  if (stocktake?.adjustmentTransactionId) ids.add(stocktake.adjustmentTransactionId);
  if (stocktake?.reversalTransactionId) ids.add(stocktake.reversalTransactionId);

  // Ngoài các link hiện tại, tìm cả phiếu điều chỉnh còn sót theo mã phiếu
  // (trường hợp link đã bị xóa bởi phiên bản lỗi trước đó).
  const or: any[] = [];
  if (ids.size) or.push({ id: { in: [...ids] } });
  if (stocktake?.code) or.push({ note: { contains: stocktake.code } });
  const documents = or.length
    ? await tx.inventorytransactions.findMany({
        where: { sourceModule: "STOCKTAKE_V1", OR: or },
        select: { id: true },
      })
    : [];
  const linkedIds = [...new Set(documents.map((document: any) => Number(document.id)))].filter(
    Boolean,
  );

  if (linkedIds.length) {
    await tx.purchase_inventory_links.deleteMany({ where: { inventoryTransactionId: { in: linkedIds } } });
    await tx.inventorytransactiondetails.deleteMany({ where: { transactionId: { in: linkedIds } } });
    await tx.inventorytransactions.deleteMany({ where: { id: { in: linkedIds } } });
  }
  await tx.stocktake_document_links_v1.deleteMany({ where: { stocktakeId } });
}

async function releasePostedLedger(tx: any, id: number) {
  const rows = await tx.$queryRawUnsafe(
    `SELECT warehouseId,packagingId,
      COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END),0) net
     FROM inventory_ledger
     WHERE sourceId=? AND sourceType IN ('INVENTORY_DOCUMENT','INVENTORY_DOCUMENT_CANCEL')
     GROUP BY warehouseId,packagingId ORDER BY packagingId,warehouseId`,
    id,
  ) as any[];
  if (!rows.length) throw new HttpError(409, "LEDGER_NOT_FOUND", "Không tìm thấy ledger gốc để đảo chứng từ");
  for (const row of rows) {
    const net = Number(row.net || 0);
    if (!net) continue;
    const packagingId = Number(row.packagingId), warehouseId = Number(row.warehouseId);
    const balance = await lockBalance(tx, packagingId, warehouseId);
    if (net > 0 && balance < net) {
      throw new HttpError(409, "REVERSAL_STOCK_SHORTAGE", `Không đủ tồn để đảo hàng hóa #${packagingId} tại kho #${warehouseId}`);
    }
    await tx.productwarehouses.update({
      where: { packagingId_warehouseId: { packagingId, warehouseId } },
      data: { stock_quantity: { decrement: decimal(net) }, updatedAt: nowIso() },
    });
  }
  await tx.inventory_ledger.deleteMany({
    where: { sourceId: id, sourceType: { in: ["INVENTORY_DOCUMENT", "INVENTORY_DOCUMENT_CANCEL"] } },
  });
}

async function averageCost(tx: any, packagingId: number, warehouseId: number) {
  const rows = await tx.$queryRawUnsafe(
    `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE 0 END),0) quantity,
      COALESCE(SUM(CASE WHEN direction='IN' THEN totalValue ELSE 0 END),0) totalValue
     FROM inventory_ledger WHERE packagingId=? AND warehouseId=?`, packagingId, warehouseId,
  ) as any[];
  const quantity = Number(rows[0]?.quantity || 0), value = Number(rows[0]?.totalValue || 0);
  if (quantity > 0 && value > 0) return value / quantity;
  const price = await tx.product_prices.findFirst({
    where: { packagingId, priceType: "COST", isActive: 1 },
    select: { price: true },
  });
  return Number(price?.price || 0);
}

async function fillMissingSaleCosts(rows: any[]) {
  const pending = rows.filter(row =>
    row.sourceModule === "SALE_V1" &&
    (row.inventorytransactiondetails || []).some((line: any) => Number(line.unitCost || 0) === 0),
  );
  if (!pending.length) return rows;

  const orderCodes = [...new Set(
    pending
      .map(row => String(row.code || "").replace(/^PX-/, ""))
      .filter(Boolean),
  )];
  if (!orderCodes.length) return rows;

  const orders = await prisma.sales_orders.findMany({
    where: { code: { in: orderCodes } },
    select: {
      code: true,
      sales_order_details: { select: { packagingId: true, unitCost: true } },
    },
  });
  const costByOrderPackaging = new Map<string, number>();
  for (const order of orders) {
    for (const line of order.sales_order_details) {
      costByOrderPackaging.set(
        `${order.code}:${line.packagingId}`,
        Number(line.unitCost || 0),
      );
    }
  }

  for (const row of pending) {
    const orderCode = String(row.code || "").replace(/^PX-/, "");
    for (const line of row.inventorytransactiondetails || []) {
      if (Number(line.unitCost || 0) !== 0) continue;
      const unitCost = costByOrderPackaging.get(`${orderCode}:${line.packagingId}`) || 0;
      if (unitCost === 0) continue;
      line.unitCost = unitCost;
      line.totalValue = Number(line.quantity || 0) * unitCost;
    }
  }
  return rows;
}

const detailData = (line: InventoryDraftInput["details"][number], now: string) => {
  const quantity = decimal(line.quantity);
  const unitCost = money(line.unitCost);
  return {
    packagingId: line.packagingId, quantity, unitCost,
    totalValue: money(quantity.mul(unitCost)), note: line.note || "", createdAt: now, updatedAt: now,
  };
};

export const inventoryService = {
  async list(query: any) {
    const where: Prisma.inventorytransactionsWhereInput = {
      ...(query.sourceModule ? { sourceModule: query.sourceModule } : {}),
      ...(query.status ? { documentStatus: query.status } : {}), ...(query.type ? { type: query.type } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      // Ẩn phiếu đảo tự sinh (mã H-*) khỏi danh sách; tồn kho/đối soát vẫn tính đủ
      ...(query.hideReversal === "true" ? { NOT: { code: { startsWith: "H-" } } } : {}),
      ...(query.search ? { OR: [{ code: { contains: query.search } }, { note: { contains: query.search } }, { recipient: { contains: query.search } }] } : {}),
    };
    const [rows, total] = await Promise.all([inventoryRepository.list(where, (query.page - 1) * query.limit, query.limit), inventoryRepository.count(where)]);
    await fillMissingSaleCosts(rows);
    return { data: rows.map(mapInventoryDocument), meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
  },
  async get(id: number) {
    const row = await inventoryRepository.findById(id);
    if (!row) throw new HttpError(404, "INVENTORY_NOT_FOUND", "Không tìm thấy chứng từ kho");
    await fillMissingSaleCosts([row]);
    return mapInventoryDocument(row);
  },
  async getByCodes(codes: string[]) {
    const rows = await inventoryRepository.findByCodes(codes.filter(Boolean));
    await fillMissingSaleCosts(rows);
    return rows.map(mapInventoryDocument);
  },
  async create(input: InventoryDraftInput, userId: number) {
    await validateMaster(input.warehouseId, input.details.map(line => line.packagingId));
    const now = nowIso();
    const scope = input.type === "IMPORT" ? "inventory_import" : "inventory_export";
    const generatedCode = await nextDocumentCode(scope);
    const row = await prisma.inventorytransactions.create({ data: {
      code: generatedCode, type: input.type,
      transaction_date: input.transactionDate, entry_date: input.type === "IMPORT" ? input.transactionDate : null,
      exit_date: input.type === "EXPORT" ? input.transactionDate : null, warehouseId: input.warehouseId,
      note: input.note, reason: input.reason, recipient: input.recipient, createdBy: userId,
      createdAt: now, updatedAt: now, documentStatus: "DRAFT", sourceModule: "MANUAL_V1",
      inventorytransactiondetails: { create: input.details.map(line => detailData(line, now)) },
    }, include: inventoryInclude });
    await recordAudit(prisma, {
      action: "Tạo phiếu kho v1",
      details: row.code || String(row.id),
      entityType: "INVENTORY_DOCUMENT",
      entityId: row.id,
      entityCode: row.code,
      userId,
      createdAt: now,
      changes: [
        ...snapshotFields(row, HEADER_AUDIT_FIELDS),
        ...diffLines([], row.inventorytransactiondetails, LINE_AUDIT_FIELDS),
      ],
    });
    return mapInventoryDocument(row);
  },
  async update(id: number, input: InventoryUpdateInput, userId: number) {
    await validateMaster(input.warehouseId, input.details.map(line => line.packagingId));
    return prisma.$transaction(async tx => {
      const current = await lockDocument(tx, id); assertVersion(current, input.version);
      if (!["DRAFT", "CANCELLED"].includes(current.documentStatus) || current.sourceModule !== "MANUAL_V1") throw new HttpError(409, "INVALID_STATUS", "Chỉ được sửa chứng từ kho V1 đang nháp hoặc đã hủy lưu");
      const before = await tx.inventorytransactions.findUnique({ where: { id }, include: inventoryInclude });
      if (!before) throw new HttpError(404, "INVENTORY_NOT_FOUND", "Không tìm thấy chứng từ kho");
      const now = nowIso();
      await tx.inventorytransactiondetails.deleteMany({ where: { transactionId: id } });
      const row = await tx.inventorytransactions.update({ where: { id }, data: {
        type: input.type, transaction_date: input.transactionDate, entry_date: input.type === "IMPORT" ? input.transactionDate : null,
        exit_date: input.type === "EXPORT" ? input.transactionDate : null, warehouseId: input.warehouseId,
        note: input.note, reason: input.reason, recipient: input.recipient, updatedAt: now, version: { increment: 1 },
        inventorytransactiondetails: { create: input.details.map(line => detailData(line, now)) },
      }, include: inventoryInclude });
      await syncOrderMaterialsFromIssue(tx, id, userId, now);
      await recordAudit(tx, {
        action: "Cập nhật phiếu kho v1",
        details: row.code || String(id),
        entityType: "INVENTORY_DOCUMENT",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: [
          ...diffFields(before, row, HEADER_AUDIT_FIELDS),
          ...diffLines(before.inventorytransactiondetails, row.inventorytransactiondetails, LINE_AUDIT_FIELDS),
        ],
      });
      return mapInventoryDocument(row);
    });
  },
  async post(id: number, version: number, userId: number) {
    return prisma.$transaction(async tx => {
      const current = await lockDocument(tx, id); assertVersion(current, version);
      if (!["DRAFT", "CANCELLED"].includes(current.documentStatus) || current.sourceModule !== "MANUAL_V1") throw new HttpError(409, "INVALID_STATUS", "Chứng từ không ở trạng thái nháp V1");
      const document = await tx.inventorytransactions.findUnique({ where: { id }, include: inventoryInclude });
      if (!document?.warehouseId) throw new HttpError(409, "MISSING_WAREHOUSE", "Chứng từ chưa có kho");
      // occurredAt theo ngày chứng từ (transaction_date), không phải ngày xử lý
      const occurredAt = new Date(`${document.transaction_date}T12:00:00.000Z`), now = nowIso();
      for (const line of document.inventorytransactiondetails) {
        if (!line.packagingId) throw new HttpError(409, "MISSING_ITEM", "Dòng chứng từ thiếu hàng hóa");
        const quantity = Number(line.quantity), balance = await lockBalance(tx, line.packagingId, document.warehouseId);
        await ensureOpening(tx, line.packagingId, document.warehouseId, balance);
        if (document.type === "EXPORT") {
          const available = await availableAtDate(tx, line.packagingId, document.warehouseId, occurredAt, balance);
          if (available < quantity) {
            throw new HttpError(409, "NEGATIVE_STOCK", `Không đủ tồn cho ${line.productpackagings?.sku || line.packagingId} tại ${document.warehouses?.name || `kho #${document.warehouseId}`} ngày ${document.transaction_date}: còn ${available.toFixed(3)}, cần ${quantity}`);
          }
        }
        const unitCost = document.type === "EXPORT" ? await averageCost(tx, line.packagingId, document.warehouseId) : Number(line.unitCost || 0);
        await tx.inventorytransactiondetails.update({ where: { id: line.id }, data: { unitCost: decimal(unitCost), totalValue: money(quantity * unitCost) } });
        await tx.productwarehouses.update({ where: { packagingId_warehouseId: { packagingId: line.packagingId, warehouseId: document.warehouseId } }, data: {
          stock_quantity: document.type === "IMPORT" ? { increment: quantity } : { decrement: quantity }, updatedAt: now,
        } });
        await tx.inventory_ledger.create({ data: {
          sourceType: "INVENTORY_DOCUMENT", sourceId: id, sourceLineId: line.id, documentCode: document.code || String(id),
          direction: document.type === "IMPORT" ? "IN" : "OUT", packagingId: line.packagingId, warehouseId: document.warehouseId,
          quantity: decimal(quantity), unitCost: decimal(unitCost), totalValue: money(quantity * unitCost), occurredAt, createdBy: userId,
        } });
      }
      // Lưu lại (từ đã hủy lưu): xóa dấu vết hủy, giữ nguyên bút toán đảo cũ để bù trừ
      const row = await tx.inventorytransactions.update({ where: { id }, data: { documentStatus: "POSTED", postedAt: occurredAt, postedBy: userId, cancelledAt: null, cancelledBy: null, cancelReason: null, reversalTransactionId: null, version: { increment: 1 }, updatedAt: now }, include: inventoryInclude });

      await syncOrderMaterialsFromIssue(tx, id, userId, now, { markActual: true });
      await recordAudit(tx, {
        action: "Lưu phiếu kho v1",
        details: row.code || String(id),
        entityType: "INVENTORY_DOCUMENT",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: [
          ...diffFields(document, row, HEADER_AUDIT_FIELDS),
          ...diffLines(document.inventorytransactiondetails, row.inventorytransactiondetails, LINE_AUDIT_FIELDS),
        ],
      });
      return mapInventoryDocument(row);
    }, { timeout: 30_000 });
  },
  async cancel(id: number, input: InventoryCancelInput, userId: number) {
    return prisma.$transaction(async tx => {
      const current = await lockDocument(tx, id); assertVersion(current, input.version);
      if (current.sourceModule !== "MANUAL_V1") throw new HttpError(409, "AUTO_DOCUMENT_NOT_CANCELLABLE", "Phiếu kho do chứng từ khác tự sinh, vui lòng hủy từ chứng từ gốc");
      if (current.documentStatus !== "POSTED") throw new HttpError(409, "INVALID_STATUS", "Chỉ được hủy phiếu kho đã lưu");
      const document = await tx.inventorytransactions.findUnique({ where: { id }, include: inventoryInclude });
      if (!document?.warehouseId) throw new HttpError(409, "MISSING_WAREHOUSE", "Chứng từ chưa có kho");
      const now = nowIso(), occurredAt = new Date();
      // Hủy phiếu: hoàn tồn theo đúng net ledger của chứng từ rồi xóa ledger.
      // Không sinh bút toán/chứng từ "Hủy phiếu kho" để không làm tăng số liệu nhập kho.
      await releasePostedLedger(tx, id);
      const row = await tx.inventorytransactions.update({ where: { id }, data: { documentStatus: "CANCELLED", cancelledAt: occurredAt.toISOString(), cancelledBy: userId, cancelReason: input.reason, version: { increment: 1 }, updatedAt: now }, include: inventoryInclude });
      await recordAudit(tx, {
        action: "Hủy phiếu kho v1",
        details: `${row.code}: ${input.reason}`,
        entityType: "INVENTORY_DOCUMENT",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: [
          ...diffFields(document, row, HEADER_AUDIT_FIELDS),
          { field: "cancelReason", label: FIELD_LABELS.reason, oldValue: null, newValue: input.reason },
        ],
      });
      return mapInventoryDocument(row);
    }, { timeout: 30_000 });
  },
  async unpost(id: number, version: number, userId: number) {
    return prisma.$transaction(async tx => {
      const current = await lockDocument(tx, id); assertVersion(current, version);
      if (current.sourceModule !== "MANUAL_V1") throw new HttpError(409, "AUTO_DOCUMENT_NOT_CANCELLABLE", "Phiếu kho do chứng từ khác tự sinh, vui lòng hủy lưu từ chứng từ gốc");
      if (current.documentStatus !== "POSTED") throw new HttpError(409, "INVALID_STATUS", "Chỉ được hủy lưu phiếu kho đã lưu");
      const document = await tx.inventorytransactions.findUnique({ where: { id }, include: inventoryInclude });
      if (!document?.warehouseId) throw new HttpError(409, "MISSING_WAREHOUSE", "Chứng từ chưa có kho");
      const now = nowIso();
      // Hủy lưu: hoàn tồn theo net ledger rồi xóa ledger cũ; khi lưu lại sẽ sinh ledger mới.
      await releasePostedLedger(tx, id);
      const row = await tx.inventorytransactions.update({ where: { id }, data: {
        documentStatus: "DRAFT", postedAt: null, postedBy: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
        version: { increment: 1 }, updatedAt: now,
      }, include: inventoryInclude });
      await recordAudit(tx, {
        action: "Hủy lưu phiếu kho v1",
        details: row.code || String(id),
        entityType: "INVENTORY_DOCUMENT",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: diffFields(document, row, HEADER_AUDIT_FIELDS),
      });
      return mapInventoryDocument(row);
    }, { timeout: 30_000 });
  },
  async delete(id: number, input: InventoryDeleteInput, userId: number) {
    return prisma.$transaction(async tx => {
      const current = await lockDocument(tx, id); assertVersion(current, input.version);
      if (current.documentStatus === "DRAFT") {
        await tx.production_order_document_links_v1.deleteMany({ where: { linkedId: BigInt(id) } });
        await tx.assembly_order_document_links.deleteMany({ where: { linkedId: BigInt(id) } });
        await tx.disassembly_order_document_links.deleteMany({ where: { linkedId: BigInt(id) } });
        await tx.inventorytransactiondetails.deleteMany({ where: { transactionId: id } });
        const row = await tx.inventorytransactions.delete({ where: { id } });
        await recordAudit(tx, {
          action: "Xóa phiếu kho v1",
          details: `${row.code}`,
          entityType: "INVENTORY_DOCUMENT",
          entityId: id,
          entityCode: row.code,
          userId,
          createdAt: nowIso(),
          changes: [{ field: "documentStatus", label: FIELD_LABELS.documentStatus, oldValue: current.documentStatus, newValue: "DELETED" }],
        });
        return { success: true, message: "Đã xóa phiếu kho" };
      }
      if (current.documentStatus !== "CANCELLED") throw new HttpError(409, "INVALID_STATUS", "Chỉ xóa được phiếu nháp hoặc phiếu đã hủy");
      if (current.sourceModule !== "MANUAL_V1") throw new HttpError(409, "AUTO_DOCUMENT_NOT_CANCELLABLE", "Phiếu tự sinh, vui lòng xóa từ chứng từ gốc");
      const now = nowIso();
      // Xóa ledger gốc + ledger đảo của chính phiếu này (tồn đã được hoàn khi hủy nên không đổi)
      await tx.inventory_ledger.deleteMany({ where: { sourceId: id, sourceType: { in: ["INVENTORY_DOCUMENT", "INVENTORY_DOCUMENT_CANCEL"] } } });
      // Dọn chứng từ đảo cũ (dữ liệu trước đây) — ledger đảo trỏ về phiếu gốc nên đã xóa ở trên
      const legacyReversals = await tx.inventorytransactions.findMany({ where: { reversalTransactionId: id }, select: { id: true } });
      for (const rev of legacyReversals) {
        await tx.inventorytransactiondetails.deleteMany({ where: { transactionId: rev.id } });
        await tx.inventorytransactions.delete({ where: { id: rev.id } });
      }
      // Gỡ liên kết lệnh sản xuất/lắp ráp/tháo dỡ
      await tx.production_order_document_links_v1.deleteMany({ where: { linkedId: BigInt(id) } });
      await tx.assembly_order_document_links.deleteMany({ where: { linkedId: BigInt(id) } });
      await tx.disassembly_order_document_links.deleteMany({ where: { linkedId: BigInt(id) } });
      await tx.inventorytransactiondetails.deleteMany({ where: { transactionId: id } });
      const row = await tx.inventorytransactions.delete({ where: { id } });
      await recordAudit(tx, {
        action: "Xóa phiếu kho đã hủy v1",
        details: `${row.code}`,
        entityType: "INVENTORY_DOCUMENT",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: [{ field: "documentStatus", label: FIELD_LABELS.documentStatus, oldValue: current.documentStatus, newValue: "DELETED" }],
      });
      return { success: true, message: "Đã xóa phiếu kho" };
    });
  },
  async balances(query: any) {
    const joinParams: any[] = [];
    const whereParams: any[] = [];
    let where = "WHERE 1=1";
    let netLedgerJoin = "";
    let quantityExpression = "COALESCE(pw.stock_quantity,0)";
    if (query.date) {
      netLedgerJoin = `LEFT JOIN (
        SELECT packagingId,warehouseId,
          SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END) net
        FROM inventory_ledger WHERE occurredAt>?
        GROUP BY packagingId,warehouseId
      ) l ON l.packagingId=pw.packagingId AND l.warehouseId=pw.warehouseId`;
      quantityExpression = "COALESCE(pw.stock_quantity,0)-COALESCE(l.net,0)";
      joinParams.push(endOfDay(query.date));
    }
    if (query.warehouseId) { where += " AND pw.warehouseId=?"; whereParams.push(query.warehouseId); }
    if (query.search) { where += " AND (pp.sku LIKE ? OR pp.name LIKE ? OR p.name LIKE ?)"; whereParams.push(`%${query.search}%`, `%${query.search}%`, `%${query.search}%`); }
    const rows = await prisma.$queryRawUnsafe<any[]>(`SELECT pw.packagingId,pw.warehouseId,${quantityExpression} quantity,
      pp.sku,pp.name packagingName,pp.unit,p.name productName,w.name warehouseName
      FROM productwarehouses pw JOIN productpackagings pp ON pp.id=pw.packagingId JOIN products p ON p.id=pp.productId
      JOIN warehouses w ON w.id=pw.warehouseId ${netLedgerJoin} ${where} ORDER BY w.name,p.name,pp.name`, ...joinParams, ...whereParams);
    return rows.map(row => ({ ...row, quantity: Number(row.quantity) }));
  },
  async reconciliation(query: any) {
    const params: any[] = [];
    let filter = "";
    if (query.warehouseId) { filter = "WHERE x.warehouseId=?"; params.push(query.warehouseId); }
    const rows = await prisma.$queryRawUnsafe<any[]>(`SELECT x.*, ROUND(x.actualQuantity-x.expectedQuantity,4) difference FROM (
      SELECT pw.packagingId,pw.warehouseId,pp.sku,p.name productName,pp.name packagingName,w.name warehouseName,
        COALESCE(pw.stock_quantity,0) actualQuantity,
        COALESCE(ob.quantity,0)+COALESCE(l.netQuantity,0) expectedQuantity
      FROM productwarehouses pw JOIN productpackagings pp ON pp.id=pw.packagingId JOIN products p ON p.id=pp.productId
      JOIN warehouses w ON w.id=pw.warehouseId
      LEFT JOIN inventory_ledger_opening_balances ob ON ob.packagingId=pw.packagingId AND ob.warehouseId=pw.warehouseId
      LEFT JOIN (SELECT packagingId,warehouseId,SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END) netQuantity
        FROM inventory_ledger GROUP BY packagingId,warehouseId) l ON l.packagingId=pw.packagingId AND l.warehouseId=pw.warehouseId
    ) x ${filter} ORDER BY ABS(x.actualQuantity-x.expectedQuantity) DESC,x.warehouseName,x.productName`, ...params);
    const data = rows.map(row => ({ ...row, actualQuantity: Number(row.actualQuantity), expectedQuantity: Number(row.expectedQuantity), difference: Number(row.difference) }));
    return { data, summary: { total: data.length, mismatches: data.filter(row => Math.abs(row.difference) > 0.0001).length } };
  },
};

export const stocktakeService = {
  async list(query: any) {
    const where: Prisma.stocktakesWhereInput = { ...(query.status ? { status: query.status } : {}), ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}) };
    const [rows, total] = await Promise.all([inventoryRepository.stocktakeList(where, (query.page - 1) * query.limit, query.limit), inventoryRepository.stocktakeCount(where)]);
    return { data: rows.map(mapStocktake), meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
  },
  async get(id: number) {
    const row = await inventoryRepository.stocktakeById(id); if (!row) throw new HttpError(404, "STOCKTAKE_NOT_FOUND", "Không tìm thấy phiếu kiểm kê");
    return mapStocktake(row);
  },
  async create(input: StocktakeDraftInput, userId: number) {
    await validateMaster(input.warehouseId, input.details.map(line => line.packagingId));
    const now = nowIso();
    const generatedCode = await nextDocumentCode("stocktake");
    const row = await prisma.$transaction(async tx => {
      const details = [];
      for (const line of input.details) {
        const expected = await balanceAtDate(tx, line.packagingId, input.warehouseId, input.date);
        details.push({ packagingId: line.packagingId, expected_qty: expected, actual_qty: line.actualQuantity, difference: line.actualQuantity - expected });
      }
      const created = await tx.stocktakes.create({ data: { code: generatedCode, date: input.date, status: "DRAFT", note: input.note, warehouseId: input.warehouseId, createdBy: userId, createdAt: now, stocktake_details: { create: details } }, include: stocktakeInclude });
      await recordAudit(tx, {
        action: "Tạo kiểm kê v1",
        details: created.code || String(created.id),
        entityType: "STOCKTAKE",
        entityId: created.id,
        entityCode: created.code,
        userId,
        createdAt: now,
        changes: [
          ...snapshotFields(created, STOCKTAKE_HEADER_FIELDS),
          ...diffLines([], created.stocktake_details, STOCKTAKE_LINE_FIELDS),
        ],
      });
      return created;
    });
    return mapStocktake(row);
  },
  async update(id: number, input: StocktakeUpdateInput, userId: number) {
    await validateMaster(input.warehouseId, input.details.map(line => line.packagingId));
    return prisma.$transaction(async tx => {
      const current = await lockStocktake(tx, id); assertVersion(current, input.version);
      if (current.status !== "DRAFT") throw new HttpError(409, "INVALID_STATUS", "Chỉ được sửa kiểm kê nháp");
      const existing = await tx.stocktakes.findUnique({ where: { id }, include: { stocktake_details: true } });
      if (!existing) throw new HttpError(404, "STOCKTAKE_NOT_FOUND", "Không tìm thấy phiếu kiểm kê");
      // Bản nháp không được còn phiếu điều chỉnh; dọn dữ liệu cũ nếu có.
      await deleteStocktakeDocuments(tx, id);
      const details = [];
      for (const line of input.details) {
        // Luôn chụp lại tồn sổ theo ngày kiểm kê để sửa được snapshot cũ bị sai ngày.
        const expected = await balanceAtDate(tx, line.packagingId, input.warehouseId, input.date);
        details.push({ packagingId: line.packagingId, expected_qty: expected, actual_qty: line.actualQuantity, difference: line.actualQuantity - expected });
      }
      await tx.stocktake_details.deleteMany({ where: { stocktakeId: id } });
      const row = await tx.stocktakes.update({ where: { id }, data: { date: input.date, note: input.note, warehouseId: input.warehouseId, adjustmentTransactionId: null, reversalTransactionId: null, version: { increment: 1 }, stocktake_details: { create: details } }, include: stocktakeInclude });
      await recordAudit(tx, {
        action: "Cập nhật kiểm kê v1",
        details: row.code || String(id),
        entityType: "STOCKTAKE",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: nowIso(),
        changes: [
          ...diffFields(existing, row, STOCKTAKE_HEADER_FIELDS),
          ...diffLines(existing.stocktake_details, row.stocktake_details, STOCKTAKE_LINE_FIELDS),
        ],
      });
      return mapStocktake(row);
    });
  },
  async complete(id: number, version: number, userId: number) {
    return prisma.$transaction(async tx => {
      const current = await lockStocktake(tx, id); assertVersion(current, version);
      if (current.status !== "DRAFT") throw new HttpError(409, "INVALID_STATUS", "Phiếu kiểm kê không ở trạng thái nháp");
      const document = await tx.stocktakes.findUnique({ where: { id }, include: stocktakeInclude });
      if (!document?.warehouseId) throw new HttpError(409, "MISSING_WAREHOUSE", "Phiếu kiểm kê chưa chọn kho");
      const warehouseId = document.warehouseId;
      const dateKey = document.date || nowIso().slice(0, 10);
      const positive: any[] = [], negative: any[] = [];
      for (const line of document.stocktake_details) {
        if (!line.packagingId) continue;
        // Đối chiếu với tồn sổ tại ngày kiểm kê, không phải tồn hiện tại.
        const bookAtDate = await balanceAtDate(tx, line.packagingId, warehouseId, dateKey);
        if (Math.abs(bookAtDate - Number(line.expected_qty || 0)) > 0.0001) throw new HttpError(409, "BOOK_STOCK_CHANGED", `Tồn sổ sách của ${line.productpackagings?.sku || line.packagingId} tại ngày ${dateKey} đã thay đổi; hãy tải lại kiểm kê`);
        const difference = Number(line.actual_qty || 0) - bookAtDate;
        if (difference > 0.0001) positive.push({ line, quantity: difference });
        if (difference < -0.0001) negative.push({ line, quantity: Math.abs(difference) });
      }
      const now = nowIso();
      // occurredAt theo ngày kiểm kê (date), không phải ngày xử lý
      const occurredAt = new Date(`${dateKey}T12:00:00.000Z`);
      const postGroup = async (type: "IMPORT" | "EXPORT", lines: any[]) => {
        if (!lines.length) return;
        const scope = type === "IMPORT" ? "inventory_import" : "inventory_export";
        const txCode = await nextDocumentCode(scope);
        const header = await tx.inventorytransactions.create({ data: { code: txCode, type, transaction_date: document.date || now.slice(0, 10), entry_date: type === "IMPORT" ? document.date : null, exit_date: type === "EXPORT" ? document.date : null, warehouseId, note: `Điều chỉnh kiểm kê ${document.code}`, reason: "Kiểm kê v1", createdBy: userId, createdAt: now, updatedAt: now, documentStatus: "POSTED", postedAt: occurredAt, postedBy: userId, sourceModule: "STOCKTAKE_V1" } });
        for (const item of lines) {
          const packagingId = Number(item.line.packagingId);
          const unitCost = await averageCost(tx, packagingId, warehouseId);
          await tx.inventorytransactiondetails.create({ data: { transactionId: header.id, packagingId, quantity: item.quantity, unitCost: decimal(unitCost), totalValue: money(item.quantity * unitCost), note: document.code, createdAt: now, updatedAt: now } });
          const balance = await lockBalance(tx, packagingId, warehouseId); await ensureOpening(tx, packagingId, warehouseId, balance);
          if (type === "EXPORT" && balance < item.quantity) throw new HttpError(409, "NEGATIVE_STOCK", "Điều chỉnh kiểm kê làm âm kho");
          await tx.productwarehouses.update({ where: { packagingId_warehouseId: { packagingId, warehouseId } }, data: { stock_quantity: type === "IMPORT" ? { increment: item.quantity } : { decrement: item.quantity }, updatedAt: now } });
          await tx.inventory_ledger.create({ data: { sourceType: "STOCKTAKE", sourceId: id, sourceLineId: item.line.id, documentCode: document.code || String(id), direction: type === "IMPORT" ? "IN" : "OUT", packagingId, warehouseId, quantity: decimal(item.quantity), unitCost: decimal(unitCost), totalValue: money(item.quantity * unitCost), occurredAt, createdBy: userId } });
        }
        await tx.stocktake_document_links_v1.create({ data: { stocktakeId: id, linkType: type === "IMPORT" ? "ADJUSTMENT_IMPORT" : "ADJUSTMENT_EXPORT", linkedId: BigInt(header.id), linkedCode: txCode } });
      };
      await postGroup("IMPORT", positive); await postGroup("EXPORT", negative);
      const row = await tx.stocktakes.update({ where: { id }, data: { status: "COMPLETED", completedAt: occurredAt, completedBy: userId, version: { increment: 1 } }, include: stocktakeInclude });
      await recordAudit(tx, {
        action: "Chốt kiểm kê v1",
        details: row.code || String(id),
        entityType: "STOCKTAKE",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: diffFields(document, row, STOCKTAKE_HEADER_FIELDS),
      });
      return mapStocktake(row);
    }, { timeout: 30_000 });
  },
  async cancel(id: number, input: InventoryCancelInput, userId: number, force = false) {
    return prisma.$transaction(async tx => {
      const current = await lockStocktake(tx, id); assertVersion(current, input.version);
      if (current.status !== "COMPLETED") throw new HttpError(409, "INVALID_STATUS", "Chỉ được hủy kiểm kê đã chốt");
      const document = await tx.stocktakes.findUnique({ where: { id }, include: stocktakeInclude });
      if (!document?.warehouseId) throw new HttpError(409, "MISSING_WAREHOUSE", "Phiếu kiểm kê chưa có kho");
      const now = nowIso(), occurredAt = new Date();
      // Hoàn nguyên đúng phần chênh lệch kiểm kê đang còn hiệu lực, rồi xóa ledger
      // kiểm kê để không còn bút toán treo sau khi phiếu đã hủy.
      await releaseStocktakeLedger(tx, id, force);
      await deleteStocktakeDocuments(tx, id);
      const row = await tx.stocktakes.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: occurredAt, cancelledBy: userId, cancelReason: input.reason, adjustmentTransactionId: null, reversalTransactionId: null, version: { increment: 1 } }, include: stocktakeInclude });
      await recordAudit(tx, {
        action: "Hủy kiểm kê v1",
        details: `${row.code}: ${input.reason}`,
        entityType: "STOCKTAKE",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: [
          ...diffFields(document, row, STOCKTAKE_HEADER_FIELDS),
          { field: "cancelReason", label: FIELD_LABELS.reason, oldValue: null, newValue: input.reason },
        ],
      });
      return mapStocktake(row);
    }, { timeout: 30_000 });
  },
  async unpost(id: number, version: number, userId: number, force = false) {
    return prisma.$transaction(async tx => {
      const current = await lockStocktake(tx, id); assertVersion(current, version);
      if (current.status !== "COMPLETED") throw new HttpError(409, "INVALID_STATUS", "Chỉ được hủy lưu kiểm kê đã chốt");
      const document = await tx.stocktakes.findUnique({ where: { id }, include: stocktakeInclude });
      if (!document?.warehouseId) throw new HttpError(409, "MISSING_WAREHOUSE", "Phiếu kiểm kê chưa có kho");
      const now = nowIso();
      // Hủy lưu = trả tồn kho về trạng thái trước khi chốt kiểm kê và dọn toàn bộ
      // phiếu nhập/xuất điều chỉnh tự sinh, tránh còn sót "phiếu xuất" trong danh sách.
      await releaseStocktakeLedger(tx, id, force);
      await deleteStocktakeDocuments(tx, id);
      const row = await tx.stocktakes.update({ where: { id }, data: {
        status: "DRAFT", completedAt: null, completedBy: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
        adjustmentTransactionId: null, reversalTransactionId: null,
        version: { increment: 1 },
      }, include: stocktakeInclude });
      await recordAudit(tx, {
        action: "Hủy lưu kiểm kê v1",
        details: row.code || String(id),
        entityType: "STOCKTAKE",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: now,
        changes: diffFields(document, row, STOCKTAKE_HEADER_FIELDS),
      });
      return mapStocktake(row);
    }, { timeout: 30_000 });
  },
  async delete(id: number, input: InventoryDeleteInput, userId: number) {
    return prisma.$transaction(async tx => {
      const current = await lockStocktake(tx, id); assertVersion(current, input.version);
      if (current.status !== "DRAFT") throw new HttpError(409, "INVALID_STATUS", "Chỉ được xóa phiếu kiểm kê nháp");
      // Dọn phiếu điều chỉnh còn sót lại từ dữ liệu cũ (nếu có) trước khi xóa nháp.
      await deleteStocktakeDocuments(tx, id);
      await tx.stocktake_details.deleteMany({ where: { stocktakeId: id } });
      const row = await tx.stocktakes.delete({ where: { id } });
      await recordAudit(tx, {
        action: "Xóa phiếu kiểm kê v1",
        details: `${row.code}`,
        entityType: "STOCKTAKE",
        entityId: id,
        entityCode: row.code,
        userId,
        createdAt: nowIso(),
        changes: [{ field: "status", label: FIELD_LABELS.status, oldValue: current.status, newValue: "DELETED" }],
      });
      return { success: true, message: "Đã xóa phiếu kiểm kê" };
    });
  },
};