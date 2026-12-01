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
        params.lastModifiedTo = formatKiotVietDateTime(options.toDate);
      }
      if (options.branchIds?.length) params.branchIds = options.branchIds;
      if (key === "products") params.includeInventory = true;

      // Xử lý theo từng trang để tiến độ được lưu dần và không giữ toàn bộ
      // dữ liệu lớn (vd. 50k khách hàng) trong RAM.
      const summary = await kiotvietSdk.forEachPage<Record<string, any>>(definition.path, params, {
        maxPages: kiotvietConfig().maxPages,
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
    return {
      resource: key,
      label: definition.label,
      group: groupOf.get(key) ?? definition.group,
      lastModifiedFrom: cursor?.lastModifiedFrom ? cursor.lastModifiedFrom.toISOString() : null,
      lastRunAt: cursor?.lastRunAt ? cursor.lastRunAt.toISOString() : null,
      lastStatus: cursor?.lastStatus ?? "IDLE",
      lastMessage: cursor?.lastMessage ?? null,
      supported: definition.supported !== false,
      webhook: Boolean(definition.webhook),
      scheduled: activeKeys.has(key),
    };
  });

  const logViews: KiotVietSyncLogView[] = logs.map(entry => ({
    id: String(entry.id),
    resource: KIOTVIET_RESOURCES[entry.resource as KiotVietResourceKey]?.label ?? entry.resource,
    status: entry.status,
    message: entry.message,
    fetched: toNumber(entry.fetched),
    processed: toNumber(entry.processed),
    failed: toNumber(entry.failed),
    durationMs: toNumber(entry.durationMs),
    startedAt: entry.startedAt.toISOString(),
    finishedAt: entry.finishedAt ? entry.finishedAt.toISOString() : null,
  }));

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
