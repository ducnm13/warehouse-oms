import type { ProductionCancelInput, ProductionCompleteInput, ProductionConfirmInput, ProductionDeleteInput, ProductionDraftInput, ProductionUpdateInput } from "@challenge/contracts";
import { z } from "zod";
import { resolveDocumentCode } from "../../common/document-code";
import { HttpError } from "../../common/http-error";
import { mapProduction } from "./production.mapper";
import { decimal as dec, money as cash } from "@challenge/database";
import { prisma, productionInclude, productionRepository } from "./production.repository";
import { resolveProductionDocumentStatuses } from "./production-status";
import { FIELD_LABELS, diffFields, diffLines, recordAudit, snapshotFields, type AuditField } from "../../common/audit";
const now = () => new Date().toISOString();

const HEADER_AUDIT_FIELDS: AuditField[] = [
  { key: "code", label: FIELD_LABELS.code },
  { key: "warehouseId", label: FIELD_LABELS.warehouseId },
  { key: "order_date", label: "Ngày lệnh" },
  { key: "mfg_date", label: "Ngày sản xuất" },
  { key: "exp_date", label: "Hạn sử dụng" },
  { key: "batch_number", label: FIELD_LABELS.batchNumber },
  { key: "note", label: FIELD_LABELS.note },
  { key: "total_powder_kg", label: "Tổng bột (kg)" },
  { key: "target_sachets", label: "Mục tiêu gói" },
  { key: "total_sachets", label: "Tổng gói" },
  { key: "loss_percent", label: "Tỷ lệ hao hụt" },
  { key: "status", label: FIELD_LABELS.status },
];
const OUTPUT_AUDIT_FIELDS: AuditField[] = [
  { key: "packagingId", label: FIELD_LABELS.packagingId },
  { key: "quantity", label: "Số lượng kế hoạch" },
  { key: "actual_quantity", label: "Số lượng thực tế" },
  { key: "allocation_percent", label: "Tỷ lệ phân bổ" },
  { key: "unitCost", label: FIELD_LABELS.unitCost },
  { key: "totalValue", label: "Thành tiền" },
  { key: "note", label: FIELD_LABELS.note },
];
const MATERIAL_AUDIT_FIELDS: AuditField[] = [
  { key: "packagingId", label: FIELD_LABELS.packagingId },
  { key: "plannedQuantity", label: "Số lượng kế hoạch" },
  { key: "actualQuantity", label: "Số lượng thực tế" },
  { key: "unitCost", label: FIELD_LABELS.unitCost },
  { key: "totalValue", label: "Thành tiền" },
];

const addMonths = (dateStr: string, months: number) => {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
};
const shelfLifeOf = (pkg: any) => pkg?.shelfLifeMonths ?? pkg?.products?.shelfLifeMonths ?? 24;

async function inventoryDoc(tx: any, data: { code: string; type: "IMPORT" | "EXPORT"; date: string; warehouseId: number; note: string; sourceModule: string; userId: number }) {
  const at = new Date(), t = now();
  return tx.inventorytransactions.create({
    data: {
      code: data.code, type: data.type, transaction_date: data.date,
      entry_date: data.type === "IMPORT" ? data.date : null,
      exit_date: data.type === "EXPORT" ? data.date : null,
      warehouseId: data.warehouseId, note: data.note, reason: "Sản xuất V1",
      createdBy: data.userId, createdAt: t, updatedAt: t,
      documentStatus: "POSTED", postedAt: at, postedBy: data.userId, sourceModule: data.sourceModule
    }
  });
}

async function lock(tx: any, id: number) {
  const r = await tx.$queryRawUnsafe("SELECT id,status,version,sourceModule FROM productionorders WHERE id=? FOR UPDATE", id) as any[];
  if (!r[0] || r[0].sourceModule !== "PRODUCTION_V1") throw new HttpError(404, "PRODUCTION_NOT_FOUND", "Không tìm thấy lệnh sản xuất V1");
  return r[0];
}

const ver = (r: any, v: number) => { if (Number(r.version) !== v) throw new HttpError(409, "VERSION_CONFLICT", "Dữ liệu đã thay đổi") };

async function bal(tx: any, p: number, w: number) {
  await tx.$executeRawUnsafe("INSERT INTO productwarehouses(packagingId,warehouseId,stock_quantity,updatedAt) VALUES(?,?,0,?) ON DUPLICATE KEY UPDATE updatedAt=updatedAt", p, w, now());
  const r = await tx.$queryRawUnsafe("SELECT stock_quantity FROM productwarehouses WHERE packagingId=? AND warehouseId=? FOR UPDATE", p, w) as any[];
  return Number(r[0]?.stock_quantity || 0);
}

async function opening(tx: any, p: number, w: number, b: number) {
  const r = await tx.$queryRawUnsafe("SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END),0) net FROM inventory_ledger WHERE packagingId=? AND warehouseId=?", p, w) as any[];
  await tx.inventory_ledger_opening_balances.upsert({
    where: { packagingId_warehouseId: { packagingId: p, warehouseId: w } },
    create: { packagingId: p, warehouseId: w, quantity: dec(b - Number(r[0].net)) },
    update: {}
  });
}

async function cost(tx: any, p: number, w: number) {
  const r = await tx.$queryRawUnsafe("SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END),0) q,COALESCE(SUM(CASE WHEN direction='IN' THEN totalValue ELSE -totalValue END),0) v FROM inventory_ledger WHERE packagingId=? AND warehouseId=?", p, w) as any[];
  return Number(r[0].q) > 0 ? Number(r[0].v) / Number(r[0].q) : 0;
}

async function snapshot(tx: any, orderId: number, outputs: any[]) {
  const map = new Map<number, { qty: number; unit: string }>();
  const allocation = outputs.reduce((s, x) => s + Number(x.allocationPercent || 0), 0);
  if (allocation > 0.005 && Math.abs(allocation - 100) > 0.005) throw new HttpError(422, "ALLOCATION_INVALID", "Tổng tỷ lệ phân bổ phải bằng 100% hoặc tất cả bằng 0 để phân bổ theo sản lượng");
  for (const o of outputs) {
    const output = await tx.productpackagings.findUnique({ where: { id: o.packagingId } });
    if (!output) throw new HttpError(422, "OUTPUT_NOT_FOUND", `Mã thành phẩm ${o.packagingId} không tồn tại`);
    const bs = await tx.product_boms.findMany({ where: { productPackagingId: o.packagingId } });
    if (!bs.length) throw new HttpError(422, "BOM_REQUIRED", `Mã ${o.packagingId} chưa có định mức BOM`);
    for (const b of bs) {
      if (!b.materialPackagingId) continue;
      const key = b.materialPackagingId;
      const existing = map.get(key);
      const qty = Number(b.quantity || 0) * o.plannedQuantity;
      if (existing) {
        map.set(key, { qty: existing.qty + qty, unit: b.unit || "" });
      } else {
        map.set(key, { qty, unit: b.unit || "" });
      }
    }
  }
  if (!map.size) throw new HttpError(422, "BOM_REQUIRED", "Lệnh chưa có nguyên vật liệu snapshot");
  await tx.production_order_materials_v1.createMany({ data: [...map].map(([packagingId, value]) => ({ orderId, packagingId, plannedQuantity: dec(value.qty), unit: value.unit || null })) });
}

const convertMaterialUnit = (value: number, fromUnit: string, toUnit: string) => {
  const normalize = (u: string) => (u || "").toLowerCase().replace(/[^a-z]/g, "");
  const from = normalize(fromUnit);
  const to = normalize(toUnit);
  if (!from || !to || from === to) return value;
  const massFrom = ["g", "gram", "gr"].includes(from);
  const massTo = ["g", "gram", "gr"].includes(to);
  const kgFrom = ["kg", "kilogram", "kilo"].includes(from);
  const kgTo = ["kg", "kilogram", "kilo"].includes(to);
  const mlFrom = ["ml", "mililit"].includes(from);
  const mlTo = ["ml", "mililit"].includes(to);
  const lFrom = ["l", "lit", "liter"].includes(from);
  const lTo = ["l", "lit", "liter"].includes(to);
  if (massFrom && kgTo) return value / 1000;
  if (kgFrom && massTo) return value * 1000;
  if (mlFrom && lTo) return value / 1000;
  if (lFrom && mlTo) return value * 1000;
  return value;
};

async function saveMaterials(
  tx: any,
  orderId: number,
  outputs: any[],
  materials?: Array<{ packagingId: number; plannedQuantity: number; unit?: string }>,
) {
  if (materials?.length) {
    const aggregated = new Map<number, { packagingId: number; plannedQuantity: number; unit?: string }>();
    for (const material of materials) {
      const current = aggregated.get(material.packagingId);
      if (current) {
        current.plannedQuantity += material.plannedQuantity;
        if (!current.unit) current.unit = material.unit;
      } else {
        aggregated.set(material.packagingId, { ...material });
      }
    }
    const rows = [...aggregated.values()];
    const ids = rows.map(m => m.packagingId);
    const packages = await tx.productpackagings.findMany({ where: { id: { in: ids } } });
    const packageMap = new Map<number, any>(packages.map((p: any) => [Number(p.id), p]));
    const missing = ids.filter(id => !packageMap.has(id));
    if (missing.length) throw new HttpError(422, "MATERIAL_NOT_FOUND", `Nguyên vật liệu ${missing.join(", ")} không tồn tại`);
    await tx.production_order_materials_v1.createMany({
      data: rows.map(m => ({
        orderId,
        packagingId: m.packagingId,
        plannedQuantity: dec(m.plannedQuantity),
        unit: m.unit || packageMap.get(m.packagingId)?.unit || null,
      })),
    });
    return;
  }
  await snapshot(tx, orderId, outputs);
}

async function syncLinkedIssueMaterials(tx: any, orderId: number, userId: number, at: string) {
  const order = await tx.productionorders.findUnique({
    where: { id: orderId },
    include: {
      production_order_materials_v1: true,
      production_order_document_links_v1: true,
    },
  });
  if (!order) return;
  const issueLink = order.production_order_document_links_v1.find((link: any) => link.linkType === "INVENTORY_ISSUE");
  if (!issueLink) return;
  const document = await tx.inventorytransactions.findUnique({
    where: { id: Number(issueLink.linkedId) },
    include: { inventorytransactiondetails: true },
  });
  if (!document || document.documentStatus !== "DRAFT") return;

  const materials = order.production_order_materials_v1;
  if (!materials.length) return;
  const ids = materials.map((material: any) => material.packagingId);
  const [packages, prices] = await Promise.all([
    tx.productpackagings.findMany({ where: { id: { in: ids } } }),
    tx.product_prices.findMany({ where: { packagingId: { in: ids }, priceType: "COST" } }),
  ]);
  const packageMap = new Map<number, any>(packages.map((pkg: any) => [Number(pkg.id), pkg]));
  const priceMap = new Map<number, number>(prices.map((price: any) => [Number(price.packagingId), Number(price.price || 0)]));
  const existingCost = new Map<number, number>(
    document.inventorytransactiondetails.map((line: any) => [Number(line.packagingId), Number(line.unitCost || 0)]),
  );
  const rows = materials.map((material: any) => {
    const pkg = packageMap.get(Number(material.packagingId));
    const materialUnit = material.unit || pkg?.unit || "";
    const pkgUnit = pkg?.unit || materialUnit;
    const quantity = convertMaterialUnit(Number(material.plannedQuantity), materialUnit, pkgUnit);
    const unitCost = existingCost.get(Number(material.packagingId)) || priceMap.get(Number(material.packagingId)) || 0;
    return {
      transactionId: document.id,
      packagingId: material.packagingId,
      quantity: Number(quantity.toFixed(3)),
      unitCost: dec(unitCost),
      totalValue: cash(quantity * unitCost),
      note: order.code,
      createdAt: at,
      updatedAt: at,
    };
  });
  await tx.inventorytransactiondetails.deleteMany({ where: { transactionId: document.id } });
  await tx.inventorytransactiondetails.createMany({ data: rows });
  await tx.inventorytransactions.update({
    where: { id: document.id },
    data: { version: { increment: 1 }, updatedAt: at },
  });
  await recordAudit(tx, {
    action: "Đồng bộ NVL sang phiếu xuất kho",
    details: `${order.code} → ${document.code || document.id}`,
    entityType: "PRODUCTION_ORDER",
    entityId: order.id,
    entityCode: order.code,
    userId,
    createdAt: at,
    changes: [{
      field: "inventoryIssue",
      label: "Phiếu xuất kho NVL",
      oldValue: null,
      newValue: document.code || String(document.id),
    }],
  });
}

export async function syncOrderMaterialsFromIssue(
  tx: any,
  issueDocumentId: number,
  userId: number,
  at: string,
  options: { markActual?: boolean } = {},
) {
  const link = await tx.production_order_document_links_v1.findFirst({
    where: { linkType: "INVENTORY_ISSUE", linkedId: BigInt(issueDocumentId) },
  });
  if (!link) return null;

  const document = await tx.inventorytransactions.findUnique({
    where: { id: issueDocumentId },
    include: { inventorytransactiondetails: { include: { productpackagings: true } } },
  });
  if (!document || document.documentStatus === "CANCELLED") return null;

  const order = await tx.productionorders.findUnique({ where: { id: Number(link.orderId) } });
  if (!order) return null;

  const details = document.inventorytransactiondetails.filter((line: any) => line.packagingId);
  const keepIds = [...new Set(details.map((line: any) => Number(line.packagingId)))];
  await tx.production_order_materials_v1.deleteMany({
    where: { orderId: order.id, ...(keepIds.length ? { packagingId: { notIn: keepIds } } : {}) },
  });

  for (const line of details) {
    const packagingId = Number(line.packagingId);
    const quantity = Number(line.quantity || 0);
    const unitCost = Number(line.unitCost || 0);
    const base = {
      plannedQuantity: dec(quantity),
      unitCost: dec(unitCost),
      totalValue: cash(quantity * unitCost),
      unit: line.productpackagings?.unit || null,
    };
    await tx.production_order_materials_v1.upsert({
      where: { orderId_packagingId: { orderId: order.id, packagingId } },
      create: {
        orderId: order.id,
        packagingId,
        ...base,
        actualQuantity: dec(options.markActual ? quantity : 0),
        createdAt: new Date(at),
      },
      update: {
        ...base,
        ...(options.markActual ? { actualQuantity: dec(quantity) } : {}),
      },
    });
  }

  await tx.productionorders.update({
    where: { id: order.id },
    data: { version: { increment: 1 }, updatedAt: at },
  });
  await recordAudit(tx, {
    action: "Đồng bộ NVL từ phiếu xuất kho",
    details: `${order.code} <- ${document.code || document.id}`,
    entityType: "PRODUCTION_ORDER",
    entityId: order.id,
    entityCode: order.code,
    userId,
    createdAt: at,
    changes: [{
      field: "materialsSyncSource",
      label: "Nguồn đồng bộ NVL",
      oldValue: null,
      newValue: document.code || String(document.id),
    }],
  });
  return { orderId: Number(order.id) };
}

async function mapProductionWithDocuments(db: any, rows: any[]) {
  const statuses = await resolveProductionDocumentStatuses(db, rows);
  return rows.map(row => ({ ...mapProduction(row), documentStatus: statuses.get(row.id) || "DRAFT" }));
}

async function mapOneProductionWithDocuments(db: any, row: any) {
  return (await mapProductionWithDocuments(db, [row]))[0];
}

export const productionService = {
  async list(q: any) {
    const dateFilter = q.from || q.to
      ? { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) }
      : q.month ? { startsWith: q.month } : null;
    const where: any = { sourceModule: "PRODUCTION_V1", ...(q.status ? { status: q.status } : {}), ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}), ...(dateFilter ? { order_date: dateFilter } : {}), ...(q.search ? { OR: [{ code: { contains: q.search } }, { batch_number: { contains: q.search } }] } : {}) };
    const [r, total] = await Promise.all([productionRepository.list(where, (q.page - 1) * q.limit, q.limit), productionRepository.count(where)]);
    return { data: await mapProductionWithDocuments(prisma, r), meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) } };
  },
  async get(id: number) {
    const r = await productionRepository.find(id);
    if (!r || r.sourceModule !== "PRODUCTION_V1") throw new HttpError(404, "PRODUCTION_NOT_FOUND", "Không tìm thấy lệnh");
    return mapOneProductionWithDocuments(prisma, r);
  },
  async create(i: ProductionDraftInput, u: number) {
    return prisma.$transaction(async tx => {
      const wh = await tx.warehouses.findUnique({ where: { id: i.warehouseId } });
      if (!wh) throw new HttpError(422, "WAREHOUSE_NOT_FOUND", "Kho không tồn tại");
      const firstOutput = await tx.productpackagings.findUnique({ where: { id: i.outputs[0].packagingId }, include: { products: true } });
      if (!firstOutput) throw new HttpError(422, "OUTPUT_NOT_FOUND", "Mã thành phẩm không tồn tại");
      const code = await resolveDocumentCode("production", (i as any).code);
      const t = now();
      const r = await tx.productionorders.create({
        data: {
          code, productId: firstOutput.productId, warehouseId: i.warehouseId, order_date: i.orderDate,
          mfg_date: i.mfgDate, exp_date: addMonths(i.mfgDate, shelfLifeOf(firstOutput)), batch_number: i.batchNumber || null, note: i.note || null,
          total_powder_kg: i.totalPowderKg, target_sachets: i.targetSachets,
          total_sachets: i.outputs.reduce((s, x) => s + x.plannedQuantity, 0),
          loss_percent: i.lossPercent, status: "DRAFT", sourceModule: "PRODUCTION_V1",
          createdBy: u, createdAt: t, updatedAt: t,
          productiondetails: { create: i.outputs.map(x => ({ packagingId: x.packagingId, quantity: x.plannedQuantity, allocation_percent: x.allocationPercent, note: x.note, createdAt: t, updatedAt: t })) }
        }, include: productionInclude
      });
      await saveMaterials(tx, r.id, i.outputs, i.materials);
      await syncLinkedIssueMaterials(tx, r.id, u, t);
      const after = await tx.productionorders.findUnique({ where: { id: r.id }, include: productionInclude });
      await recordAudit(tx, {
        action: "Tạo lệnh sản xuất v1",
        details: r.code,
        entityType: "PRODUCTION_ORDER",
        entityId: r.id,
        entityCode: r.code,
        userId: u,
        createdAt: t,
        changes: [
          ...snapshotFields(after, HEADER_AUDIT_FIELDS),
          ...diffLines([], after?.productiondetails, OUTPUT_AUDIT_FIELDS, "outputs"),
        ],
      });
      return mapOneProductionWithDocuments(tx, after);
    });
  },
  async update(id: number, i: ProductionUpdateInput, u: number) {
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); ver(r, i.version);
      if (!["DRAFT", "IN_PROGRESS"].includes(r.status)) throw new HttpError(409, "INVALID_STATUS", "Chỉ sửa lệnh nháp hoặc đang sản xuất");
      const before = await tx.productionorders.findUnique({ where: { id }, include: productionInclude });
      const t = now();
      if (r.status === "DRAFT") {
        await tx.productiondetails.deleteMany({ where: { orderId: id } });
        const hasMaterials = Array.isArray(i.materials) && i.materials.length > 0;
        if (hasMaterials) {
          await tx.production_order_materials_v1.deleteMany({ where: { orderId: id } });
        }
        const firstOutput = await tx.productpackagings.findUnique({ where: { id: i.outputs[0].packagingId }, include: { products: true } });
        await tx.productionorders.update({
          where: { id },
          data: {
            productId: firstOutput?.productId, warehouseId: i.warehouseId, order_date: i.orderDate,
            mfg_date: i.mfgDate, exp_date: addMonths(i.mfgDate, shelfLifeOf(firstOutput)), batch_number: i.batchNumber || null, note: i.note || null,
            total_powder_kg: i.totalPowderKg, target_sachets: i.targetSachets,
            total_sachets: i.outputs.reduce((s, x) => s + x.plannedQuantity, 0),
            loss_percent: i.lossPercent, version: { increment: 1 }, updatedAt: t,
            productiondetails: { create: i.outputs.map(x => ({ packagingId: x.packagingId, quantity: x.plannedQuantity, allocation_percent: x.allocationPercent, note: x.note, createdAt: t, updatedAt: t })) }
          }
        });
        if (hasMaterials) {
          await saveMaterials(tx, id, i.outputs, i.materials);
        } else {
          // Không gửi kèm định mức NVL (ví dụ chỉ sửa số lượng/header ở trang
          // Quản lý sản xuất): giữ nguyên định mức người dùng đã chỉnh tay.
          // Chỉ snapshot BOM khi lệnh chưa có dòng NVL nào.
          const materialCount = await tx.production_order_materials_v1.count({ where: { orderId: id } });
          if (materialCount === 0) {
            await saveMaterials(tx, id, i.outputs, undefined);
          }
        }
        await syncLinkedIssueMaterials(tx, id, u, t);
      } else {
        // Đang sản xuất: sửa thông tin mẻ + bổ sung (mã lệnh, kho, ngày tạo), giữ nguyên dòng chi tiết & số thực tế đã nhập
        const firstOutput = await tx.productpackagings.findUnique({ where: { id: i.outputs[0].packagingId }, include: { products: true } });
        await tx.productionorders.update({
          where: { id },
          data: {
            ...(i.code ? { code: i.code } : {}),
            warehouseId: i.warehouseId,
            order_date: i.orderDate,
            mfg_date: i.mfgDate, exp_date: addMonths(i.mfgDate, shelfLifeOf(firstOutput)), batch_number: i.batchNumber || null, note: i.note || null,
            total_powder_kg: i.totalPowderKg, target_sachets: i.targetSachets,
            loss_percent: i.lossPercent, version: { increment: 1 }, updatedAt: t
          }
        });
      }
      const after = await tx.productionorders.findUnique({ where: { id }, include: productionInclude });
      await recordAudit(tx, {
        action: "Cập nhật lệnh sản xuất v1",
        details: after?.code || String(id),
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: after?.code,
        userId: u,
        createdAt: t,
        changes: [
          ...diffFields(before, after, HEADER_AUDIT_FIELDS),
          ...diffLines(before?.productiondetails, after?.productiondetails, OUTPUT_AUDIT_FIELDS, "outputs"),
        ],
      });
      return mapOneProductionWithDocuments(tx, after);
    });
  },
  async linkInventory(id: number, input: { linkType: string; linkedId: number; linkedCode?: string }, u: number) {
    const schema = z.object({ linkType: z.enum(["INVENTORY_ISSUE", "INVENTORY_RECEIPT"]), linkedId: z.coerce.number().int().positive(), linkedCode: z.string().trim().max(255).optional() });
    const value = schema.parse(input);
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); const t = now();
      await tx.production_order_document_links_v1.upsert({
        where: { orderId_linkType_linkedId: { orderId: id, linkType: value.linkType, linkedId: BigInt(value.linkedId) } },
        create: { orderId: id, linkType: value.linkType, linkedId: BigInt(value.linkedId), linkedCode: value.linkedCode || null, createdAt: new Date() },
        update: { linkedCode: value.linkedCode || null }
      });
      if (value.linkType === "INVENTORY_ISSUE") {
        const issue = await tx.inventorytransactions.findUnique({ where: { id: value.linkedId }, select: { documentStatus: true } });
        if (issue?.documentStatus === "DRAFT") await syncLinkedIssueMaterials(tx, id, u, t);
        await syncOrderMaterialsFromIssue(tx, value.linkedId, u, t, { markActual: issue?.documentStatus === "POSTED" });
      }
      const after = await tx.productionorders.findUnique({ where: { id }, include: productionInclude });
      await recordAudit(tx, {
        action: "Liên kết phiếu kho lệnh sản xuất",
        details: `${id} -> ${value.linkedCode || value.linkedId}`,
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: after?.code,
        userId: u,
        createdAt: t,
        changes: [{
          field: `link.${value.linkType}`,
          label: value.linkType === "INVENTORY_ISSUE" ? "Phiếu xuất kho liên kết" : "Phiếu nhập kho liên kết",
          oldValue: null,
          newValue: value.linkedCode || String(value.linkedId),
        }],
      });
      return mapOneProductionWithDocuments(tx, after);
    });
  },
  async confirm(id: number, i: ProductionConfirmInput, u: number) {
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); ver(r, i.version);
      if (r.status !== "DRAFT") throw new HttpError(409, "INVALID_STATUS", "Chỉ xác nhận lệnh nháp");
      const allocation = i.outputs.reduce((sum, o) => sum + o.allocationPercent, 0);
      if (allocation > 0 && Math.abs(allocation - 100) > 0.01) throw new HttpError(422, "ALLOCATION_INVALID", "Tổng % phân bổ phải bằng 100%");
      const before = await tx.productionorders.findUnique({ where: { id }, include: productionInclude });
      const t = now();
      await tx.productiondetails.updateMany({ where: { orderId: id }, data: { allocation_percent: 0 } });
      for (const o of i.outputs) {
        await tx.productiondetails.update({ where: { id: o.detailId }, data: { allocation_percent: o.allocationPercent } });
      }
      const updated = await tx.productionorders.update({
        where: { id }, data: { status: "IN_PROGRESS", startedAt: new Date(), startedBy: u, version: { increment: 1 }, updatedAt: t }, include: productionInclude
      });
      await recordAudit(tx, {
        action: "Xác nhận sản xuất v1",
        details: updated.code,
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: updated.code,
        userId: u,
        createdAt: t,
        changes: [
          ...diffFields(before, updated, HEADER_AUDIT_FIELDS),
          ...diffLines(before?.productiondetails, updated.productiondetails, OUTPUT_AUDIT_FIELDS, "outputs"),
        ],
      });
      return mapOneProductionWithDocuments(tx, updated);
    });
  },
  // CHỐT số lượng: chỉ khóa số thực tế, KHÔNG sinh phiếu kho/ledger/tồn.
  // Phiếu xuất/nhập do bộ phận kho lập riêng ở trang lệnh sản xuất.
  // Cho chốt lại trên lệnh COMPLETED để sửa đổi, bổ sung số lượng.
  async complete(id: number, i: ProductionCompleteInput, u: number) {
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); ver(r, i.version);
      if (!["IN_PROGRESS", "COMPLETED"].includes(r.status)) throw new HttpError(409, "INVALID_STATUS", "Lệnh chưa xác nhận sản xuất");
      const before = await tx.productionorders.findUnique({ where: { id }, include: productionInclude });
      const t = now();
      // SKU phân bổ thêm (chỉ có packagingId) → tạo dòng thành phẩm rồi chốt chung
      const norm: Array<{ detailId: number; actualQuantity: number; note: string }> = [];
      for (const x of i.outputs) {
        let detailId: number | undefined = x.detailId;
        if (!detailId) {
          if (!x.packagingId) throw new HttpError(422, "OUTPUT_NOT_FOUND", "Thiếu mã thành phẩm");
          const pkg = await tx.productpackagings.findUnique({ where: { id: x.packagingId } });
          if (!pkg) throw new HttpError(422, "OUTPUT_NOT_FOUND", `Mã thành phẩm ${x.packagingId} không tồn tại`);
          const dup = await tx.productiondetails.findFirst({ where: { orderId: id, packagingId: x.packagingId } });
          if (dup) detailId = dup.id;
          else {
            const created = await tx.productiondetails.create({ data: { orderId: id, packagingId: x.packagingId, quantity: 0, actual_quantity: 0, allocation_percent: 0, note: x.note || "", createdAt: t, updatedAt: t } });
            detailId = created.id;
          }
        }
        norm.push({ detailId, actualQuantity: Number(x.actualQuantity), note: x.note || "" });
      }
      if (!norm.some(x => x.actualQuantity > 0)) throw new HttpError(422, "ACTUAL_QUANTITY_REQUIRED", "Phải có sản lượng thực tế");
      const details = await tx.productiondetails.findMany({ where: { orderId: id } });
      for (const x of norm) {
        const d = details.find(y => y.id === x.detailId);
        if (!d) throw new HttpError(422, "OUTPUT_NOT_FOUND", "Sai dòng thành phẩm");
        const quantity = Number(x.actualQuantity);
        const unitCost = Number(d.unitCost || 0);
        const totalValue = quantity * unitCost;
        await tx.productiondetails.update({ where: { id: d.id }, data: { actual_quantity: quantity, totalValue: cash(totalValue), note: x.note || "" } });
      }
      for (const x of i.materials || []) {
        if (x.actualQuantity <= 0) continue;
        const m = await tx.production_order_materials_v1.findFirst({ where: { orderId: id, id: BigInt(x.materialId) } });
        if (!m) throw new HttpError(422, "MATERIAL_NOT_FOUND", "Sai dòng NVL");
        const quantity = Number(x.actualQuantity);
        const unitCost = Number(m.unitCost || 0);
        const totalValue = quantity * unitCost;
        await tx.production_order_materials_v1.update({ where: { id: m.id }, data: { actualQuantity: dec(quantity), totalValue: cash(totalValue) } });
      }
      const bumped = await tx.productionorders.update({
        where: { id },
        data: {
          status: "COMPLETED",
          ...(r.status === "COMPLETED" ? {} : { completedAt: new Date(), completedBy: u }),
          version: { increment: 1 },
          updatedAt: t,
        },
      });
      const after = await tx.productionorders.findUnique({ where: { id }, include: productionInclude });
      await recordAudit(tx, {
        action: "Chốt hoàn thành sản xuất v1",
        details: bumped.code,
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: bumped.code,
        userId: u,
        createdAt: t,
        changes: [
          ...diffFields(before, after, HEADER_AUDIT_FIELDS),
          ...diffLines(before?.productiondetails, after?.productiondetails, OUTPUT_AUDIT_FIELDS, "outputs"),
        ],
      });
      return mapOneProductionWithDocuments(tx, after);
    });
  },
  async cancel(id: number, i: ProductionCancelInput, u: number) {
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); ver(r, i.version);
      if (r.status !== "DRAFT") throw new HttpError(409, "INVALID_STATUS", "Chỉ được hủy lệnh sản xuất nháp. Lệnh đang sản xuất hoặc đã hoàn thành không được hủy");
      const t = now(), at = new Date();
      const updated = await tx.productionorders.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: at, cancelledBy: u, cancelReason: i.reason, version: { increment: 1 }, updatedAt: t }, include: productionInclude });
      await recordAudit(tx, {
        action: "Hủy lệnh sản xuất v1",
        details: `${updated.code}: ${i.reason}`,
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: updated.code,
        userId: u,
        createdAt: t,
        changes: [
          { field: "status", label: FIELD_LABELS.status, oldValue: r.status, newValue: updated.status },
          { field: "cancelReason", label: FIELD_LABELS.reason, oldValue: null, newValue: i.reason },
        ],
      });
      return mapOneProductionWithDocuments(tx, updated);
    }, { timeout: 30000 });
  },
  async unpost(id: number, version: number, u: number) {
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); ver(r, version);
      if (!["IN_PROGRESS", "COMPLETED"].includes(r.status)) throw new HttpError(409, "INVALID_STATUS", "Chỉ được hủy lưu lệnh đã xác nhận hoặc đã chốt");
      const t = now();
      const updated = await tx.productionorders.update({ where: { id }, data: {
        status: "DRAFT", startedAt: null, startedBy: null, completedAt: null, completedBy: null,
        cancelledAt: null, cancelledBy: null, cancelReason: null, version: { increment: 1 }, updatedAt: t,
      }, include: productionInclude });
      await recordAudit(tx, {
        action: "Hủy lưu lệnh sản xuất v1",
        details: updated.code,
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: updated.code,
        userId: u,
        createdAt: t,
        changes: [{ field: "status", label: FIELD_LABELS.status, oldValue: r.status, newValue: "DRAFT" }],
      });
      return mapOneProductionWithDocuments(tx, updated);
    }, { timeout: 30000 });
  },
  async delete(id: number, input: ProductionDeleteInput, u: number) {
    return prisma.$transaction(async tx => {
      const r = await lock(tx, id); ver(r, input.version);
      if (!["DRAFT", "CANCELLED"].includes(r.status)) throw new HttpError(409, "INVALID_STATUS", "Chỉ được xóa lệnh sản xuất nháp hoặc đã hủy");
      await tx.productiondetails.deleteMany({ where: { orderId: id } });
      await tx.production_order_materials_v1.deleteMany({ where: { orderId: id } });
      await tx.production_order_document_links_v1.deleteMany({ where: { orderId: id } });
      const row = await tx.productionorders.delete({ where: { id } });
      await recordAudit(tx, {
        action: "Xóa lệnh sản xuất v1",
        details: `${row.code}`,
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        entityCode: row.code,
        userId: u,
        createdAt: now(),
        changes: [{ field: "status", label: FIELD_LABELS.status, oldValue: r.status, newValue: "DELETED" }],
      });
      return { success: true, message: "Đã xóa lệnh sản xuất" };
    });
  },

  async syncMaterials(id: number, u: number) {
    return prisma.$transaction(async tx => {
      const order = await tx.productionorders.findUnique({
        where: { id },
        include: { production_order_document_links_v1: true },
      });
      if (!order) throw new HttpError(404, "NOT_FOUND", "Không tìm thấy lệnh sản xuất");

      const issueLink = order.production_order_document_links_v1.find(
        l => l.linkType === "INVENTORY_ISSUE"
      );
      if (!issueLink) throw new HttpError(400, "NO_ISSUE_LINK", "Lệnh chưa liên kết phiếu xuất kho");

      const issue = await tx.inventorytransactions.findUnique({ where: { id: Number(issueLink.linkedId) }, select: { documentStatus: true } });
      if (issue?.documentStatus === "DRAFT") await syncLinkedIssueMaterials(tx, id, u, now());
      await syncOrderMaterialsFromIssue(tx, Number(issueLink.linkedId), u, now(), { markActual: true });
      return mapOneProductionWithDocuments(tx, await tx.productionorders.findUnique({ where: { id }, include: productionInclude }));
    });
  },
};