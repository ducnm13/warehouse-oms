import { z } from "zod";

/**
 * KiotViet FnB trả về trạng thái hóa đơn dạng số:
 * 1 hoàn thành, 2 đã hủy, 3 đang xử lý, 5 không giao được.
 * Chỉ trạng thái 1 mới được ghi nhận doanh thu.
 */
export const KIOTVIET_INVOICE_STATUS = {
  COMPLETED: 1,
  CANCELLED: 2,
  PROCESSING: 3,
  UNDELIVERABLE: 5,
} as const;

export const KIOTVIET_STATUS_LABELS: Record<number, string> = {
  1: "Hoàn thành",
  2: "Đã hủy",
  3: "Đang xử lý",
  5: "Không giao được",
};

const optionalId = z.preprocess(
  value => (value === "" || value === null || value === undefined ? undefined : value),
  z.coerce.number().int().positive().optional(),
);

const optionalDate = z.preprocess(
  value => (value === "" || value === null || value === undefined ? undefined : value),
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày phải có định dạng YYYY-MM-DD")
    .optional(),
);

export const kiotvietSyncSchema = z
  .object({
    fromDate: optionalDate,
    toDate: optionalDate,
    branchIds: z
      .array(z.coerce.number().int().positive())
      .max(100)
      .optional()
      .default([]),
    /** Bỏ qua cursor, tải lại toàn bộ lịch sử của phân hệ. */
    full: z.boolean().optional().default(false),
  })
  .refine(value => !value.fromDate || !value.toDate || value.fromDate <= value.toDate, {
    path: ["toDate"],
    message: "Ngày kết thúc phải từ ngày bắt đầu trở đi",
  });
export type KiotVietSyncInput = z.infer<typeof kiotvietSyncSchema>;

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Backfill lịch sử hóa đơn theo từng tháng (YYYY-MM). */
export const kiotvietBackfillSchema = z
  .object({
    fromMonth: z.string().trim().regex(monthPattern, "Tháng phải có định dạng YYYY-MM").optional(),
    toMonth: z.string().trim().regex(monthPattern, "Tháng phải có định dạng YYYY-MM").optional(),
    /** Tải lại cả những tháng đã hoàn tất. */
    force: z.boolean().optional().default(false),
  })
  .refine(value => !value.fromMonth || !value.toMonth || value.fromMonth <= value.toMonth, {
    path: ["toMonth"],
    message: "Tháng kết thúc phải từ tháng bắt đầu trở đi",
  });
export type KiotVietBackfillInput = z.infer<typeof kiotvietBackfillSchema>;

export const kiotvietBackfillQuerySchema = z.object({
  fromMonth: z.string().trim().regex(monthPattern, "Tháng phải có định dạng YYYY-MM").optional(),
  toMonth: z.string().trim().regex(monthPattern, "Tháng phải có định dạng YYYY-MM").optional(),
});
export type KiotVietBackfillQuery = z.infer<typeof kiotvietBackfillQuerySchema>;

const optionalStatus = z.preprocess(
  value => (value === "" || value === null || value === undefined ? undefined : value),
  z.union([z.coerce.number(), z.string().trim().max(50)]).optional(),
);

const optionalText = (max: number) =>
  z.preprocess(
    value => (value === "" || value === null || value === undefined ? undefined : value),
    z.string().trim().max(max).optional(),
  );

const optionalFlag = z.preprocess(
  value => value === "true" || value === true || value === "1" || value === 1,
  z.boolean().default(false),
);

/** Bộ lọc đa chiều cho API danh sách phân hệ KiotViet. */
export const kiotvietListQuerySchema = z.object({
  branchId: optionalId,
  fromDate: optionalDate,
  toDate: optionalDate,
  status: optionalStatus,
  q: optionalText(200),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  sortBy: optionalText(60),
  sortDir: z.preprocess(
    value => (value === "" || value === null || value === undefined ? undefined : value),
    z.enum(["asc", "desc"]).optional(),
  ),
  includeDeleted: optionalFlag,
});
export type KiotVietListQuery = z.infer<typeof kiotvietListQuerySchema>;

/** Payload thao tác 2 chiều (tạo/cập nhật/xóa, sinh QR, phát hành voucher...). */
export const kiotvietWritePayloadSchema = z.record(z.string(), z.unknown());
export type KiotVietWritePayload = z.infer<typeof kiotvietWritePayloadSchema>;

export const kiotvietDashboardQuerySchema = z
  .object({
    branchId: optionalId,
    fromDate: optionalDate,
    toDate: optionalDate,
  })
  .refine(value => !value.fromDate || !value.toDate || value.fromDate <= value.toDate, {
    path: ["toDate"],
    message: "Ngày kết thúc phải từ ngày bắt đầu trở đi",
  });
export type KiotVietDashboardQuery = z.infer<typeof kiotvietDashboardQuerySchema>;

export type KiotVietBranch = {
  id: number;
  name: string;
  address?: string | null;
  phone?: string | null;
  isActive: boolean;
};

export type KiotVietInvoiceItem = {
  id: number;
  productId: number | null;
  productCode: string | null;
  productName: string;
  quantity: number;
  price: number;
  discount: number;
  total: number;
  unitName: string | null;
  isCombo: boolean;
  parentItemId: number | null;
  note: string | null;
  comboItems?: Array<{
    productId: number | null;
    productCode: string | null;
    productName: string;
    quantity: number;
    price: number;
    total: number;
    unitName: string | null;
  }>;
};

export type KiotVietInvoicePayment = {
  id: number;
  paymentMethod: string | null;
  methodName: string | null;
  amount: number;
};

export type KiotVietInvoice = {
  id: number;
  code: string;
  branchId: number | null;
  branchName: string | null;
  purchaseDate: string;
  status: number;
  statusValue: string | null;
  customerName: string | null;
  customerPhone: string | null;
  total: number;
  paidAmount: number;
  debtAmount: number;
  itemCount: number;
  items: KiotVietInvoiceItem[];
  payments: KiotVietInvoicePayment[];
};

export type KiotVietDashboardData = {
  range: { fromDate: string; toDate: string };
  branchId: number | null;
  kpis: {
    revenue: number;
    invoiceCount: number;
    itemCount: number;
    averageInvoice: number;
    paidAmount: number;
    debtAmount: number;
    cancelledCount: number;
  };
  revenueByBranch: Array<{ branchId: number | null; branchName: string; revenue: number; invoiceCount: number }>;
  paymentMix: Array<{ paymentMethod: string; methodName: string; amount: number; count: number }>;
  topItems: Array<{
    productId: number | null;
    productCode: string | null;
    productName: string;
    unitName: string | null;
    quantity: number;
    revenue: number;
  }>;
  latestInvoices: KiotVietInvoice[];
  branches: KiotVietBranch[];
  syncState: {
    lastSyncTime: string | null;
    lastRunAt: string | null;
    lastStatus: string;
    lastMessage: string | null;
    invoiceCount: number;
  };
};
