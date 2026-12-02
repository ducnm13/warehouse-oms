import { KIOTVIET_STATUS_LABELS } from "@challenge/contracts";

type AnyRecord = Record<string, any>;

/** Chuyển toàn bộ khóa PascalCase (webhook) về camelCase (REST) một cách đệ quy. */
export function normalizeKeys(value: unknown): any {
  if (Array.isArray(value)) return value.map(normalizeKeys);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const output: AnyRecord = {};
  for (const [key, item] of Object.entries(value as AnyRecord)) {
    const camel = key ? key.charAt(0).toLowerCase() + key.slice(1) : key;
    output[camel] = normalizeKeys(item);
  }
  return output;
}

function pick(source: AnyRecord | null | undefined, ...keys: string[]) {
  if (!source) return undefined;
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key];
  }
  return undefined;
}

export function toNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function toText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

export function parseKiotVietDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value).trim();
  if (!text) return null;
  const hasZone = /(?:z|[+-]\d{2}:?\d{2})$/i.test(text);
  const candidate = hasZone ? text : text.replace(" ", "T");
  const date = new Date(candidate);
  return Number.isNaN(date.getTime()) ? null : date;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Định dạng thời gian KiotViet yêu cầu: YYYY-MM-DDTHH:mm:ss (giờ địa phương). */
export function formatKiotVietDateTime(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

export type NormalizedComboItem = {
  productId: number | null;
  productCode: string | null;
  productName: string;
  quantity: number;
  price: number;
  total: number;
  unitName: string | null;
};

export type NormalizedInvoiceItem = {
  productId: number | null;
  productCode: string | null;
  productName: string;
  quantity: number;
  price: number;
  discount: number;
  total: number;
  unitName: string | null;
  isCombo: boolean;
  note: string | null;
  sortOrder: number;
  comboItems: NormalizedComboItem[];
};

export type NormalizedPayment = {
  paymentMethod: string | null;
  methodName: string | null;
  amount: number;
  paidDate: Date | null;
  raw: AnyRecord;
};

export type NormalizedInvoice = {
  id: number;
  code: string;
  branchId: number | null;
  branchName: string | null;
  purchaseDate: Date;
  createdDate: Date | null;
  status: number;
  statusValue: string | null;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  total: number;
  subTotal: number;
  discount: number;
  totalPayment: number;
  paidAmount: number;
  debtAmount: number;
  saleChannel: string | null;
  note: string | null;
  lastModifiedDate: Date | null;
  items: NormalizedInvoiceItem[];
  payments: NormalizedPayment[];
  raw: AnyRecord;
};

function normalizeComboItem(raw: AnyRecord, index: number): NormalizedComboItem {
  return {
    productId: toNullableNumber(pick(raw, "productId", "id", "itemId")),
    productCode: toText(pick(raw, "productCode", "code", "sku")),
    productName: toText(pick(raw, "productName", "name", "fullName")) || `Hàng combo ${index + 1}`,
    quantity: toNumber(pick(raw, "quantity", "qty", "amount")),
    price: toNumber(pick(raw, "price", "unitPrice")),
    total: toNumber(pick(raw, "total", "amount", "subTotal")),
    unitName: toText(pick(raw, "unitName", "unit", "unitId")),
  };
}

function normalizeItem(raw: AnyRecord, index: number): NormalizedInvoiceItem {
  const comboSource = pick(raw, "comboItems", "comboDetails", "comboProducts", "childItems");
  const comboItems = Array.isArray(comboSource)
    ? comboSource.map((item, childIndex) => normalizeComboItem(item || {}, childIndex))
    : [];
  return {
    productId: toNullableNumber(pick(raw, "productId", "id", "itemId")),
    productCode: toText(pick(raw, "productCode", "code", "sku")),
    productName: toText(pick(raw, "productName", "name", "fullName")) || `Hàng hóa ${index + 1}`,
    quantity: toNumber(pick(raw, "quantity", "qty")),
    price: toNumber(pick(raw, "price", "unitPrice")),
    discount: toNumber(pick(raw, "discount", "discountAmount")),
    total: toNumber(pick(raw, "total", "amount", "subTotal")),
    unitName: toText(pick(raw, "unitName", "unit", "unitNameValue")),
    isCombo: Boolean(comboItems.length || pick(raw, "isCombo", "combo")),
    note: toText(pick(raw, "note", "description")),
    sortOrder: index,
    comboItems,
  };
}

function normalizePayment(raw: AnyRecord): NormalizedPayment {
  return {
    paymentMethod: toText(pick(raw, "paymentMethod", "method", "paymentType", "methodId")),
    methodName: toText(pick(raw, "methodName", "paymentMethodName", "name", "paymentName")),
    amount: toNumber(pick(raw, "amount", "total", "value")),
    paidDate: parseKiotVietDate(pick(raw, "paidDate", "paymentDate", "transDate", "createdDate", "date")),
    raw,
  };
}

/**
 * Chuẩn hóa một hóa đơn KiotViet. Hàm nhận cả payload PascalCase (webhook)
 * lẫn camelCase (Public API) và trả về cấu trúc thống nhất.
 */
export function normalizeInvoice(input: unknown): NormalizedInvoice | null {
  const source = normalizeKeys(input) as AnyRecord;
  if (!source || typeof source !== "object") return null;
  const id = toNullableNumber(pick(source, "id", "invoiceId", "invoiceID"));
  if (!id) return null;

  const purchaseDate =
    parseKiotVietDate(pick(source, "purchaseDate", "invoiceDate", "createdDate", "date")) || new Date();
  const status = toNumber(pick(source, "status", "invoiceStatus"), 1);
  const itemsSource =
    pick(source, "invoiceDetails", "details", "invoiceItems", "items", "products", "lines") || [];
  const paymentsSource =
    pick(source, "invoicePayments", "payments", "paymentDetails", "paymentLines", "transactions") || [];

  const total = toNumber(pick(source, "total", "totalAmount", "amount"));
  const totalPayment = toNumber(pick(source, "totalPayment", "paymentAmount", "totalPaid"));
  const paidRaw = pick(source, "paidAmount", "paid", "customerPaid");
  const paidAmount = paidRaw === undefined ? totalPayment : toNumber(paidRaw);
  const debtRaw = pick(source, "debtAmount", "debt", "remainingAmount");
  const debtAmount = debtRaw === undefined ? Math.max(total - paidAmount, 0) : toNumber(debtRaw);

  return {
    id,
    code: toText(pick(source, "code", "invoiceCode", "number")) || String(id),
    branchId: toNullableNumber(pick(source, "branchId", "branchID", "branch_id")) ?? null,
    branchName: toText(pick(source, "branchName", "branch")),
    purchaseDate,
    createdDate: parseKiotVietDate(pick(source, "createdDate", "createdAt")),
    status,
    statusValue:
      toText(pick(source, "statusValue", "statusName", "statusText")) ||
      KIOTVIET_STATUS_LABELS[status] ||
      null,
    customerId: toNullableNumber(pick(source, "customerId", "customerID")) ?? null,
    customerName: toText(pick(source, "customerName", "customer", "buyerName")),
    customerPhone: toText(pick(source, "customerPhone", "phone", "buyerPhone")),
    total: toNumber(pick(source, "total", "totalAmount", "amount")),
    subTotal: toNumber(pick(source, "subTotal", "subtotal", "totalBeforeDiscount")),
    discount: toNumber(pick(source, "discount", "discountAmount")),
    totalPayment,
    paidAmount,
    debtAmount,
    saleChannel: toText(pick(source, "saleChannel", "channel", "saleChannelName")),
    note: toText(pick(source, "note", "description")),
    lastModifiedDate: parseKiotVietDate(pick(source, "lastModifiedDate", "modifiedDate", "updatedDate")),
    items: Array.isArray(itemsSource)
      ? itemsSource.map((item, index) => normalizeItem(item || {}, index))
      : [],
    payments: Array.isArray(paymentsSource)
      ? paymentsSource.map(item => normalizePayment(item || {}))
      : [],
    raw: source,
  };
}

/** Tìm danh sách hóa đơn trong nhiều dạng payload webhook thường gặp. */
export function extractInvoicesFromWebhook(payload: unknown): AnyRecord[] {
  const root = normalizeKeys(payload) as AnyRecord;
  if (!root || typeof root !== "object") return [];
  const candidates: unknown[] = [
    root.data,
    root.invoice,
    root.invoices,
    root.notification,
    root.notifications,
    root.items,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter(Boolean) as AnyRecord[];
    if (candidate && typeof candidate === "object") {
      const nested = candidate as AnyRecord;
      if (nested.data && Array.isArray(nested.data)) return nested.data.filter(Boolean) as AnyRecord[];
      if (nested.invoice && typeof nested.invoice === "object") return [nested.invoice as AnyRecord];
      return [nested];
    }
  }
  if (pick(root, "id", "invoiceId")) return [root];
  return [];
}
