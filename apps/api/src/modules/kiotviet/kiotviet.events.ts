import { prisma } from "@challenge/database";
import { normalizeKeys, toText } from "./kiotviet.normalize";
import { RESOURCE_HANDLERS, upsertProductInventory } from "./kiotviet.resources";
import type { KiotVietResourceKey } from "./kiotviet.sdk";

type AnyRecord = Record<string, any>;

const pick = (source: AnyRecord | null | undefined, ...keys: string[]): unknown => {
  if (!source) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
};

/** Tiền tố sự kiện -> phân hệ. Khớp với các sự kiện trong KIOTVIET_WEBHOOK_EVENTS. */
const EVENT_RESOURCE_MAP: Record<string, KiotVietResourceKey> = {
  customer: "customers",
  product: "products",
  invoice: "invoices",
  order: "orders",
  category: "categories",
  branch: "branches",
  pricebook: "pricebooks",
  pricebookdetail: "pricebookDetails",
  payment: "qrTransactions",
};

export type KiotVietWebhookEventItem = { action: string; data: AnyRecord };

/**
 * Trích danh sách sự kiện từ payload webhook KiotViet.
 * Hỗ trợ cả PascalCase lẫn camelCase và nhiều kiểu bọc dữ liệu.
 */
export function extractWebhookEvents(payload: unknown): KiotVietWebhookEventItem[] {
  const root = normalizeKeys(payload) as AnyRecord;
  if (!root || typeof root !== "object") return [];
  const action = toText(pick(root, "action", "eventName", "event", "type"));
  const candidates = [root.data, root.notifications, root.items, root.records, root.payload, root.result];
  const rows: AnyRecord[] = [];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      rows.push(...(candidate.filter(Boolean) as AnyRecord[]));
      break;
    }
    if (candidate && typeof candidate === "object") {
      rows.push(candidate as AnyRecord);
      break;
    }
  }
  if (!rows.length && pick(root, "id", "invoiceId", "productId") !== undefined) rows.push(root);
  // Không có action: giữ tương thích với webhook hóa đơn định dạng cũ.
  const resolvedAction = action || "invoice.update";
  return rows.map(row => {
    // Một số payload bọc từng sự kiện dạng { Action, Data }.
    const rowAction = toText(pick(row, "action", "eventName", "event", "type"));
    const rowData = row.data && typeof row.data === "object" ? (row.data as AnyRecord) : row;
    return { action: rowAction || resolvedAction, data: rowData };
  });
}

function resolveEvent(action: string) {
  const normalized = action.trim().toLowerCase();
  const isDelete = normalized.endsWith(".delete");
  const prefix = normalized.split(".")[0];
  return { normalized, isDelete, prefix };
}

async function applyEvent(event: KiotVietWebhookEventItem) {
  const { normalized, isDelete, prefix } = resolveEvent(event.action);

  // KiotViet gửi sự kiện ping để kiểm tra endpoint khi đăng ký webhook.
  if (prefix === "ping") return;

  // Tồn kho: payload chứa productId + branchId + số lượng.
  if (prefix === "stock") {
    await upsertProductInventory(event.data);
    return;
  }

  const key = EVENT_RESOURCE_MAP[prefix];
  if (!key) throw new Error(`Sự kiện webhook không hỗ trợ: ${event.action}`);
  const handler = RESOURCE_HANDLERS[key];

  if (isDelete) {
    const id = pick(
      event.data,
      "id",
      "invoiceId",
      "productId",
      "orderId",
      "branchId",
      "categoryId",
      "pricebookId",
      "pricebookDetailId",
      "transactionId",
      "voucherId",
      "couponId",
    );
    if (id === undefined) throw new Error(`Sự kiện ${normalized} thiếu id`);
    await handler.markDeleted(id);
    return;
  }

  await handler.upsert(event.data);
}

/**
 * Bộ định tuyến sự kiện webhook: xử lý cả .update và .delete cho toàn bộ sự kiện.
 * Chạy nền sau khi đã phản hồi 200 cho KiotViet.
 */
export async function handleKiotVietWebhook(payload: unknown) {
  const events = extractWebhookEvents(payload);
  if (!events.length) return { total: 0, processed: 0, failed: 0 };
  if (process.env.KIOTVIET_DEBUG === "true") {
    console.log("[kiotviet] webhook events:", events.map(event => event.action).join(", "));
  }

  let processed = 0;
  let failed = 0;
  const errors: string[] = [];
  const startedAt = new Date();

  for (const event of events) {
    try {
      await applyEvent(event);
      processed += 1;
    } catch (error: any) {
      failed += 1;
      errors.push(`${event.action}: ${error?.message || error}`);
      console.error(`[kiotviet] webhook ${event.action} failed:`, error?.message || error);
    }
  }

  await prisma.kv_sync_logs
    .create({
      data: {
        syncKey: "webhook",
        resource: events[0]?.action?.split(".")[0] || "webhook",
        status: failed ? "PARTIAL" : "SUCCESS",
        message: `${processed} sự kiện${failed ? `, ${failed} lỗi` : ""}`.slice(0, 500),
        fetched: events.length,
        processed,
        failed,
        durationMs: Date.now() - startedAt.getTime(),
        errorDetail: errors.length ? errors.join("\n").slice(0, 4000) : null,
        startedAt,
        finishedAt: new Date(),
      },
    })
    .catch(error => console.error("[kiotviet] webhook log failed:", error?.message || error));

  return { total: events.length, processed, failed };
}
