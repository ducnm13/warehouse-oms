import { prisma } from "@challenge/database";
import { HttpError } from "../../common/http-error";
import { formatKiotVietDateTime } from "./kiotviet.normalize";
import { RESOURCE_HANDLERS } from "./kiotviet.resources";
import {
  KIOTVIET_RESOURCES,
  isKiotVietConfigured,
  kiotvietConfig,
  kiotvietSdk,
  type KiotVietResourceKey,
} from "./kiotviet.sdk";

const OVERLAP_MINUTES = 5;
/** Mốc bắt đầu cho lần đồng bộ đầu tiên (lấy toàn bộ lịch sử). */
const FULL_SYNC_START = new Date("2000-01-01T00:00:00Z");

/**
 * Phân nhóm lịch đồng bộ:
 * - master: danh mục nền tảng, tần suất thấp (mặc định 15 phút).
 * - transaction: giao dịch bán hàng & kho, tần suất cao (mặc định 30 giây).
 * - marketing: khuyến mãi & QR, tần suất trung bình.
 * productInventories & qrTransactions nhận dữ liệu qua webhook nên không poll.
 * Các phân hệ trả 404 trên FnB API đã loại bỏ.
 */
export const KIOTVIET_SYNC_GROUPS: Record<"master" | "transaction" | "marketing", KiotVietResourceKey[]> = {
  master: ["branches", "users", "categories", "products", "customers"],
  transaction: ["invoices"],
  marketing: [],
};

export type KiotVietSyncRunOptions = {
  fromDate?: Date;
  toDate?: Date;
  branchIds?: number[];
  /** Bỏ qua cursor, tải lại toàn bộ lịch sử (hoặc kể từ fromDate nếu có). */
  full?: boolean;
};

export type KiotVietResourceSyncResult = {
  resource: KiotVietResourceKey;
  label: string;
  fetched: number;
  processed: number;
  failed: number;
  durationMs: number;
  skipped?: boolean;
  error?: string;
};

function toNumber(value: unknown, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** Lấy mốc lastModifiedFrom cho một phân hệ, dựa trên cursor đã lưu. */
async function resolveFromDate(key: KiotVietResourceKey, options: KiotVietSyncRunOptions) {
  if (options.fromDate) return options.fromDate;
  if (options.full) return FULL_SYNC_START;
  const cursor = await prisma.kv_sync_cursors.findUnique({ where: { syncKey: key } });
  if (cursor?.lastModifiedFrom) {
    return new Date(cursor.lastModifiedFrom.getTime() - OVERLAP_MINUTES * 60_000);
  }
  // Chưa có cursor: lần đầu phải tải toàn bộ lịch sử, không chỉ 24 giờ gần nhất.
  return FULL_SYNC_START;
}

/** Chống chạy trùng một phân hệ giữa worker nền và thao tác thủ công. */
const runningResources = new Set<KiotVietResourceKey>();

async function writeCursor(
  key: KiotVietResourceKey,
  input: { lastModifiedFrom?: Date; lastStatus: string; lastMessage: string },
) {
  // Cursor chỉ được tiến về phía trước. Backfill một khoảng cũ (fromDate/toDate)
  // không được kéo cursor lùi lại, tránh lần polling sau phải tải lại lịch sử.
  let nextFrom = input.lastModifiedFrom;
  if (nextFrom) {
    const existing = await prisma.kv_sync_cursors.findUnique({
      where: { syncKey: key },
      select: { lastModifiedFrom: true },
    });
    if (existing?.lastModifiedFrom && nextFrom <= existing.lastModifiedFrom) {
      nextFrom = undefined;
    }
  }

  const data = {
    resource: key,
    lastRunAt: new Date(),
    lastStatus: input.lastStatus,
    lastMessage: input.lastMessage.slice(0, 500),
    ...(nextFrom ? { lastModifiedFrom: nextFrom } : {}),
  };
  await prisma.kv_sync_cursors.upsert({
    where: { syncKey: key },
    create: { syncKey: key, ...data },
    update: data,
  });
}

/**
 * Đồng bộ một phân hệ: đọc cursor -> gọi REST API (phân trang) -> upsert -> ghi log.
 * Không ném lỗi ra ngoài để worker chạy nền luôn tiếp tục các phân hệ khác.
 */
export async function runResourceSync(
  key: KiotVietResourceKey,
  options: KiotVietSyncRunOptions = {},
): Promise<KiotVietResourceSyncResult> {
  if (runningResources.has(key)) {
    const definition = KIOTVIET_RESOURCES[key];
    return {
      resource: key,
      label: definition.label,
      fetched: 0,
      processed: 0,
      failed: 0,
      durationMs: 0,
      skipped: true,
    };
  }
  runningResources.add(key);
  try {
    return await runResourceSyncUnlocked(key, options);
  } finally {
    runningResources.delete(key);
  }
}

async function runResourceSyncUnlocked(
  key: KiotVietResourceKey,
  options: KiotVietSyncRunOptions = {},
): Promise<KiotVietResourceSyncResult> {
  const definition = KIOTVIET_RESOURCES[key];
  const handler = RESOURCE_HANDLERS[key];
  const startedAt = new Date();
  const base: KiotVietResourceSyncResult = {
    resource: key,
    label: definition.label,
    fetched: 0,
    processed: 0,
    failed: 0,
    durationMs: 0,
  };

  const log = await prisma.kv_sync_logs.create({
    data: { syncKey: key, resource: key, status: "RUNNING", startedAt },
  });

  if (definition.supported === false) {
    const message = "Endpoint chưa mở trên tenant KiotViet FnB hiện tại";
    await prisma.kv_sync_logs.update({
      where: { id: log.id },
      data: { status: "SKIPPED", message, finishedAt: new Date() },
    });
    // Ghi đè cursor cũ từng lỗi 404 để bảng giám sát không còn báo ERROR.
    await writeCursor(key, { lastStatus: "SKIPPED", lastMessage: message }).catch(() => undefined);
    return { ...base, skipped: true, durationMs: Date.now() - startedAt.getTime() };
  }

  try {
    if (!isKiotVietConfigured()) {
      throw new HttpError(503, "KIOTVIET_NOT_CONFIGURED", "Chưa cấu hình thông tin kết nối KiotViet");
    }

    const toDate = options.toDate ?? new Date();
    let processed = 0;
    let failed = 0;
    let lastError: string | undefined;
    let truncated = false;
    let totalAvailable = 0;

    const handleRow = async (raw: Record<string, any>) => {
      if (!raw || typeof raw !== "object") return;
      try {
        await handler.upsert(raw);
        processed += 1;
      } catch (error: any) {
        failed += 1;
        lastError = error?.message || String(error);
        console.error(`[kiotviet-sync] ${key} upsert failed:`, lastError);
      }
    };

    if (definition.capabilities.includes("list")) {
      const fromDate = await resolveFromDate(key, options);
      const params: Record<string, unknown> = {};
      if (handler.supportsLastModified) params.lastModifiedFrom = formatKiotVietDateTime(fromDate);
      if (handler.supportsLastModified && options.toDate) {
        // KiotViet dùng `toDate` làm cận trên cho lastModifiedFrom.
        params.toDate = formatKiotVietDateTime(options.toDate);
      }
      if (options.branchIds?.length) params.branchIds = options.branchIds;
      if (key === "products") params.includeInventory = true;
      if (key === "invoices") {
        // KiotViet chỉ trả dòng hàng + thanh toán khi bật includePayment.
        // Thiếu tham số này thì "Món đã bán" và "Cơ cấu thanh toán" sẽ trống.
        params.includePayment = true;
        params.includeInvoiceDetails = true;
      }
      if (key === "purchaseOrders") {
        // Tài liệu nhập hàng: includePayment trả thêm khối payments,
        // includeOrderDelivery trả thông tin giao hàng của nhà cung cấp.
        params.includePayment = true;
        params.includeOrderDelivery = true;
      }

      // Xử lý theo từng trang để tiến độ được lưu dần và không giữ toàn bộ
      // dữ liệu lớn (vd. 50k khách hàng) trong RAM.
      const summary = await kiotvietSdk.forEachPage<Record<string, any>>(definition.path, params, {
        maxPages: kiotvietConfig().maxPages,
        orderBy: definition.orderBy,
        onPage: async (rows, meta) => {
          for (const raw of rows) await handleRow(raw);
          base.fetched += rows.length;
          base.processed = processed;
          base.failed = failed;
          // Cập nhật log mỗi 5 trang (hoặc khi đã tới trang cuối) để UI theo dõi.
          if (meta.page % 5 === 0 || (meta.total !== undefined && base.fetched >= meta.total)) {
            await prisma.kv_sync_logs
              .update({
                where: { id: log.id },
                data: {
                  fetched: base.fetched,
                  processed,
                  failed,
                  message: `Đang tải ${base.fetched}${meta.total ? `/${meta.total}` : ""} bản ghi`,
                },
              })
              .catch(() => undefined);
          }
        },
      });
      truncated = summary.truncated;
      totalAvailable = summary.total;
    } else {
      // productInventories/qrTransactions nhận dữ liệu qua webhook.
      const result = { ...base, skipped: true, durationMs: Date.now() - startedAt.getTime() };
      await prisma.kv_sync_logs.update({
        where: { id: log.id },
        data: { status: "SKIPPED", message: "Phân hệ nhận dữ liệu qua webhook", finishedAt: new Date() },
      });
      return result;
    }

    base.processed = processed;
    base.failed = failed;
    base.durationMs = Date.now() - startedAt.getTime();

    // Chỉ đẩy cursor khi không lọc chi nhánh, tránh bỏ sót chi nhánh khác.
    const advance = options.branchIds?.length ? undefined : new Date(Math.min(toDate.getTime(), Date.now()));
    const status = truncated ? "PARTIAL" : failed ? "PARTIAL" : "SUCCESS";
    const message = truncated
      ? `Đã tải ${processed}/${totalAvailable} bản ghi rồi chạm giới hạn ${kiotvietConfig().maxPages} trang; dùng fromDate/toDate để tải tiếp`
      : `${processed} bản ghi${failed ? `, ${failed} lỗi` : ""}${lastError ? ` (${lastError})` : ""}`;
    await writeCursor(key, {
      lastModifiedFrom: advance,
      lastStatus: status,
      lastMessage: message,
    });

    await prisma.kv_sync_logs.update({
      where: { id: log.id },
      data: {
        status,
        message,
        fetched: base.fetched,
        processed,
        failed,
        durationMs: base.durationMs,
        errorDetail: lastError ? lastError.slice(0, 4000) : null,
        finishedAt: new Date(),
      },
    });

    return base;
  } catch (error: any) {
    const message = error?.message || "Đồng bộ thất bại";
    await writeCursor(key, { lastStatus: "ERROR", lastMessage: message }).catch(() => undefined);
    await prisma.kv_sync_logs
      .update({
        where: { id: log.id },
        data: {
          status: "ERROR",
          message: message.slice(0, 500),
          errorDetail: String(error?.stack || message).slice(0, 4000),
          durationMs: Date.now() - startedAt.getTime(),
          finishedAt: new Date(),
        },
      })
      .catch(() => undefined);
    return { ...base, durationMs: Date.now() - startedAt.getTime(), error: message };
  }
}

/** Chạy lần lượt các phân hệ của một nhóm. */
export async function runGroupSync(
  group: keyof typeof KIOTVIET_SYNC_GROUPS,
  options: KiotVietSyncRunOptions = {},
): Promise<KiotVietResourceSyncResult[]> {
  const results: KiotVietResourceSyncResult[] = [];
  for (const key of KIOTVIET_SYNC_GROUPS[group]) {
    results.push(await runResourceSync(key, options));
  }
  return results;
}

export async function runMasterSync(options: KiotVietSyncRunOptions = {}) {
  return runGroupSync("master", options);
}

export async function runTransactionSync(options: KiotVietSyncRunOptions = {}) {
  return runGroupSync("transaction", options);
}

export async function runMarketingSync(options: KiotVietSyncRunOptions = {}) {
  return runGroupSync("marketing", options);
}

/**
 * Làm mới dòng hàng + thanh toán của các hóa đơn gần đây.
 *
 * Danh sách hóa đơn chỉ trả `invoiceDetails`/`payments` khi bật includePayment.
 * Trước đây backfill và worker không gửi tham số này nên bảng thanh toán trống.
 * Hàm này chạy một lần sau khi server khởi động để dashboard có dữ liệu ngay,
 * không đụng tới cursor đồng bộ.
 */
let invoiceDetailsRefreshRunning = false;

export async function refreshRecentInvoiceDetails(days = 3) {
  if (invoiceDetailsRefreshRunning) {
    return { fetched: 0, processed: 0, failed: 0, skipped: true };
  }
  if (!isKiotVietConfigured()) {
    return { fetched: 0, processed: 0, failed: 0, skipped: true };
  }
  invoiceDetailsRefreshRunning = true;
  const safeDays = Math.max(1, Math.min(31, Math.floor(days)));
  const to = new Date();
  const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - (safeDays - 1), 0, 0, 0, 0);
  const startedAt = new Date();
  let fetched = 0;
  let processed = 0;
  let failed = 0;
  const log = await prisma.kv_sync_logs.create({
    data: {
      syncKey: "refresh:invoices:details",
      resource: "invoices",
      status: "RUNNING",
      message: `Làm mới dòng hàng/thanh toán ${safeDays} ngày gần nhất`,
      startedAt,
    },
  });
  try {
    const summary = await kiotvietSdk.forEachPage<Record<string, any>>(
      "/invoices",
      {
        fromPurchaseDate: formatKiotVietDateTime(from),
        toPurchaseDate: formatKiotVietDateTime(to),
        includePayment: true,
        includeInvoiceDetails: true,
      },
      {
        maxPages: kiotvietConfig().maxPages,
        orderBy: "id",
        onPage: async rows => {
          for (const raw of rows) {
            if (!raw || typeof raw !== "object") continue;
            try {
              await RESOURCE_HANDLERS.invoices.upsert(raw);
              processed += 1;
            } catch (error: any) {
              failed += 1;
              console.error("[kiotviet-sync] refresh invoice failed:", error?.message || error);
            }
          }
          fetched += rows.length;
        },
      },
    );
    const status = failed ? "PARTIAL" : "SUCCESS";
    const message = `${processed}/${summary.total ?? fetched} hóa đơn ${safeDays} ngày gần nhất${failed ? `, ${failed} lỗi` : ""}`;
    await prisma.kv_sync_logs
      .update({
        where: { id: log.id },
        data: {
          status,
          message,
          fetched,
          processed,
          failed,
          finishedAt: new Date(),
          durationMs: Date.now() - startedAt.getTime(),
        },
      })
      .catch(() => undefined);
    console.log(`[kiotviet-sync] refresh invoice details: ${message}`);
    return { fetched, processed, failed, skipped: false };
  } catch (error: any) {
    const message = error?.message || "Làm mới hóa đơn gần đây thất bại";
    await prisma.kv_sync_logs
      .update({
        where: { id: log.id },
        data: {
          status: "ERROR",
          message: String(message).slice(0, 500),
          fetched,
          processed,
          failed,
          finishedAt: new Date(),
          durationMs: Date.now() - startedAt.getTime(),
        },
      })
      .catch(() => undefined);
    console.warn("[kiotviet-sync] refresh invoice details failed:", message);
    return { fetched, processed, failed, skipped: false, error: message };
  } finally {
    invoiceDetailsRefreshRunning = false;
  }
}

/** Đồng bộ toàn bộ các phân hệ hoạt động (dùng cho nút "Đồng bộ ngay"). */
export async function runFullSync(options: KiotVietSyncRunOptions = {}) {
  const groups: Array<keyof typeof KIOTVIET_SYNC_GROUPS> = ["master", "transaction", "marketing"];
  const results: KiotVietResourceSyncResult[] = [];
  for (const group of groups) {
    results.push(...(await runGroupSync(group, options)));
  }
  const totals = results.reduce(
    (accumulator, item) => ({
      processed: accumulator.processed + item.processed,
      failed: accumulator.failed + item.failed,
      fetched: accumulator.fetched + item.fetched,
    }),
    { processed: 0, failed: 0, fetched: 0 },
  );
  return { results, totals };
}

// ---------------------------------------------------------------------------
// Backfill lịch sử theo từng tháng
// ---------------------------------------------------------------------------

export type KiotVietBackfillMonthResult = {
  month: string;
  status: "SUCCESS" | "PARTIAL" | "ERROR" | "SKIPPED";
  fetched: number;
  processed: number;
  failed: number;
  durationMs: number;
  error?: string;
};

export type KiotVietBackfillMonthView = {
  month: string;
  /** Số bản ghi hiện có trong DB thuộc tháng này. */
  dbCount: number;
  status: string;
  fetched: number;
  processed: number;
  failed: number;
  message: string | null;
  finishedAt: string | null;
};

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

function parseMonth(month: string): { year: number; month: number } {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new HttpError(400, "INVALID_MONTH", "Tháng phải có định dạng YYYY-MM");
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** Danh sách tháng YYYY-MM trong khoảng [fromMonth, toMonth]. */
export function listMonthKeys(fromMonth: string, toMonth: string): string[] {
  const start = parseMonth(fromMonth);
  const end = parseMonth(toMonth);
  const startIndex = start.year * 12 + (start.month - 1);
  const endIndex = end.year * 12 + (end.month - 1);
  if (endIndex < startIndex) {
    throw new HttpError(400, "INVALID_MONTH_RANGE", "Tháng kết thúc phải từ tháng bắt đầu trở đi");
  }
  const months: string[] = [];
  for (let index = startIndex; index <= endIndex; index += 1) {
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    months.push(`${year}-${String(month).padStart(2, "0")}`);
  }
  return months;
}

function monthBounds(month: string): { from: Date; to: Date } {
  const { year, month: monthNumber } = parseMonth(month);
  return {
    from: new Date(year, monthNumber - 1, 1, 0, 0, 0, 0),
    // KiotViet tính trọn ngày của toPurchaseDate nên dùng ngày cuối tháng.
    to: new Date(year, monthNumber, 0, 23, 59, 59, 0),
  };
}

function backfillPrefix(key: KiotVietResourceKey) {
  return `backfill:${key}:`;
}

let invoiceBackfillRunning = false;

export function isInvoiceBackfillRunning() {
  return invoiceBackfillRunning;
}

async function runBackfillMonth(
  key: KiotVietResourceKey,
  month: string,
): Promise<KiotVietBackfillMonthResult> {
  const definition = KIOTVIET_RESOURCES[key];
  const handler = RESOURCE_HANDLERS[key];
  const startedAt = new Date();
  const log = await prisma.kv_sync_logs.create({
    data: {
      syncKey: `${backfillPrefix(key)}${month}`,
      resource: key,
      status: "RUNNING",
      message: `Backfill tháng ${month}`,
      startedAt,
    },
  });

  if (definition.supported === false || !definition.capabilities.includes("list")) {
    const message = "Phân hệ không hỗ trợ tải danh sách";
    await prisma.kv_sync_logs.update({
      where: { id: log.id },
      data: { status: "SKIPPED", message, finishedAt: new Date() },
    });
    return { month, status: "SKIPPED", fetched: 0, processed: 0, failed: 0, durationMs: 0 };
  }

  try {
    if (!isKiotVietConfigured()) {
      throw new HttpError(503, "KIOTVIET_NOT_CONFIGURED", "Chưa cấu hình thông tin kết nối KiotViet");
    }

    const { from, to } = monthBounds(month);
    const params: Record<string, unknown> = {};
    if (key === "invoices") {
      // Lọc theo ngày giao dịch để mỗi tháng là một khoảng độc lập.
      params.fromPurchaseDate = formatKiotVietDateTime(from);
      params.toPurchaseDate = formatKiotVietDateTime(to);
      // Trả kèm dòng hàng + thanh toán để dashboard có dữ liệu ngay.
      params.includePayment = true;
      params.includeInvoiceDetails = true;
    } else if (handler.supportsLastModified) {
      params.lastModifiedFrom = formatKiotVietDateTime(from);
      params.toDate = formatKiotVietDateTime(to);
    }

    let fetched = 0;
    let processed = 0;
    let failed = 0;
    let lastError: string | undefined;

    const summary = await kiotvietSdk.forEachPage<Record<string, any>>(definition.path, params, {
      maxPages: kiotvietConfig().maxPages,
      orderBy: definition.orderBy,
      onPage: async (rows, meta) => {
        for (const raw of rows) {
          if (!raw || typeof raw !== "object") continue;
          try {
            await handler.upsert(raw);
            processed += 1;
          } catch (error: any) {
            failed += 1;
            lastError = error?.message || String(error);
            console.error(`[kiotviet-backfill] ${key} ${month} upsert failed:`, lastError);
          }
        }
        fetched += rows.length;
        if (meta.page % 5 === 0 || (meta.total !== undefined && fetched >= meta.total)) {
          await prisma.kv_sync_logs
            .update({
              where: { id: log.id },
              data: {
                fetched,
                processed,
                failed,
                message: `Backfill ${month}: ${fetched}${meta.total ? `/${meta.total}` : ""} bản ghi`,
              },
            })
            .catch(() => undefined);
        }
      },
    });

    const status: KiotVietBackfillMonthResult["status"] = summary.truncated
      ? "PARTIAL"
      : failed
        ? "PARTIAL"
        : "SUCCESS";
    const message = summary.truncated
      ? `Tháng ${month}: đã tải ${processed}/${summary.total} bản ghi rồi chạm giới hạn ${kiotvietConfig().maxPages} trang`
      : `Tháng ${month}: ${processed} bản ghi${failed ? `, ${failed} lỗi` : ""}`;
    const durationMs = Date.now() - startedAt.getTime();

    await prisma.kv_sync_logs.update({
      where: { id: log.id },
      data: {
        status,
        message,
        fetched,
        processed,
        failed,
        durationMs,
        errorDetail: lastError ? lastError.slice(0, 4000) : null,
        finishedAt: new Date(),
      },
    });

    return { month, status, fetched, processed, failed, durationMs, error: lastError };
  } catch (error: any) {
    const message = error?.message || "Backfill thất bại";
    const durationMs = Date.now() - startedAt.getTime();
    await prisma.kv_sync_logs
      .update({
        where: { id: log.id },
        data: {
          status: "ERROR",
          message: message.slice(0, 500),
          errorDetail: String(error?.stack || message).slice(0, 4000),
          durationMs,
          finishedAt: new Date(),
        },
      })
      .catch(() => undefined);
    return { month, status: "ERROR", fetched: 0, processed: 0, failed: 0, durationMs, error: message };
  }
}

async function completedBackfillMonths(key: KiotVietResourceKey): Promise<Set<string>> {
  const prefix = backfillPrefix(key);
  const logs = await prisma.kv_sync_logs.findMany({
    where: { syncKey: { startsWith: prefix }, status: "SUCCESS" },
    select: { syncKey: true },
  });
  return new Set(logs.map(log => log.syncKey.slice(prefix.length)));
}

/**
 * Backfill lịch sử theo từng tháng, tuần tự để không làm quá tải API.
 * Mặc định bỏ qua tháng đã SUCCESS; đặt force=true để tải lại.
 * Dừng ngay khi gặp lỗi kết nối để tránh lặp vô ích qua nhiều tháng.
 */
export async function runInvoiceBackfill(options: {
  fromMonth: string;
  toMonth: string;
  resource?: KiotVietResourceKey;
  force?: boolean;
}): Promise<{ months: KiotVietBackfillMonthResult[] }> {
  if (invoiceBackfillRunning) {
    throw new HttpError(409, "KIOTVIET_BACKFILL_RUNNING", "Đang có tiến trình backfill chạy");
  }
  const key = options.resource ?? "invoices";
  invoiceBackfillRunning = true;
  try {
    const months = listMonthKeys(options.fromMonth, options.toMonth);
    const completed = options.force ? new Set<string>() : await completedBackfillMonths(key);
    const results: KiotVietBackfillMonthResult[] = [];
    for (const month of months) {
      if (completed.has(month)) {
        results.push({ month, status: "SKIPPED", fetched: 0, processed: 0, failed: 0, durationMs: 0 });
        continue;
      }
      const result = await runBackfillMonth(key, month);
      results.push(result);
      if (result.status === "ERROR") break;
    }
    return { months: results };
  } finally {
    invoiceBackfillRunning = false;
  }
}

/** Trạng thái backfill theo tháng + số hóa đơn hiện có trong DB. */
export async function getInvoiceBackfillStatus(options: {
  fromMonth: string;
  toMonth: string;
  resource?: KiotVietResourceKey;
}) {
  const key = options.resource ?? "invoices";
  const prefix = backfillPrefix(key);
  const months = listMonthKeys(options.fromMonth, options.toMonth);
  const [logs, counts] = await Promise.all([
    prisma.kv_sync_logs.findMany({
      where: { syncKey: { startsWith: prefix } },
      orderBy: { startedAt: "desc" },
    }),
    prisma.$queryRaw<Array<{ ym: string | null; n: bigint }>>`
      SELECT DATE_FORMAT(purchaseDate, '%Y-%m') AS ym, COUNT(*) AS n
      FROM kv_invoices
      WHERE isDeleted = 0
      GROUP BY ym
    `,
  ]);

  const countByMonth = new Map<string, number>();
  for (const row of counts) {
    if (row.ym) countByMonth.set(String(row.ym), Number(row.n));
  }

  const latest = new Map<string, (typeof logs)[number]>();
  for (const log of logs) {
    const month = log.syncKey.slice(prefix.length);
    if (!latest.has(month)) latest.set(month, log);
  }

  const views: KiotVietBackfillMonthView[] = months.map(month => {
    const log = latest.get(month);
    return {
      month,
      dbCount: countByMonth.get(month) ?? 0,
      status: log?.status ?? "IDLE",
      fetched: toNumber(log?.fetched),
      processed: toNumber(log?.processed),
      failed: toNumber(log?.failed),
      message: log?.message ?? null,
      finishedAt: log?.finishedAt ? log.finishedAt.toISOString() : null,
    };
  });

  return {
    running: invoiceBackfillRunning,
    resource: key,
    months: views,
    summary: {
      months: views.length,
      done: views.filter(view => view.status === "SUCCESS").length,
      pending: views.filter(view => view.status !== "SUCCESS").length,
      dbCount: views.reduce((total, view) => total + view.dbCount, 0),
    },
  };
}

export type KiotVietSyncCursorView = {
  resource: KiotVietResourceKey;
  label: string;
  group: string;
  lastModifiedFrom: string | null;
  lastRunAt: string | null;
  lastStatus: string;
  lastMessage: string | null;
  /** Endpoint đã mở trên tenant hiện tại. */
  supported: boolean;
  /** Có nhận dữ liệu từ webhook. */
  webhook: boolean;
  /** Có trong lịch polling tự động (worker). */
  scheduled: boolean;
};

export type KiotVietSyncLogView = {
  id: string;
  resource: string;
  status: string;
  message: string | null;
  fetched: number;
  processed: number;
  failed: number;
  durationMs: number;
  startedAt: string;
  finishedAt: string | null;
};

/** Bảng giám sát trạng thái đồng bộ cho Tab 6 của ERP. */
export async function getSyncOverview(limit = 30) {
  const groupOf = new Map<KiotVietResourceKey, string>();
  for (const [group, keys] of Object.entries(KIOTVIET_SYNC_GROUPS)) {
    for (const key of keys) groupOf.set(key, group);
  }
  const activeKeys = new Set<KiotVietResourceKey>(groupOf.keys());
  const [cursors, logs] = await Promise.all([
    prisma.kv_sync_cursors.findMany({ orderBy: { resource: "asc" } }),
    prisma.kv_sync_logs.findMany({ orderBy: { startedAt: "desc" }, take: Math.min(Math.max(limit, 1), 200) }),
  ]);

  const cursorByKey = new Map(cursors.map(cursor => [cursor.resource, cursor]));
  const cursorViews: KiotVietSyncCursorView[] = Object.values(KIOTVIET_RESOURCES).map(definition => {
    const key = definition.key;
    const cursor = cursorByKey.get(key);
    const supported = definition.supported !== false;
    return {
      resource: key,
      label: definition.label,
      group: groupOf.get(key) ?? definition.group,
      lastModifiedFrom: cursor?.lastModifiedFrom ? cursor.lastModifiedFrom.toISOString() : null,
      lastRunAt: cursor?.lastRunAt ? cursor.lastRunAt.toISOString() : null,
      // Phân hệ chưa mở không hiển thị lỗi 404 lịch sử; trạng thái thật là SKIPPED.
      lastStatus: supported ? cursor?.lastStatus ?? "IDLE" : "SKIPPED",
      lastMessage: supported
        ? cursor?.lastMessage ?? null
        : "Endpoint chưa mở trên tenant KiotViet FnB hiện tại",
      supported,
      webhook: Boolean(definition.webhook),
      scheduled: activeKeys.has(key),
    };
  });

  const logViews: KiotVietSyncLogView[] = logs.map(entry => {
    const definition = KIOTVIET_RESOURCES[entry.resource as KiotVietResourceKey];
    // Log 404 lịch sử của phân hệ chưa mở: hiển thị SKIPPED thay vì ERROR.
    const unsupportedError = definition?.supported === false && entry.status === "ERROR";
    return {
      id: String(entry.id),
      resource: definition?.label ?? entry.resource,
      status: unsupportedError ? "SKIPPED" : entry.status,
      message: unsupportedError
        ? "Endpoint chưa mở trên tenant KiotViet FnB hiện tại"
        : entry.message,
      fetched: toNumber(entry.fetched),
      processed: toNumber(entry.processed),
      failed: toNumber(entry.failed),
      durationMs: toNumber(entry.durationMs),
      startedAt: entry.startedAt.toISOString(),
      finishedAt: entry.finishedAt ? entry.finishedAt.toISOString() : null,
    };
  });

  const summary = cursorViews.reduce(
    (accumulator, item) => {
      if (item.lastStatus === "ERROR") accumulator.error += 1;
      else if (item.lastStatus === "PARTIAL") accumulator.partial += 1;
      else if (item.lastStatus === "SUCCESS") accumulator.success += 1;
      return accumulator;
    },
    { success: 0, partial: 0, error: 0 },
  );

  return {
    configured: isKiotVietConfigured(),
    enabled: kiotvietConfig().enabled,
    transactionIntervalSeconds: kiotvietConfig().transactionSyncSeconds,
    masterIntervalMinutes: kiotvietConfig().masterSyncMinutes,
    summary,
    cursors: cursorViews,
    logs: logViews,
  };
}
