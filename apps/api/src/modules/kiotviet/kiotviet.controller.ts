import type { Request, Response } from "express";
import { prisma } from "@challenge/database";
import type {
  KiotVietDashboardQuery,
  KiotVietListQuery,
  KiotVietSyncInput,
} from "@challenge/contracts";
import { HttpError } from "../../common/http-error";
import { isKiotVietConfigured } from "./kiotviet.client";
import { getDashboard, getSyncState, listBranches, runInvoiceSync } from "./kiotviet.service";
import { RESOURCE_HANDLERS } from "./kiotviet.resources";
import { RESOURCE_QUERIES, type KiotVietQueryDefinition } from "./kiotviet.query";
import {
  getInvoiceBackfillStatus,
  getSyncOverview,
  listMonthKeys,
  runFullSync,
  runInvoiceBackfill,
  runResourceSync,
} from "./kiotviet.sync";
import {
  KIOTVIET_MODULE_GROUP_LABELS,
  KIOTVIET_RESOURCES,
  kiotvietSdk,
  type KiotVietResourceKey,
} from "./kiotviet.sdk";

type AnyRecord = Record<string, any>;

const delegate = (model: string) => (prisma as any)[model];

/**
 * Đồng bộ toàn bộ lịch sử có thể mất nhiều phút (tenant hiện có ~50k khách
 * hàng) nên chạy nền và trả 202 ngay. Map này chống chạy trùng một job.
 */
const backgroundSyncs = new Map<string, Promise<unknown>>();

function startBackgroundSync(jobKey: string, runner: () => Promise<unknown>): boolean {
  if (backgroundSyncs.has(jobKey)) return false;
  const task = runner()
    .catch(error => {
      console.error(`[kiotviet-sync] background ${jobKey} failed:`, error?.message || error);
    })
    .finally(() => backgroundSyncs.delete(jobKey));
  backgroundSyncs.set(jobKey, task);
  return true;
}

function queryDefinition(resource: string): KiotVietQueryDefinition {
  const definition = RESOURCE_QUERIES[resource as KiotVietResourceKey];
  if (!definition) {
    throw new HttpError(404, "KIOTVIET_RESOURCE_NOT_FOUND", `Phân hệ KiotViet không hợp lệ: ${resource}`);
  }
  return definition;
}

/** Khoảng tháng mặc định cho backfill: 24 tháng gần nhất tính đến tháng hiện tại. */
function resolveBackfillRange(input: { fromMonth?: string; toMonth?: string }) {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const start = new Date(now.getFullYear(), now.getMonth() - 23, 1);
  const defaultFrom = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`;
  return { fromMonth: input.fromMonth || defaultFrom, toMonth: input.toMonth || currentMonth };
}

function parseId(value: string, idType: KiotVietQueryDefinition["idType"]): bigint | number | string {
  if (idType === "string") {
    if (!value) throw new HttpError(400, "INVALID_ID", "Thiếu định danh bản ghi");
    return value;
  }
  if (idType === "int") {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) throw new HttpError(400, "INVALID_ID", "id không hợp lệ");
    return number;
  }
  try {
    return BigInt(value);
  } catch {
    throw new HttpError(400, "INVALID_ID", "id không hợp lệ");
  }
}

function parseDateOnly(value: string, end = false): Date {
  const [year, month, day] = value.split("-").map(Number);
  return end
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
}

function buildWhere(definition: KiotVietQueryDefinition, query: KiotVietListQuery): AnyRecord {
  const and: AnyRecord[] = [];
  if (definition.softDelete !== false) and.push({ isDeleted: false });

  const filters = definition.filters || {};
  if (filters.branchField && query.branchId) {
    and.push({ [filters.branchField]: query.branchId });
  }
  if (filters.dateField && (query.fromDate || query.toDate)) {
    const range: AnyRecord = {};
    if (query.fromDate) range.gte = parseDateOnly(query.fromDate);
    if (query.toDate) range.lte = parseDateOnly(query.toDate, true);
    and.push({ [filters.dateField]: range });
  }
  if (filters.statusField && query.status !== undefined) {
    and.push({ [filters.statusField]: query.status });
  }
  if (filters.searchFields?.length && query.q) {
    and.push({ OR: filters.searchFields.map(field => ({ [field]: { contains: query.q } })) });
  }
  return and.length ? { AND: and } : {};
}

/**
 * Gắn tên/mã hiển thị cho các cột id (vd. productId -> productName) để bảng và
 * trang chi tiết không phải hiện id thô. Mỗi lookup chỉ tốn một truy vấn
 * `findMany` theo tập id duy nhất của trang hiện tại.
 */
async function applyLookupList(
  lookups: KiotVietQueryDefinition["lookups"],
  rows: AnyRecord[],
): Promise<AnyRecord[]> {
  if (!lookups?.length || !rows.length) return rows;
  for (const lookup of lookups) {
    const keyField = lookup.keyField ?? "id";
    const nameField = lookup.nameField ?? "name";
    const codeField = lookup.codeField ?? "code";
    const ids = Array.from(
      new Set(
        rows
          .map(row => row[lookup.localKey])
          .filter(value => value !== null && value !== undefined && value !== ""),
      ),
    );
    if (!ids.length) continue;
    const records = await delegate(lookup.model).findMany({
      where: { [keyField]: { in: ids } },
      select: {
        [keyField]: true,
        [nameField]: true,
        ...(lookup.asCode ? { [codeField]: true } : {}),
      },
    });
    const byId = new Map<string, AnyRecord>(
      records.map((record: AnyRecord) => [String(record[keyField]), record]),
    );
    for (const row of rows) {
      const record = byId.get(String(row[lookup.localKey]));
      if (!record) continue;
      row[lookup.asName] = record[nameField];
      if (lookup.asCode) row[lookup.asCode] = record[codeField];
    }
  }
  return rows;
}

async function applyLookups(
  definition: KiotVietQueryDefinition,
  rows: AnyRecord[],
): Promise<AnyRecord[]> {
  return applyLookupList(definition.lookups, rows);
}

/**
 * Nạp bảng con (dòng hàng, thanh toán) cho cả danh sách lẫn chi tiết để drawer
 * luôn có dữ liệu mà không cần gọi thêm API. Một truy vấn `in` cho mỗi bảng con.
 */
async function attachChildren(definition: KiotVietQueryDefinition, rows: AnyRecord[]): Promise<AnyRecord[]> {
  if (!rows.length) return rows;
  const parentIds = rows
    .map(row => row.id)
    .filter(value => value !== null && value !== undefined);
  if (!parentIds.length) return rows;

  const load = async (config: { model: string; fk: string; orderBy?: AnyRecord[]; lookups?: KiotVietQueryDefinition["lookups"] }) => {
    const children = await delegate(config.model).findMany({
      where: { [config.fk]: { in: parentIds } },
      orderBy: config.orderBy,
    });
    await applyLookupList(config.lookups, children);
    const byParent = new Map<string, AnyRecord[]>();
    for (const child of children) {
      const key = String(child[config.fk]);
      const list = byParent.get(key);
      if (list) list.push(child);
      else byParent.set(key, [child]);
    }
    return byParent;
  };

  if (definition.child) {
    const byParent = await load(definition.child);
    for (const row of rows) row.items = byParent.get(String(row.id)) ?? [];
  }
  for (const extra of definition.extraChildren ?? []) {
    const byParent = await load(extra);
    for (const row of rows) row[extra.as] = byParent.get(String(row.id)) ?? [];
  }
  return rows;
}

function assertCapability(key: KiotVietResourceKey, capability: "create" | "update" | "delete") {
  const definition = KIOTVIET_RESOURCES[key];
  if (definition.supported === false) {
    throw new HttpError(
      400,
      "KIOTVIET_ENDPOINT_UNSUPPORTED",
      `KiotViet FnB chưa mở endpoint ${definition.label} cho tenant hiện tại`,
    );
  }
  if (!definition.capabilities.includes(capability)) {
    throw new HttpError(
      400,
      "KIOTVIET_UNSUPPORTED_OPERATION",
      `Phân hệ ${definition.label} không hỗ trợ thao tác ${capability}`,
    );
  }
}

/** Ghi lại bản ghi vừa tạo/cập nhật trên KiotViet vào DB nội bộ (best-effort). */
async function mirrorWrite(key: KiotVietResourceKey, result: unknown) {
  if (!result || typeof result !== "object") return;
  try {
    await RESOURCE_HANDLERS[key].upsert(result as AnyRecord);
  } catch (error: any) {
    console.warn(`[kiotviet] mirror write ${key} failed:`, error?.message || error);
  }
}

export const kiotvietController = {
  async dashboard(req: Request, res: Response) {
    const data = await getDashboard(req.query as unknown as KiotVietDashboardQuery);
    res.json({ success: true, message: "Lấy doanh thu KiotViet thành công", data });
  },

  async branches(_req: Request, res: Response) {
    res.json({ success: true, message: "OK", data: await listBranches() });
  },

  async status(_req: Request, res: Response) {
    res.json({
      success: true,
      message: "OK",
      data: { configured: isKiotVietConfigured(), ...(await getSyncState()) },
    });
  },

  /** Đồng bộ toàn bộ các phân hệ trong lịch polling (master + transaction + marketing). */
  async syncNow(req: Request, res: Response) {
    const input = req.body as KiotVietSyncInput;
    const options = {
      branchIds: input.branchIds?.length ? input.branchIds : undefined,
      fromDate: input.fromDate ? parseDateOnly(input.fromDate) : undefined,
      toDate: input.toDate ? parseDateOnly(input.toDate, true) : undefined,
      full: Boolean(input.full || input.fromDate),
    };

    // Tải lại toàn bộ lịch sử có thể rất lâu: chạy nền, UI theo dõi sync-overview.
    if (options.full) {
      const started = startBackgroundSync("full", () => runFullSync(options));
      res.status(started ? 202 : 409).json({
        success: started,
        message: started
          ? "Đã bắt đầu đồng bộ toàn bộ lịch sử ở chế độ nền"
          : "Đang có tiến trình đồng bộ toàn bộ chạy",
        data: { started },
      });
      return;
    }

    const result = await runFullSync(options);
    res.json({ success: true, message: "Đồng bộ KiotViet hoàn tất", data: result });
  },

  /** Giữ tương thích: đồng bộ riêng hóa đơn. */
  async syncInvoices(req: Request, res: Response) {
    const input = req.body as KiotVietSyncInput;
    const result = await runInvoiceSync(input);
    res.json({ success: true, message: "Đồng bộ hóa đơn hoàn tất", data: result });
  },

  async syncResource(req: Request, res: Response) {
    const key = req.params.resource as KiotVietResourceKey;
    if (!KIOTVIET_RESOURCES[key]) {
      throw new HttpError(404, "KIOTVIET_RESOURCE_NOT_FOUND", `Phân hệ KiotViet không hợp lệ: ${key}`);
    }
    const body = (req.body || {}) as KiotVietSyncInput & { full?: boolean };
    const options = {
      branchIds: body.branchIds?.length ? body.branchIds : undefined,
      fromDate: body.fromDate ? parseDateOnly(body.fromDate) : undefined,
      toDate: body.toDate ? parseDateOnly(body.toDate, true) : undefined,
      full: Boolean(body.full || body.fromDate),
    };

    if (options.full) {
      const started = startBackgroundSync(key, () => runResourceSync(key, options));
      res.status(started ? 202 : 409).json({
        success: started,
        message: started
          ? `Đã bắt đầu tải lại lịch sử ${KIOTVIET_RESOURCES[key].label} ở chế độ nền`
          : `Đang có tiến trình đồng bộ ${KIOTVIET_RESOURCES[key].label} chạy`,
        data: { started, label: KIOTVIET_RESOURCES[key].label },
      });
      return;
    }

    const result = await runResourceSync(key, options);
    res.json({ success: true, message: `Đồng bộ ${result.label} hoàn tất`, data: result });
  },

  async syncOverview(_req: Request, res: Response) {
    res.json({ success: true, message: "OK", data: await getSyncOverview() });
  },

  /** Backfill lịch sử hóa đơn theo từng tháng, chạy nền. */
  async backfillInvoices(req: Request, res: Response) {
    const input = (req.body || {}) as { fromMonth?: string; toMonth?: string; force?: boolean };
    const { fromMonth, toMonth } = resolveBackfillRange(input);
    // Validate sớm để trả 400 thay vì lỗi trong tiến trình nền.
    listMonthKeys(fromMonth, toMonth);

    const started = startBackgroundSync("backfill:invoices", () =>
      runInvoiceBackfill({ fromMonth, toMonth, force: Boolean(input.force) }),
    );
    res.status(started ? 202 : 409).json({
      success: started,
      message: started
        ? `Đã bắt đầu backfill hóa đơn từ ${fromMonth} đến ${toMonth} ở chế độ nền`
        : "Đang có tiến trình backfill hóa đơn chạy",
      data: { started, fromMonth, toMonth },
    });
  },

  async backfillStatus(req: Request, res: Response) {
    const input = (req.query || {}) as { fromMonth?: string; toMonth?: string };
    const { fromMonth, toMonth } = resolveBackfillRange(input);
    res.json({
      success: true,
      message: "OK",
      data: await getInvoiceBackfillStatus({ fromMonth, toMonth }),
    });
  },

  /** Metadata 26 phân hệ cho Frontend dựng menu/workspace. */
  async resources(_req: Request, res: Response) {
    const data = Object.values(KIOTVIET_RESOURCES).map(definition => ({
      key: definition.key,
      label: definition.label,
      group: definition.group,
      groupLabel: KIOTVIET_MODULE_GROUP_LABELS[definition.group],
      path: definition.path,
      capabilities: definition.capabilities,
      supported: definition.supported !== false,
      webhook: Boolean(definition.webhook),
      filters: RESOURCE_QUERIES[definition.key]?.filters ?? null,
    }));
    res.json({ success: true, message: "OK", data });
  },

  async list(req: Request, res: Response) {
    const definition = queryDefinition(req.params.resource);
    const query = req.query as unknown as KiotVietListQuery;
    const where = buildWhere(definition, query);
    const orderBy = query.sortBy
      ? { [query.sortBy]: query.sortDir || "asc" }
      : definition.defaultOrderBy;
    const skip = (query.page - 1) * query.pageSize;
    const model = delegate(definition.model);
    const [items, total] = await Promise.all([
      model.findMany({ where, orderBy, skip, take: query.pageSize, include: definition.include }),
      model.count({ where }),
    ]);
    await applyLookups(definition, items);
    await attachChildren(definition, items);
    res.json({
      success: true,
      message: "OK",
      data: { items, total, page: query.page, pageSize: query.pageSize },
    });
  },

  async detail(req: Request, res: Response) {
    const definition = queryDefinition(req.params.resource);
    const id = parseId(req.params.id, definition.idType);
    const model = delegate(definition.model);
    const row = await model.findUnique({ where: { id }, include: definition.include });
    if (!row) throw new HttpError(404, "KIOTVIET_RECORD_NOT_FOUND", "Không tìm thấy bản ghi KiotViet");
    await applyLookups(definition, [row]);
    await attachChildren(definition, [row]);
    res.json({ success: true, message: "OK", data: row });
  },

  async create(req: Request, res: Response) {
    const definition = queryDefinition(req.params.resource);
    assertCapability(definition.key, "create");
    const created = await kiotvietSdk.create(definition.key, req.body as AnyRecord);
    await mirrorWrite(definition.key, created);
    res.json({ success: true, message: "Đã tạo trên KiotViet", data: created });
  },

  async update(req: Request, res: Response) {
    const definition = queryDefinition(req.params.resource);
    assertCapability(definition.key, "update");
    const id = parseId(req.params.id, definition.idType);
    const updated = await kiotvietSdk.update(definition.key, id as string | number, req.body as AnyRecord);
    await mirrorWrite(definition.key, updated);
    res.json({ success: true, message: "Đã cập nhật trên KiotViet", data: updated });
  },

  async remove(req: Request, res: Response) {
    const definition = queryDefinition(req.params.resource);
    assertCapability(definition.key, "delete");
    const id = parseId(req.params.id, definition.idType);
    await kiotvietSdk.remove(definition.key, id as string | number);
    await RESOURCE_HANDLERS[definition.key].markDeleted(id);
    res.json({ success: true, message: "Đã xóa trên KiotViet", data: { id: String(id) } });
  },

  /** Ghi nhận thanh toán hóa đơn (2.14.2). */
  async payInvoice(req: Request, res: Response) {
    const invoiceId = parseId(req.params.id, "bigint");
    const result = await kiotvietSdk.payInvoice(invoiceId as any, req.body as AnyRecord);
    res.json({ success: true, message: "Đã ghi nhận thanh toán", data: result });
  },

  /** Sinh mã QR động cho hóa đơn/đơn hàng (2.29). */
  async generateQr(req: Request, res: Response) {
    if (KIOTVIET_RESOURCES.qrTransactions.supported === false) {
      throw new HttpError(
        400,
        "KIOTVIET_ENDPOINT_UNSUPPORTED",
        "KiotViet FnB chưa mở API sinh QR cho tenant hiện tại; giao dịch QR vẫn được nhận qua webhook payment.qr.update",
      );
    }
    const result = await kiotvietSdk.generateQr(req.body as AnyRecord);
    await mirrorWrite("qrTransactions", result);
    res.json({ success: true, message: "Đã sinh mã QR", data: result });
  },

  async getQrTransaction(req: Request, res: Response) {
    if (KIOTVIET_RESOURCES.qrTransactions.supported === false) {
      throw new HttpError(
        400,
        "KIOTVIET_ENDPOINT_UNSUPPORTED",
        "KiotViet FnB chưa mở API tra cứu QR cho tenant hiện tại; xem dữ liệu QR đã nhận trong phân hệ Giao dịch QR",
      );
    }
    const transactionId = req.params.id;
    const result = await kiotvietSdk.getQrTransaction(transactionId);
    await mirrorWrite("qrTransactions", result);
    res.json({ success: true, message: "OK", data: result });
  },

  async listWebhooks(_req: Request, res: Response) {
    const raw = await kiotvietSdk.listWebhooks<AnyRecord | AnyRecord[]>();
    const data = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
    res.json({ success: true, message: "OK", data });
  },

  async registerWebhook(req: Request, res: Response) {
    const result = await kiotvietSdk.registerWebhook(req.body as AnyRecord);
    res.json({ success: true, message: "Đã đăng ký webhook", data: result });
  },

  async removeWebhook(req: Request, res: Response) {
    await kiotvietSdk.removeWebhook(req.params.id);
    res.json({ success: true, message: "Đã hủy webhook", data: { id: req.params.id } });
  },
};
