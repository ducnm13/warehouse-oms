import { prisma } from "@challenge/database";
import { normalizeInvoice, normalizeKeys, parseKiotVietDate, toNumber, toText } from "./kiotviet.normalize";
import { upsertInvoice } from "./kiotviet.service";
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

const text = (value: unknown, max = 255): string | null => {
  const raw = toText(value);
  return raw ? raw.slice(0, max) : null;
};

const requiredText = (value: unknown, max = 255): string => text(value, max) ?? "";

const bool = (value: unknown, fallback = true): boolean => {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const normalized = String(value).trim().toLowerCase();
  if (["false", "0", "no", "inactive"].includes(normalized)) return false;
  if (["true", "1", "yes", "active"].includes(normalized)) return true;
  return fallback;
};

/** Chuyển id số/chuỗi sang BigInt an toàn (trả null nếu không hợp lệ). */
const bigId = (value: unknown): bigint | null => {
  if (value === undefined || value === null || value === "") return null;
  try {
    return BigInt(String(value).trim());
  } catch {
    return null;
  }
};

const date = (value: unknown): Date | null => parseKiotVietDate(value);

const rawJson = (value: unknown): any => (value === undefined ? null : value);

/** Object con (vd. productBatchExpire) sau khi đã chuẩn hóa khóa. */
const objectValue = (value: unknown): AnyRecord | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : null;

/** Danh sách IMEI/serial có thể là mảng hoặc chuỗi phân tách sẵn. */
const textList = (value: unknown): string | null => {
  if (Array.isArray(value)) {
    const joined = value
      .map(item => toText(item))
      .filter(Boolean)
      .join(", ");
    return joined || null;
  }
  return text(value, 65535);
};

/** Cộng một trường số trong mảng (vd. purchaseOrderDetailTaxes[].detailTax). */
const sumField = (value: unknown, field: string): number =>
  Array.isArray(value)
    ? value.reduce((sum, row) => sum + toNumber((row as AnyRecord)?.[field]), 0)
    : 0;

const nullableNumber = (value: unknown): number | null =>
  value === undefined || value === null || value === "" ? null : toNumber(value);

export type KiotVietResourceHandler = {
  key: KiotVietResourceKey;
  /** Endpoint list hỗ trợ lọc tăng dần bằng lastModifiedFrom. */
  supportsLastModified: boolean;
  /** Ghi một bản ghi (đã chuẩn hóa key camelCase) vào DB. */
  upsert(raw: AnyRecord): Promise<void>;
  /** Xử lý sự kiện *.delete. */
  markDeleted(id: unknown): Promise<void>;
};

type SimpleConfig = {
  key: KiotVietResourceKey;
  model: string;
  idKeys?: string[];
  idType?: "bigint" | "int" | "string";
  supportsLastModified?: boolean;
  softDelete?: boolean;
  map: (raw: AnyRecord) => AnyRecord;
};

/** Bảng danh mục đơn giản: ghi trực tiếp theo khóa id. */
function simpleHandler(config: SimpleConfig): KiotVietResourceHandler {
  const idType = config.idType ?? "bigint";
  const softDelete = config.softDelete ?? true;
  const idKeys = config.idKeys ?? ["id"];
  const table = () => (prisma as any)[config.model];

  const resolveId = (raw: AnyRecord): bigint | number | string | null => {
    const value = pick(raw, ...idKeys);
    if (idType === "int") {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? number : null;
    }
    if (idType === "string") {
      const stringId = text(value, 100);
      return stringId;
    }
    return bigId(value);
  };

  return {
    key: config.key,
    supportsLastModified: config.supportsLastModified ?? false,
    async upsert(raw) {
      const id = resolveId(raw);
      if (id === null) return;
      const data: AnyRecord = { ...config.map(raw), rawData: rawJson(raw), syncedAt: new Date() };
      if (softDelete) data.isDeleted = false;
      await table().upsert({ where: { id }, create: { id, ...data }, update: data });
    },
    async markDeleted(id) {
      const key =
        idType === "int" ? Number(id) : idType === "string" ? String(id) : bigId(id);
      if (key === null) return;
      if (softDelete) {
        await table().updateMany({ where: { id: key }, data: { isDeleted: true, syncedAt: new Date() } });
      } else {
        await table().deleteMany({ where: { id: key } });
      }
    },
  };
}

type DocumentConfig = {
  key: KiotVietResourceKey;
  model: string;
  itemModel: string;
  fkField: string;
  idKeys?: string[];
  supportsLastModified?: boolean;
  childKeys: string[];
  map: (raw: AnyRecord) => AnyRecord;
  mapItem: (raw: AnyRecord, index: number) => AnyRecord;
  /** Bảng con bổ sung (vd. thanh toán của phiếu nhập hàng). */
  extraChildren?: Array<{
    model: string;
    fkField: string;
    childKeys: string[];
    map: (raw: AnyRecord, index: number) => AnyRecord;
  }>;
};

/** Phiếu có nhiều dòng hàng (đặt hàng, nhập hàng, chuyển kho...). */
function documentHandler(config: DocumentConfig): KiotVietResourceHandler {
  const parent = () => (prisma as any)[config.model];
  const idKeys = config.idKeys ?? ["id"];

  const replaceChildren = async (
    model: string,
    fkField: string,
    parentId: bigint,
    childKeys: string[],
    mapChild: (raw: AnyRecord, index: number) => AnyRecord,
    raw: AnyRecord,
  ) => {
    const childrenSource = childKeys.map(key => raw[key]).find(value => Array.isArray(value)) as
      | AnyRecord[]
      | undefined;
    if (!childrenSource) return;
    const table = () => (prisma as any)[model];
    await table().deleteMany({ where: { [fkField]: parentId } });
    const rows = childrenSource
      .filter(Boolean)
      .map((child, index) => ({
        [fkField]: parentId,
        ...mapChild(child, index),
        rawData: rawJson(child),
      }));
    if (rows.length) await table().createMany({ data: rows });
  };

  return {
    key: config.key,
    supportsLastModified: config.supportsLastModified ?? true,
    async upsert(raw) {
      const id = bigId(pick(raw, ...idKeys));
      if (id === null) return;
      const data: AnyRecord = { ...config.map(raw), rawData: rawJson(raw), isDeleted: false, syncedAt: new Date() };
      await parent().upsert({ where: { id }, create: { id, ...data }, update: data });

      await replaceChildren(config.itemModel, config.fkField, id, config.childKeys, config.mapItem, raw);
      for (const extra of config.extraChildren ?? []) {
        await replaceChildren(extra.model, extra.fkField, id, extra.childKeys, extra.map, raw);
      }
    },
    async markDeleted(id) {
      const key = bigId(id);
      if (key === null) return;
      await parent().updateMany({ where: { id: key }, data: { isDeleted: true, syncedAt: new Date() } });
    },
  };
}

/** Tồn kho theo chi nhánh (2.4.9 & webhook stock.update). */
export async function upsertProductInventory(rawInput: AnyRecord, fallbackProductId?: unknown) {
  const raw = normalizeKeys(rawInput) as AnyRecord;
  const productId = bigId(pick(raw, "productId", "productID", "id") ?? fallbackProductId);
  const branchId = Number(pick(raw, "branchId", "branchID", "branch_id"));
  if (productId === null || !Number.isFinite(branchId) || branchId <= 0) return;
  const onHand = toNumber(pick(raw, "onHand", "onhand", "stock", "quantity"));
  const reserved = toNumber(pick(raw, "reserved", "reservedQuantity", "onOrder"));
  const availableRaw = pick(raw, "available", "availableQuantity");
  const available = availableRaw === undefined ? onHand - reserved : toNumber(availableRaw);
  const data = {
    onHand,
    reserved,
    available,
    rawData: rawJson(raw),
    isDeleted: false,
    syncedAt: new Date(),
  };
  await prisma.kv_product_inventories.upsert({
    where: { productId_branchId: { productId, branchId } },
    create: { productId, branchId, ...data },
    update: data,
  });
}

async function upsertProduct(raw: AnyRecord) {
  const id = bigId(pick(raw, "id", "productId"));
  if (id === null) return;
  const data: AnyRecord = {
    code: text(pick(raw, "code", "productCode"), 80),
    name: requiredText(pick(raw, "name", "fullName", "productName"), 255),
    categoryId: bigId(pick(raw, "categoryId", "categoryID")),
    unitName: text(pick(raw, "unitName", "unit"), 50),
    price: toNumber(pick(raw, "basePrice", "price", "salePrice")),
    cost: toNumber(pick(raw, "cost", "costPrice", "purchasePrice")),
    productType: text(pick(raw, "productType", "type"), 50),
    isCombo: bool(pick(raw, "isCombo", "hasCombo"), false),
    isActive: bool(pick(raw, "isActive", "active"), true),
    attributes: rawJson(raw.attributes ?? null),
    rawData: rawJson(raw),
    isDeleted: false,
    syncedAt: new Date(),
  };
  await prisma.kv_products.upsert({ where: { id }, create: { id, ...data }, update: data });

  const inventories = Array.isArray(raw.inventories) ? raw.inventories : [];
  for (const inventory of inventories) {
    await upsertProductInventory(inventory as AnyRecord, raw.id);
  }
}

async function upsertInvoiceRaw(raw: AnyRecord) {
  const invoice = normalizeInvoice(raw);
  if (!invoice) return;
  await upsertInvoice(invoice);
}

/**
 * Metadata handler cho 26 phân hệ KiotViet FnB: mỗi key ánh xạ tới một bảng
 * kv_* và cách ghi. Sync engine, webhook router và API 2 chiều đọc chung bảng này.
 * Các phân hệ có endpoint 404 vẫn có handler để nhận dữ liệu qua webhook.
 */
export const RESOURCE_HANDLERS: Record<KiotVietResourceKey, KiotVietResourceHandler> = {
  branches: {
    key: "branches",
    supportsLastModified: false,
    async upsert(raw) {
      const id = Number(pick(raw, "id", "branchId"));
      if (!Number.isFinite(id) || id <= 0) return;
      const data = {
        code: text(pick(raw, "code", "branchCode"), 50),
        name: requiredText(pick(raw, "branchName", "name"), 255) || `Chi nhánh ${id}`,
        address: text(pick(raw, "address"), 500),
        phone: text(pick(raw, "phone", "contactNumber", "mobile"), 50),
        isActive: bool(pick(raw, "isActive", "active"), true),
        rawData: rawJson(raw),
        isDeleted: false,
        syncedAt: new Date(),
      };
      await prisma.kv_branches.upsert({ where: { id }, create: { id, ...data }, update: data });
    },
    async markDeleted(id) {
      const key = Number(id);
      if (!Number.isFinite(key)) return;
      await prisma.kv_branches.updateMany({ where: { id: key }, data: { isDeleted: true, syncedAt: new Date() } });
    },
  },
  users: simpleHandler({
    key: "users",
    model: "kv_users",
    map: raw => ({
      code: text(pick(raw, "code"), 50),
      username: text(pick(raw, "userName", "username", "loginName"), 100),
      fullName: text(pick(raw, "fullName", "name"), 255),
      phone: text(pick(raw, "phone", "contactNumber", "mobile"), 50),
      email: text(pick(raw, "email"), 150),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  bankAccounts: simpleHandler({
    key: "bankAccounts",
    model: "kv_bank_accounts",
    idKeys: ["id", "bankAccountId"],
    map: raw => ({
      accountNumber: text(pick(raw, "accountNumber", "bankAccountNumber"), 80),
      accountName: text(pick(raw, "accountName", "bankAccountName"), 255),
      bankName: text(pick(raw, "bankName", "bankFullName"), 255),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  saleChannels: simpleHandler({
    key: "saleChannels",
    model: "kv_sale_channels",
    idKeys: ["id", "saleChannelId"],
    map: raw => ({
      code: text(pick(raw, "code"), 50),
      name: requiredText(pick(raw, "name", "saleChannelName"), 255),
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  locations: simpleHandler({
    key: "locations",
    model: "kv_locations",
    idKeys: ["id", "locationId"],
    map: raw => ({
      name: requiredText(pick(raw, "name", "locationName"), 255),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
    }),
  }),
  settings: {
    key: "settings",
    supportsLastModified: false,
    async upsert(raw) {
      await prisma.kv_settings.deleteMany({});
      await prisma.kv_settings.create({
        data: { rawData: rawJson(raw), isDeleted: false, syncedAt: new Date() },
      });
    },
    async markDeleted() {
      await prisma.kv_settings.deleteMany({});
    },
  },
  trademarks: simpleHandler({
    key: "trademarks",
    model: "kv_trademarks",
    idKeys: ["id", "trademarkId"],
    map: raw => ({
      name: requiredText(pick(raw, "name", "trademarkName"), 255),
    }),
  }),
  categories: simpleHandler({
    key: "categories",
    model: "kv_categories",
    idKeys: ["id", "categoryId"],
    map: raw => ({
      parentId: bigId(pick(raw, "parentId", "parentCategoryId")),
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "categoryName", "fullName"), 255),
      sortOrder: toNumber(pick(raw, "sortOrder", "order"), 0),
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  products: {
    key: "products",
    supportsLastModified: true,
    upsert: raw => upsertProduct(raw),
    async markDeleted(id) {
      const key = bigId(id);
      if (key === null) return;
      await prisma.kv_products.updateMany({ where: { id: key }, data: { isDeleted: true, syncedAt: new Date() } });
    },
  },
  productAttributes: simpleHandler({
    key: "productAttributes",
    model: "kv_product_attributes",
    idKeys: ["id", "attributeId"],
    map: raw => ({
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "attributeName"), 255),
      dataType: text(pick(raw, "dataType", "type"), 50),
    }),
  }),
  productInventories: {
    key: "productInventories",
    supportsLastModified: false,
    upsert: raw => upsertProductInventory(raw),
    async markDeleted() {
      /* Tồn kho không có sự kiện xóa riêng; cập nhật qua stock.update. */
    },
  },
  pricebooks: simpleHandler({
    key: "pricebooks",
    model: "kv_pricebooks",
    idKeys: ["id", "pricebookId"],
    map: raw => ({
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "pricebookName"), 255),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  pricebookDetails: simpleHandler({
    key: "pricebookDetails",
    model: "kv_pricebook_details",
    idKeys: ["id", "pricebookDetailId"],
    map: raw => ({
      pricebookId: bigId(pick(raw, "pricebookId", "pricebookID")) ?? 0n,
      productId: bigId(pick(raw, "productId", "productID")) ?? 0n,
      price: toNumber(pick(raw, "price", "basePrice")),
    }),
  }),
  customers: simpleHandler({
    key: "customers",
    model: "kv_customers",
    supportsLastModified: true,
    map: raw => ({
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "customerName"), 255),
      phone: text(pick(raw, "phone", "contactNumber", "mobile"), 50),
      email: text(pick(raw, "email"), 150),
      address: text(pick(raw, "address"), 500),
      groupId: bigId(pick(raw, "groupId", "customerGroupId")),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      debt: toNumber(pick(raw, "debt", "debtAmount")),
      totalRevenue: toNumber(pick(raw, "totalRevenue", "totalInvoiced")),
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  customerGroups: simpleHandler({
    key: "customerGroups",
    model: "kv_customer_groups",
    idKeys: ["id", "customerGroupId"],
    map: raw => ({
      name: requiredText(pick(raw, "name", "customerGroupName"), 255),
      description: text(pick(raw, "description", "note"), 500),
    }),
  }),
  suppliers: simpleHandler({
    key: "suppliers",
    model: "kv_suppliers",
    idKeys: ["id", "supplierId"],
    map: raw => ({
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "supplierName"), 255),
      phone: text(pick(raw, "phone", "contactNumber", "mobile"), 50),
      email: text(pick(raw, "email"), 150),
      address: text(pick(raw, "address"), 500),
      debt: toNumber(pick(raw, "debt", "debtAmount")),
    }),
  }),
  orders: documentHandler({
    key: "orders",
    model: "kv_orders",
    itemModel: "kv_order_items",
    fkField: "orderId",
    supportsLastModified: true,
    childKeys: ["orderDetails", "orderItems", "details", "items"],
    map: raw => ({
      code: requiredText(pick(raw, "code", "orderCode"), 80),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      purchaseDate: date(pick(raw, "purchaseDate", "orderDate", "createdDate")),
      status: Number(pick(raw, "status")) || 1,
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
      customerId: bigId(pick(raw, "customerId", "customerID")),
      customerName: text(pick(raw, "customerName", "customerFullName"), 255),
      total: toNumber(pick(raw, "total", "totalAmount", "amount")),
      discount: toNumber(pick(raw, "discount", "discountAmount")),
      note: text(pick(raw, "note", "description"), 65535),
      lastModifiedDate: date(pick(raw, "modifiedDate", "lastModifiedDate")),
    }),
    mapItem: (raw, index) => ({
      productId: bigId(pick(raw, "productId", "productID")),
      productCode: text(pick(raw, "productCode", "code"), 80),
      productName: requiredText(pick(raw, "productName", "name", "fullName"), 255),
      unitName: text(pick(raw, "unitName", "unit"), 50),
      quantity: toNumber(pick(raw, "quantity", "qty")),
      price: toNumber(pick(raw, "price", "basePrice")),
      discount: toNumber(pick(raw, "discount", "discountAmount")),
      total: toNumber(pick(raw, "total", "amount")),
      sortOrder: Number(pick(raw, "sortOrder", "order")) || index,
    }),
  }),
  invoices: {
    key: "invoices",
    supportsLastModified: true,
    upsert: raw => upsertInvoiceRaw(raw),
    async markDeleted(id) {
      const key = bigId(id);
      if (key === null) return;
      await prisma.kv_invoices.updateMany({ where: { id: key }, data: { isDeleted: true, syncedAt: new Date() } });
    },
  },
  returns: simpleHandler({
    key: "returns",
    model: "kv_returns",
    idKeys: ["id", "returnId"],
    supportsLastModified: true,
    map: raw => ({
      code: requiredText(pick(raw, "code", "returnCode"), 80),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      invoiceId: bigId(pick(raw, "invoiceId", "invoiceID")),
      customerId: bigId(pick(raw, "customerId", "customerID")),
      customerName: text(pick(raw, "customerName", "customerFullName"), 255),
      returnDate: date(pick(raw, "returnDate", "createdDate")),
      status: Number(pick(raw, "status")) || 1,
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
      total: toNumber(pick(raw, "total", "totalAmount", "amount")),
      note: text(pick(raw, "note", "description"), 65535),
      lastModifiedDate: date(pick(raw, "modifiedDate", "lastModifiedDate")),
    }),
  }),
  purchaseOrders: documentHandler({
    key: "purchaseOrders",
    model: "kv_purchase_orders",
    itemModel: "kv_purchase_order_items",
    fkField: "purchaseOrderId",
    supportsLastModified: true,
    childKeys: ["purchaseOrderDetails", "orderSupplierDetails", "details", "items"],
    map: raw => ({
      code: requiredText(pick(raw, "code", "purchaseOrderCode"), 80),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      supplierId: bigId(pick(raw, "supplierId", "supplierID")),
      supplierName: text(pick(raw, "supplierName", "supplierFullName"), 255),
      supplierCode: text(pick(raw, "supplierCode"), 80),
      partnerType: text(pick(raw, "partnerType"), 50),
      purchaseById: bigId(pick(raw, "purchaseById", "purchaseBy")),
      purchaseName: text(pick(raw, "purchaseName", "purchaseByName"), 255),
      // Tài liệu nhập hàng dùng purchaseDate; giữ orderDate cho dữ liệu cũ.
      orderDate: date(pick(raw, "purchaseDate", "orderDate", "createdDate")),
      status: Number(pick(raw, "status")) || 1,
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
      discountRatio: nullableNumber(pick(raw, "discountRatio", "discountPercent")),
      total: toNumber(pick(raw, "total", "totalAmount", "amount")),
      totalTax: toNumber(pick(raw, "totalTax", "taxAmount", "tax")),
      note: text(pick(raw, "note", "description"), 65535),
      lastModifiedDate: date(pick(raw, "modifiedDate", "lastModifiedDate")),
    }),
    mapItem: (raw, index) => {
      const batch = objectValue(pick(raw, "productBatchExpire", "batchExpire")) ?? {};
      const quantity = toNumber(pick(raw, "quantity", "qty"));
      const price = toNumber(pick(raw, "price", "basePrice"));
      const discount = toNumber(pick(raw, "discount", "discountAmount"));
      const taxAmount = sumField(pick(raw, "purchaseOrderDetailTaxes", "taxes"), "detailTax");
      const totalRaw = pick(raw, "total", "amount");
      const total = totalRaw === undefined ? Math.max(0, quantity * price - discount + taxAmount) : toNumber(totalRaw);
      return {
        productId: bigId(pick(raw, "productId", "productID")),
        productCode: text(pick(raw, "productCode", "ProductCode", "code"), 80),
        productName: requiredText(pick(raw, "productName", "ProductName", "name", "fullName"), 255),
        unitName: text(pick(raw, "unitName", "unit"), 50),
        quantity,
        price,
        discount,
        total,
        serialNumbers: textList(pick(raw, "serialNumbers", "serialNumber", "imei")),
        batchId: bigId(pick(batch, "id", "batchId")),
        batchName: text(pick(batch, "batchName", "fullNameVirgule", "name"), 255),
        batchExpireDate: date(pick(batch, "expireDate", "expiredDate")),
        taxAmount,
        sortOrder: Number(pick(raw, "sortOrder", "order")) || index,
      };
    },
    extraChildren: [
      {
        model: "kv_purchase_order_payments",
        fkField: "purchaseOrderId",
        childKeys: ["payments"],
        map: raw => ({
          paymentId: bigId(pick(raw, "id", "paymentId")),
          code: text(pick(raw, "code", "paymentCode"), 80),
          paymentMethod: text(pick(raw, "method", "paymentMethod", "methodName"), 50),
          status: Number(pick(raw, "status")) || 1,
          statusValue: text(pick(raw, "statusValue", "statusName"), 80),
          amount: toNumber(pick(raw, "amount", "total", "value")),
          paidDate: date(pick(raw, "transDate", "paidDate", "paymentDate")),
        }),
      },
    ],
  }),
  transfers: documentHandler({
    key: "transfers",
    model: "kv_transfers",
    itemModel: "kv_transfer_items",
    fkField: "transferId",
    supportsLastModified: true,
    childKeys: ["transferDetails", "details", "items"],
    map: raw => ({
      code: requiredText(pick(raw, "code", "transferCode"), 80),
      fromBranchId: Number(pick(raw, "fromBranchId", "fromBranchID")) || null,
      toBranchId: Number(pick(raw, "toBranchId", "toBranchID")) || null,
      transferDate: date(pick(raw, "transferredDate", "transferDate", "createdDate")),
      receivedDate: date(pick(raw, "receivedDate")),
      createdById: bigId(pick(raw, "createdById", "createdBy")),
      createdByName: text(pick(raw, "createdByName", "createdByFullName"), 255),
      status: Number(pick(raw, "status")) || 1,
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
      total: toNumber(pick(raw, "total", "totalAmount", "amount")),
      note: text(pick(raw, "note", "description"), 65535),
      noteBySource: text(pick(raw, "noteBySource"), 65535),
      noteByDestination: text(pick(raw, "noteByDestination"), 65535),
      lastModifiedDate: date(pick(raw, "modifiedDate", "lastModifiedDate")),
    }),
    mapItem: (raw, index) => {
      const transferredQuantity = toNumber(pick(raw, "transferredQuantity", "quantity", "qty"));
      const sendQuantity = toNumber(pick(raw, "sendQuantity")) || transferredQuantity;
      const receiveQuantity = toNumber(pick(raw, "receiveQuantity")) || transferredQuantity;
      const price = toNumber(pick(raw, "price", "basePrice"));
      return {
        productId: bigId(pick(raw, "productId", "productID")),
        productCode: text(pick(raw, "productCode", "ProductCode", "code"), 80),
        productName: requiredText(pick(raw, "productName", "ProductName", "name", "fullName"), 255),
        unitName: text(pick(raw, "unitName", "unit"), 50),
        quantity: transferredQuantity || sendQuantity || receiveQuantity,
        sendQuantity,
        receiveQuantity,
        price,
        sendPrice: toNumber(pick(raw, "sendPrice")) || price,
        receivePrice: toNumber(pick(raw, "receivePrice")) || price,
        total: toNumber(pick(raw, "totalTransfer", "total", "amount")) || price * (transferredQuantity || sendQuantity),
        totalTransfer: toNumber(pick(raw, "totalTransfer", "total")),
        totalReceive: toNumber(pick(raw, "totalReceive", "total")),
        sortOrder: Number(pick(raw, "sortOrder", "order")) || index,
      };
    },
  }),
  surcharges: simpleHandler({
    key: "surcharges",
    model: "kv_surcharges",
    idKeys: ["id", "surchargeId"],
    map: raw => ({
      name: requiredText(pick(raw, "name", "surchargeName"), 255),
      value: toNumber(pick(raw, "value", "amount", "price")),
      isActive: bool(pick(raw, "isActive", "active"), true),
    }),
  }),
  cashflows: simpleHandler({
    key: "cashflows",
    model: "kv_cashflows",
    idKeys: ["id", "cashflowId"],
    supportsLastModified: true,
    map: raw => ({
      code: requiredText(pick(raw, "code", "cashflowCode"), 80),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      type: text(pick(raw, "type", "cashflowType"), 20),
      method: text(pick(raw, "method", "paymentMethod"), 50),
      amount: toNumber(pick(raw, "amount", "total", "value")),
      partnerName: text(pick(raw, "partnerName", "customerName", "supplierName"), 255),
      invoiceId: bigId(pick(raw, "invoiceId", "invoiceID")),
      cashflowDate: date(pick(raw, "cashflowDate", "createdDate", "paymentDate")),
      note: text(pick(raw, "note", "description"), 65535),
      lastModifiedDate: date(pick(raw, "modifiedDate", "lastModifiedDate")),
    }),
  }),
  coupons: simpleHandler({
    key: "coupons",
    model: "kv_coupons",
    idKeys: ["id", "couponId"],
    map: raw => ({
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "couponName"), 255),
      value: toNumber(pick(raw, "value", "amount", "discount")),
      status: Number(pick(raw, "status")) || null,
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
    }),
  }),
  vouchers: simpleHandler({
    key: "vouchers",
    model: "kv_vouchers",
    idKeys: ["id", "voucherId"],
    map: raw => ({
      code: text(pick(raw, "code"), 80),
      name: requiredText(pick(raw, "name", "voucherName"), 255),
      campaignId: bigId(pick(raw, "campaignId", "voucherCampaignId")),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      value: toNumber(pick(raw, "value", "amount", "discount")),
      status: Number(pick(raw, "status")) || null,
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
      issuedAt: date(pick(raw, "issuedAt", "issueDate", "createdDate")),
      expiredAt: date(pick(raw, "expiredAt", "expiryDate", "expiredDate")),
    }),
  }),
  qrTransactions: simpleHandler({
    key: "qrTransactions",
    model: "kv_qr_transactions",
    idType: "string",
    idKeys: ["id", "transactionId", "qrTransactionId"],
    map: raw => ({
      invoiceId: bigId(pick(raw, "invoiceId", "invoiceID")),
      orderId: bigId(pick(raw, "orderId", "orderID")),
      branchId: Number(pick(raw, "branchId", "branchID")) || null,
      bankAccountId: bigId(pick(raw, "bankAccountId", "bankAccountID")),
      amount: toNumber(pick(raw, "amount", "total")),
      status: text(pick(raw, "status"), 30),
      statusValue: text(pick(raw, "statusValue", "statusName"), 80),
      qrContent: text(pick(raw, "qrContent", "content", "qrCode"), 65535),
      paidAt: date(pick(raw, "paidAt", "paymentDate", "paidDate")),
    }),
  }),
};

/** Chuẩn hóa payload webhook (PascalCase hoặc camelCase) về camelCase. */
export function normalizeResourcePayload(payload: unknown): AnyRecord {
  return (normalizeKeys(payload) || {}) as AnyRecord;
}
