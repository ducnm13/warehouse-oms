import { prisma } from "@challenge/database";
import type {
  KiotVietBranch,
  KiotVietDashboardData,
  KiotVietDashboardQuery,
  KiotVietInvoice,
  KiotVietSyncInput,
} from "@challenge/contracts";
import { HttpError } from "../../common/http-error";
import {
  formatKiotVietDateTime,
  normalizeInvoice,
  toNumber,
  type NormalizedInvoice,
} from "./kiotviet.normalize";
import { isKiotVietConfigured, kiotvietClient } from "./kiotviet.client";

const SYNC_KEY = "invoices";
const PAGE_SIZE = 100;
const OVERLAP_MINUTES = 5;

let syncRunning = false;

const num = (value: unknown) => toNumber(value);
const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

function startOfDay(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

function endOfDay(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 23, 59, 59, 999);
}

function toDateOnly(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function resolveDashboardRange(query: KiotVietDashboardQuery) {
  const today = toDateOnly(new Date());
  const fromDate = query.fromDate || today;
  const toDate = query.toDate || today;
  return { fromDate, toDate };
}

const PAYMENT_LABELS: Record<string, string> = {
  cash: "Tiền mặt",
  card: "Thẻ",
  creditcard: "Thẻ tín dụng",
  transfer: "Chuyển khoản",
  bank: "Chuyển khoản",
  banking: "Chuyển khoản",
  momo: "Ví MoMo",
  vnpay: "VNPay",
  zalopay: "ZaloPay",
  viettelmoney: "Viettel Money",
  point: "Điểm tích lũy",
  voucher: "Voucher",
};

function paymentLabel(paymentMethod: string | null, methodName: string | null) {
  if (methodName) return methodName;
  if (!paymentMethod) return "Khác";
  return PAYMENT_LABELS[paymentMethod.toLowerCase()] || paymentMethod;
}

function mapInvoice(row: any): KiotVietInvoice {
  const items = (row.items || []).map((item: any) => {
    let comboItems: any[] | undefined;
    if (item.comboItems) {
      try {
        const parsed = JSON.parse(item.comboItems);
        if (Array.isArray(parsed) && parsed.length) comboItems = parsed;
      } catch {
        comboItems = undefined;
      }
    }
    return {
      id: Number(item.id),
      productId: item.productId === null ? null : Number(item.productId),
      productCode: item.productCode ?? null,
      productName: item.productName || "",
      quantity: num(item.quantity),
      price: num(item.price),
      discount: num(item.discount),
      total: num(item.total),
      unitName: item.unitName ?? null,
      isCombo: Boolean(item.isCombo),
      parentItemId: item.parentItemId === null ? null : Number(item.parentItemId),
      note: item.note ?? null,
      ...(comboItems ? { comboItems } : {}),
    };
  });
  const payments = (row.payments || []).map((payment: any) => ({
    id: Number(payment.id),
    paymentMethod: payment.paymentMethod ?? null,
    methodName: paymentLabel(payment.paymentMethod, payment.methodName),
    amount: num(payment.amount),
  }));
  return {
    id: Number(row.id),
    code: row.code || "",
    branchId: row.branchId ?? null,
    branchName: row.branchName ?? null,
    purchaseDate: iso(row.purchaseDate) || "",
    status: Number(row.status ?? 0),
    statusValue: row.statusValue ?? null,
    customerName: row.customerName ?? null,
    customerPhone: row.customerPhone ?? null,
    total: num(row.total),
    paidAmount: num(row.paidAmount),
    debtAmount: num(row.debtAmount),
    itemCount: items.length,
    items,
    payments,
  };
}

/** Ghi một hóa đơn đã chuẩn hóa (dùng chung cho sync engine và webhook). */
export async function upsertInvoice(invoice: NormalizedInvoice) {
  const invoiceId = BigInt(invoice.id);
  const rawData = invoice.raw;

  // Webhook invoice.update có thể chỉ gửi phần đầu hóa đơn (Id + Status).
  // Khi đó chỉ cập nhật trạng thái, tuyệt đối không xóa dòng hàng/thanh toán đã có.
  const rawHasDetails = ["invoiceDetails", "details", "invoiceItems", "items", "products", "lines"].some(
    key => Array.isArray((invoice.raw as any)[key]),
  );
  if (!rawHasDetails && invoice.items.length === 0) {
    const existing = await prisma.kv_invoices.findUnique({
      where: { id: invoiceId },
      select: { id: true },
    });
    if (existing) {
      await prisma.kv_invoices.update({
        where: { id: invoiceId },
        data: {
          status: invoice.status,
          statusValue: invoice.statusValue,
          lastModifiedDate: invoice.lastModifiedDate ?? new Date(),
          rawData,
          syncedAt: new Date(),
        },
      });
    } else {
      // Chưa có hóa đơn gốc: bỏ qua để worker polling tải đầy đủ,
      // tránh tạo bản ghi rỗng với doanh thu 0.
      console.warn(`[kiotviet] bỏ qua webhook rút gọn cho hóa đơn chưa đồng bộ: ${invoice.id}`);
    }
    return;
  }

  await prisma.$transaction(async (tx: any) => {
    await tx.kv_invoices.upsert({
      where: { id: invoiceId },
      create: {
        id: invoiceId,
        code: invoice.code,
        branchId: invoice.branchId,
        branchName: invoice.branchName,
        purchaseDate: invoice.purchaseDate,
        createdDate: invoice.createdDate,
        status: invoice.status,
        statusValue: invoice.statusValue,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        customerPhone: invoice.customerPhone,
        total: invoice.total,
        subTotal: invoice.subTotal,
        discount: invoice.discount,
        totalPayment: invoice.totalPayment,
        paidAmount: invoice.paidAmount,
        debtAmount: invoice.debtAmount,
        saleChannel: invoice.saleChannel,
        note: invoice.note,
        lastModifiedDate: invoice.lastModifiedDate,
        rawData,
        syncedAt: new Date(),
      },
      update: {
        code: invoice.code,
        branchId: invoice.branchId,
        branchName: invoice.branchName,
        purchaseDate: invoice.purchaseDate,
        createdDate: invoice.createdDate,
        status: invoice.status,
        statusValue: invoice.statusValue,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        customerPhone: invoice.customerPhone,
        total: invoice.total,
        subTotal: invoice.subTotal,
        discount: invoice.discount,
        totalPayment: invoice.totalPayment,
        paidAmount: invoice.paidAmount,
        debtAmount: invoice.debtAmount,
        saleChannel: invoice.saleChannel,
        note: invoice.note,
        lastModifiedDate: invoice.lastModifiedDate,
        rawData,
        syncedAt: new Date(),
      },
    });

    // Xóa dòng con trước để tránh vướng khóa ngoại tự tham chiếu.
    await tx.kv_invoice_items.deleteMany({ where: { invoiceId, parentItemId: { not: null } } });
    await tx.kv_invoice_items.deleteMany({ where: { invoiceId } });
    await tx.kv_invoice_payments.deleteMany({ where: { invoiceId } });

    let sortOrder = 0;
    for (const item of invoice.items) {
      const created = await tx.kv_invoice_items.create({
        data: {
          invoiceId,
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          quantity: item.quantity,
          price: item.price,
          discount: item.discount,
          total: item.total,
          unitName: item.unitName,
          isCombo: item.isCombo,
          comboItems: item.comboItems.length ? JSON.stringify(item.comboItems) : null,
          note: item.note,
          sortOrder: sortOrder++,
        },
      });
      // Lưu thành phần combo thành dòng con để tra cứu; không tính doanh thu lần hai.
      for (const child of item.comboItems) {
        await tx.kv_invoice_items.create({
          data: {
            invoiceId,
            parentItemId: created.id,
            productId: child.productId,
            productCode: child.productCode,
            productName: child.productName,
            quantity: child.quantity,
            price: child.price,
            discount: 0,
            total: 0,
            unitName: child.unitName,
            isCombo: false,
            note: "Thành phần combo",
            sortOrder: sortOrder++,
          },
        });
      }
    }

    if (invoice.payments.length) {
      await tx.kv_invoice_payments.createMany({
        data: invoice.payments.map(payment => ({
          invoiceId,
          paymentMethod: payment.paymentMethod,
          methodName: payment.methodName,
          amount: payment.amount,
          paidDate: payment.paidDate,
          rawData: JSON.stringify(payment.raw),
        })),
      });
    }
  }, { maxWait: 15_000, timeout: 30_000 });
}

async function setSyncState(input: {
  lastSyncTime?: Date;
  lastRunAt: Date;
  lastStatus: string;
  lastMessage: string;
  invoiceCount?: number;
}) {
  const data = {
    lastRunAt: input.lastRunAt,
    lastStatus: input.lastStatus,
    lastMessage: input.lastMessage.slice(0, 500),
    ...(input.invoiceCount !== undefined ? { invoiceCount: input.invoiceCount } : {}),
    ...(input.lastSyncTime ? { lastSyncTime: input.lastSyncTime } : {}),
  };
  await prisma.kv_sync_state.upsert({
    where: { syncKey: SYNC_KEY },
    create: { syncKey: SYNC_KEY, ...data },
    update: data,
  });
}

export async function syncBranches() {
  const branches = await kiotvietClient.getBranches();
  let saved = 0;
  for (const branch of branches) {
    const id = Number(branch.id ?? branch.branchId);
    if (!Number.isFinite(id) || id <= 0) continue;
    const name = String(branch.branchName ?? branch.name ?? `Chi nhánh ${id}`).trim();
    const data = {
      name: name || `Chi nhánh ${id}`,
      address: branch.address ? String(branch.address) : null,
      phone: branch.phone ? String(branch.phone) : null,
      isActive: branch.isActive === false ? false : true,
    };
    await prisma.kv_branches.upsert({
      where: { id },
      create: { id, ...data },
      update: data,
    });
    saved += 1;
  }
  return saved;
}

export async function getSyncState() {
  const state = await prisma.kv_sync_state.findUnique({ where: { syncKey: SYNC_KEY } });
  return {
    lastSyncTime: iso(state?.lastSyncTime ?? null),
    lastRunAt: iso(state?.lastRunAt ?? null),
    lastStatus: state?.lastStatus || "IDLE",
    lastMessage: state?.lastMessage || null,
    invoiceCount: state?.invoiceCount ?? 0,
  };
}

export async function runInvoiceSync(input: KiotVietSyncInput = { branchIds: [], full: false }) {
  if (syncRunning) {
    throw new HttpError(409, "KIOTVIET_SYNC_IN_PROGRESS", "Đang có tiến trình đồng bộ KiotViet chạy");
  }
  syncRunning = true;
  const startedAt = new Date();
  try {
    if (!isKiotVietConfigured()) {
      throw new HttpError(503, "KIOTVIET_NOT_CONFIGURED", "Chưa cấu hình thông tin kết nối KiotViet");
    }
    const branchIds = (input.branchIds || []).filter(id => Number.isFinite(id));
    const state = await prisma.kv_sync_state.findUnique({ where: { syncKey: SYNC_KEY } });

    let fromDate: Date;
    if (input.fromDate) {
      fromDate = startOfDay(input.fromDate);
    } else if (state?.lastSyncTime) {
      fromDate = new Date(state.lastSyncTime.getTime() - OVERLAP_MINUTES * 60_000);
    } else {
      fromDate = new Date(Date.now() - 24 * 60 * 60_000);
    }
    const toDate = input.toDate ? endOfDay(input.toDate) : new Date();
    if (fromDate > toDate) {
      throw new HttpError(422, "INVALID_SYNC_RANGE", "Khoảng thời gian đồng bộ không hợp lệ");
    }

    // Đồng bộ chi nhánh trước để dashboard có bộ lọc; lỗi chi nhánh không chặn hóa đơn.
    let branchCount = 0;
    try {
      branchCount = await syncBranches();
    } catch (error: any) {
      console.warn("[kiotviet] branch sync failed:", error?.message || error);
    }

    const invoices = await kiotvietClient.getAllInvoices({
      lastModifiedFrom: formatKiotVietDateTime(fromDate),
      lastModifiedTo: formatKiotVietDateTime(toDate),
      branchIds: branchIds.length ? branchIds : undefined,
    });

    let processed = 0;
    let failed = 0;
    let latestModified: Date | null = null;
    const retryQueue: NormalizedInvoice[] = [];
    for (const raw of invoices) {
      const normalized = normalizeInvoice(raw);
      if (!normalized) {
        failed += 1;
        continue;
      }
      try {
        await upsertInvoice(normalized);
        processed += 1;
        if (normalized.lastModifiedDate && (!latestModified || normalized.lastModifiedDate > latestModified)) {
          latestModified = normalized.lastModifiedDate;
        }
      } catch (error: any) {
        failed += 1;
        retryQueue.push(normalized);
        console.error(`[kiotviet] upsert invoice ${normalized.id} failed:`, error?.message || error);
      }
    }

    // Thử lại một lần các hóa đơn lỗi (thường do timeout khởi tạo giao dịch).
    for (const normalized of retryQueue) {
      try {
        await upsertInvoice(normalized);
        processed += 1;
        failed -= 1;
        if (normalized.lastModifiedDate && (!latestModified || normalized.lastModifiedDate > latestModified)) {
          latestModified = normalized.lastModifiedDate;
        }
      } catch (error: any) {
        console.error(`[kiotviet] retry invoice ${normalized.id} failed:`, error?.message || error);
      }
    }

    // Chỉ đẩy mốc đồng bộ toàn cục khi không lọc chi nhánh, tránh bỏ sót chi nhánh khác.
    // Không bao giờ đẩy mốc vượt quá thời điểm hiện tại (toDate có thể là cuối ngày).
    const target = new Date(Math.min(toDate.getTime(), Date.now()));
    const advancedTo = branchIds.length
      ? null
      : state?.lastSyncTime && state.lastSyncTime > target
        ? state.lastSyncTime
        : target;
    await setSyncState({
      lastSyncTime: advancedTo ?? undefined,
      lastRunAt: startedAt,
      lastStatus: failed ? "PARTIAL" : "SUCCESS",
      lastMessage: `Đã đồng bộ ${processed} hóa đơn${failed ? `, ${failed} lỗi` : ""}${
        branchCount ? `, ${branchCount} chi nhánh` : ""
      }`,
      invoiceCount: processed,
    });

    return {
      fromDate: fromDate.toISOString(),
      toDate: toDate.toISOString(),
      fetched: invoices.length,
      processed,
      failed,
      branchCount,
      latestModified: iso(latestModified),
    };
  } catch (error: any) {
    await setSyncState({
      lastRunAt: startedAt,
      lastStatus: "ERROR",
      lastMessage: error?.message || "Đồng bộ thất bại",
    }).catch(() => undefined);
    throw error;
  } finally {
    syncRunning = false;
  }
}

/** Xử lý payload webhook đã xác thực; chạy nền để không giữ request quá 5 giây. */
export async function processWebhookInvoices(payload: unknown) {
  const { extractInvoicesFromWebhook } = await import("./kiotviet.normalize");
  const rows = extractInvoicesFromWebhook(payload);
  if (process.env.KIOTVIET_DEBUG === "true") {
    console.log("[kiotviet] webhook rows:", rows.length, rows.map(row => row?.id ?? row?.Id));
  }
  if (!rows.length) return { processed: 0, failed: 0 };
  let processed = 0;
  let failed = 0;
  for (const raw of rows) {
    const normalized = normalizeInvoice(raw);
    if (!normalized) {
      failed += 1;
      continue;
    }
    try {
      await upsertInvoice(normalized);
      processed += 1;
    } catch (error: any) {
      failed += 1;
      console.error(`[kiotviet] webhook invoice ${normalized.id} failed:`, error?.message || error);
    }
  }
  await setSyncState({
    lastRunAt: new Date(),
    lastStatus: failed ? "PARTIAL" : "SUCCESS",
    lastMessage: `Webhook: ${processed} hóa đơn${failed ? `, ${failed} lỗi` : ""}`,
  }).catch(error => console.error("[kiotviet] sync state update failed:", error?.message || error));
  if (process.env.KIOTVIET_DEBUG === "true") {
    console.log("[kiotviet] webhook processed:", processed, "failed:", failed);
  }
  return { processed, failed };
}

export async function listBranches(): Promise<KiotVietBranch[]> {
  const branches = await prisma.kv_branches.findMany({ where: { isDeleted: false }, orderBy: { name: "asc" } });
  return branches.map(branch => ({
    id: branch.id,
    name: branch.name,
    address: branch.address,
    phone: branch.phone,
    isActive: branch.isActive,
  }));
}

export async function getDashboard(query: KiotVietDashboardQuery): Promise<KiotVietDashboardData> {
  const { fromDate, toDate } = resolveDashboardRange(query);
  const branchId = query.branchId ?? null;
  const dateFilter = { gte: startOfDay(fromDate), lte: endOfDay(toDate) };
  const scopeWhere: any = { purchaseDate: dateFilter, isDeleted: false };
  if (branchId) scopeWhere.branchId = branchId;
  const completedWhere: any = { ...scopeWhere, status: 1 };

  const [
    totals,
    itemTotals,
    cancelledCount,
    revenueByBranchRows,
    paymentRows,
    topItemRows,
    latestRows,
    branchRows,
    syncState,
  ] = await Promise.all([
    prisma.kv_invoices.aggregate({
      where: completedWhere,
      _sum: { total: true, paidAmount: true, debtAmount: true },
      _count: { _all: true },
    }),
    prisma.kv_invoice_items.aggregate({
      where: { parentItemId: null, invoice: completedWhere },
      _sum: { quantity: true },
    }),
    prisma.kv_invoices.count({ where: { ...scopeWhere, status: 2 } }),
    prisma.kv_invoices.groupBy({
      by: ["branchId", "branchName"],
      where: completedWhere,
      _sum: { total: true },
      _count: { _all: true },
      orderBy: { _sum: { total: "desc" } },
    }),
    prisma.kv_invoice_payments.groupBy({
      by: ["paymentMethod", "methodName"],
      where: { invoice: completedWhere },
      _sum: { amount: true },
      _count: { _all: true },
      orderBy: { _sum: { amount: "desc" } },
    }),
    prisma.kv_invoice_items.groupBy({
      by: ["productId", "productCode", "productName", "unitName"],
      where: { parentItemId: null, invoice: completedWhere },
      _sum: { quantity: true, total: true },
      orderBy: { _sum: { total: "desc" } },
      take: 10,
    }),
    prisma.kv_invoices.findMany({
      where: scopeWhere,
      orderBy: [{ purchaseDate: "desc" }, { id: "desc" }],
      take: 20,
      include: {
        items: { where: { parentItemId: null }, orderBy: { sortOrder: "asc" } },
        payments: true,
      },
    }),
    prisma.kv_branches.findMany({ orderBy: { name: "asc" } }),
    getSyncState(),
  ]);

  const branchMap = new Map<number, string>();
  for (const branch of branchRows) branchMap.set(branch.id, branch.name);

  const revenue = num(totals._sum.total);
  const invoiceCount = Number(totals._count._all || 0);

  const branches: KiotVietBranch[] = branchRows.map(branch => ({
    id: branch.id,
    name: branch.name,
    address: branch.address,
    phone: branch.phone,
    isActive: branch.isActive,
  }));
  // Bổ sung chi nhánh chỉ xuất hiện trong hóa đơn nhưng chưa có trong danh mục.
  const knownBranchIds = new Set(branches.map(branch => branch.id));
  for (const row of latestRows) {
    if (row.branchId && !knownBranchIds.has(row.branchId)) {
      knownBranchIds.add(row.branchId);
      branches.push({
        id: row.branchId,
        name: row.branchName || `Chi nhánh ${row.branchId}`,
        isActive: true,
      });
    }
  }

  return {
    range: { fromDate, toDate },
    branchId,
    kpis: {
      revenue,
      invoiceCount,
      itemCount: num(itemTotals._sum.quantity),
      averageInvoice: invoiceCount ? revenue / invoiceCount : 0,
      paidAmount: num(totals._sum.paidAmount),
      debtAmount: num(totals._sum.debtAmount),
      cancelledCount,
    },
    revenueByBranch: revenueByBranchRows.map(row => ({
      branchId: row.branchId ?? null,
      branchName:
        row.branchName || (row.branchId ? branchMap.get(row.branchId) || `Chi nhánh ${row.branchId}` : "Không xác định"),
      revenue: num(row._sum.total),
      invoiceCount: Number(row._count._all || 0),
    })),
    paymentMix: paymentRows.map(row => ({
      paymentMethod: row.paymentMethod || "",
      methodName: paymentLabel(row.paymentMethod, row.methodName),
      amount: num(row._sum.amount),
      count: Number(row._count._all || 0),
    })),
    topItems: topItemRows.map(row => ({
      productId: row.productId === null ? null : Number(row.productId),
      productCode: row.productCode ?? null,
      productName: row.productName || "",
      unitName: row.unitName ?? null,
      quantity: num(row._sum.quantity),
      revenue: num(row._sum.total),
    })),
    latestInvoices: latestRows.map(mapInvoice),
    branches,
    syncState,
  };
}
