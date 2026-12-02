import { prisma } from "@challenge/database";
import { isKiotVietConfigured, kiotvietConfig } from "./kiotviet.client";
import { runMarketingSync, runMasterSync, runTransactionSync, refreshRecentInvoiceDetails } from "./kiotviet.sync";

let transactionTimer: NodeJS.Timeout | null = null;
let masterTimer: NodeJS.Timeout | null = null;
let initialTimer: NodeJS.Timeout | null = null;
let transactionRunning = false;
let masterRunning = false;

function summarize(results: { processed: number; failed: number }[]) {
  return results.reduce(
    (accumulator, item) => ({
      processed: accumulator.processed + item.processed,
      failed: accumulator.failed + item.failed,
    }),
    { processed: 0, failed: 0 },
  );
}

async function runTransactions() {
  if (transactionRunning) return;
  transactionRunning = true;
  try {
    const results = await runTransactionSync({ branchIds: [] });
    const totals = summarize(results);
    if (totals.processed > 0 || totals.failed > 0) {
      console.log(`[kiotviet-sync] transaction processed=${totals.processed} failed=${totals.failed}`);
    }
  } catch (error: any) {
    console.error("[kiotviet-sync] transaction error:", error?.message || error);
  } finally {
    transactionRunning = false;
  }
}

async function runMaster() {
  if (masterRunning) return;
  masterRunning = true;
  try {
    const results = [...(await runMasterSync({ branchIds: [] })), ...(await runMarketingSync({ branchIds: [] }))];
    const totals = summarize(results);
    if (totals.processed > 0 || totals.failed > 0) {
      console.log(`[kiotviet-sync] master processed=${totals.processed} failed=${totals.failed}`);
    }
  } catch (error: any) {
    console.error("[kiotviet-sync] master error:", error?.message || error);
  } finally {
    masterRunning = false;
  }
}

/**
 * Đánh dấu các log RUNNING còn sót lại sau khi server khởi động lại.
 * Không có tiến trình đồng bộ nào sống sót qua restart, nên mọi log RUNNING
 * tại thời điểm khởi động đều là log bị bỏ dở.
 */
async function cleanupStaleLogs() {
  try {
    const result = await prisma.kv_sync_logs.updateMany({
      where: { status: "RUNNING" },
      data: {
        status: "ERROR",
        message: "Bị gián đoạn (server khởi động lại)",
        finishedAt: new Date(),
      },
    });
    if (result.count > 0) {
      console.log(`[kiotviet-sync] đánh dấu ${result.count} log RUNNING bị bỏ dở`);
    }
  } catch (error: any) {
    console.warn("[kiotviet-sync] cleanup stale logs failed:", error?.message || error);
  }
}

/**
 * Đồng bộ kép dự phòng cho webhook:
 * - Giao dịch (hóa đơn, đặt hàng, sổ quỹ, kho...) mỗi 30 giây.
 * - Danh mục nền tảng & khuyến mãi mỗi 15 phút.
 * Tắt bằng KIOTVIET_SYNC_ENABLED=false.
 */
export function startKiotVietSyncWorker() {
  if (transactionTimer || masterTimer || initialTimer) return;
  const config = kiotvietConfig();
  if (!config.enabled) {
    console.log("[kiotviet-sync] disabled by KIOTVIET_SYNC_ENABLED=false");
    return;
  }
  if (!isKiotVietConfigured()) {
    console.log("[kiotviet-sync] skipped: chưa cấu hình thông tin KiotViet");
    return;
  }

  const transactionMs = config.transactionSyncSeconds * 1000;
  const masterMs = config.masterSyncMinutes * 60_000;
  void cleanupStaleLogs();
  console.log(
    `[kiotviet-sync] worker started: transaction ${config.transactionSyncSeconds}s, master ${config.masterSyncMinutes}min`,
  );

  initialTimer = setTimeout(() => {
    initialTimer = null;
    void (async () => {
      // Sau khi deploy/khởi động lại, làm mới dòng hàng + thanh toán của hóa đơn
      // vài ngày gần nhất để "Món đã bán" và "Cơ cấu thanh toán" có dữ liệu ngay.
      await refreshRecentInvoiceDetails(3).catch(() => undefined);
      void runMaster();
      void runTransactions();
      masterTimer = setInterval(() => void runMaster(), masterMs);
      transactionTimer = setInterval(() => void runTransactions(), transactionMs);
    })();
  }, Math.min(10_000, transactionMs));
}

export function stopKiotVietSyncWorker() {
  if (initialTimer) clearTimeout(initialTimer);
  if (transactionTimer) clearInterval(transactionTimer);
  if (masterTimer) clearInterval(masterTimer);
  initialTimer = null;
  transactionTimer = null;
  masterTimer = null;
}
