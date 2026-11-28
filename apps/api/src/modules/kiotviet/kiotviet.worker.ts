import { isKiotVietConfigured, kiotvietConfig } from "./kiotviet.client";
import { runInvoiceSync } from "./kiotviet.service";

let intervalTimer: NodeJS.Timeout | null = null;
let initialTimer: NodeJS.Timeout | null = null;
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    const result = await runInvoiceSync({ branchIds: [] });
    if (result.processed > 0 || result.failed > 0) {
      console.log(
        `[kiotviet-sync] fetched=${result.fetched} processed=${result.processed} failed=${result.failed}`,
      );
    }
  } catch (error: any) {
    // Bỏ qua im lặng khi người dùng đang chạy "Đồng bộ ngay".
    if (error?.code === "KIOTVIET_SYNC_IN_PROGRESS") return;
    console.error("[kiotviet-sync] error:", error?.message || error);
  } finally {
    running = false;
  }
}

/**
 * Worker polling mỗi 30 giây (mặc định), gọi /invoices với lastModifiedFrom
 * của lần đồng bộ trước. Tắt bằng KIOTVIET_SYNC_ENABLED=false.
 */
export function startKiotVietSyncWorker() {
  if (intervalTimer || initialTimer) return;
  const config = kiotvietConfig();
  if (!config.enabled) {
    console.log("[kiotviet-sync] disabled by KIOTVIET_SYNC_ENABLED=false");
    return;
  }
  if (!isKiotVietConfigured()) {
    console.log("[kiotviet-sync] skipped: chưa cấu hình thông tin KiotViet");
    return;
  }
  const intervalMs = config.intervalSeconds * 1000;
  console.log(`[kiotviet-sync] worker started, every ${config.intervalSeconds}s`);
  initialTimer = setTimeout(() => {
    initialTimer = null;
    void tick();
    intervalTimer = setInterval(() => void tick(), intervalMs);
  }, Math.min(10_000, intervalMs));
}

export function stopKiotVietSyncWorker() {
  if (initialTimer) clearTimeout(initialTimer);
  if (intervalTimer) clearInterval(intervalTimer);
  initialTimer = null;
  intervalTimer = null;
}
