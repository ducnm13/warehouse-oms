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
  })
  .refine(value => !value.fromDate || !value.toDate || value.fromDate <= value.toDate, {
    path: ["toDate"],
    message: "Ngày kết thúc phải từ ngày bắt đầu trở đi",
  });
export type KiotVietSyncInput = z.infer<typeof kiotvietSyncSchema>;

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
