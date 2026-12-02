import type { KiotVietResourceKey } from "./kiotviet.sdk";

type AnyRecord = Record<string, any>;

/**
 * Bổ sung tên/mã hiển thị cho một cột id (vd. productId -> productName,
 * branchId -> branchName) để bảng và trang chi tiết không phải hiện id thô.
 */
export type KiotVietLookup = {
  /** Cột trên bảng chính chứa id cần tra cứu. */
  localKey: string;
  /** Model tra cứu (vd. kv_products). */
  model: string;
  /** Tên field tên được gắn thêm vào bản ghi (vd. productName). */
  asName: string;
  /** Tên field mã được gắn thêm (tùy chọn, vd. productCode). */
  asCode?: string;
  /** Cột id của model tra cứu, mặc định "id". */
  keyField?: string;
  /** Cột tên của model tra cứu, mặc định "name". */
  nameField?: string;
  /** Cột mã của model tra cứu, mặc định "code". */
  codeField?: string;
};

export type KiotVietQueryDefinition = {
  key: KiotVietResourceKey;
  model: string;
  idType: "bigint" | "int" | "string";
  /** Cột dùng cho bộ lọc đa chiều. */
  filters?: {
    branchField?: string;
    dateField?: string;
    statusField?: string;
    searchFields?: string[];
  };
  /** Quan hệ Prisma sẵn có (chỉ hóa đơn khai báo FK trong schema). */
  include?: AnyRecord;
  /** Bảng con chưa khai báo quan hệ Prisma -> nạp thủ công ở API danh sách/chi tiết. */
  child?: {
    model: string;
    fk: string;
    orderBy?: AnyRecord[];
    lookups?: KiotVietLookup[];
  };
  /** Bảng con bổ sung (vd. thanh toán phiếu nhập) gắn vào field `as`. */
  extraChildren?: Array<{
    model: string;
    fk: string;
    as: string;
    orderBy?: AnyRecord[];
    lookups?: KiotVietLookup[];
  }>;
  /** Tra cứu tên cho các cột id (productId, branchId, ...). */
  lookups?: KiotVietLookup[];
  defaultOrderBy?: AnyRecord[];
  /** Bảng có cột isDeleted (mặc định true với toàn bộ bảng kv_*). */
  softDelete?: boolean;
};

const branchLookup: KiotVietLookup = {
  localKey: "branchId",
  model: "kv_branches",
  asName: "branchName",
};

const productLookup: KiotVietLookup = {
  localKey: "productId",
  model: "kv_products",
  asName: "productName",
  asCode: "productCode",
  codeField: "code",
};

const childOrder: AnyRecord[] = [{ sortOrder: "asc" }];

/**
 * Metadata truy vấn cho 26 phân hệ: ánh xạ tới bảng kv_* và cấu hình lọc.
 * Controller dùng chung để dựng API danh sách/chi tiết cho mọi phân hệ.
 */
export const RESOURCE_QUERIES: Record<KiotVietResourceKey, KiotVietQueryDefinition> = {
  branches: {
    key: "branches",
    model: "kv_branches",
    idType: "int",
    filters: { searchFields: ["name", "code", "phone"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  users: {
    key: "users",
    model: "kv_users",
    idType: "bigint",
    filters: { branchField: "branchId", searchFields: ["fullName", "username", "phone", "email"] },
    lookups: [branchLookup],
    defaultOrderBy: [{ fullName: "asc" }],
  },
  bankAccounts: {
    key: "bankAccounts",
    model: "kv_bank_accounts",
    idType: "bigint",
    filters: { branchField: "branchId", searchFields: ["accountNumber", "accountName", "bankName"] },
    lookups: [branchLookup],
    defaultOrderBy: [{ bankName: "asc" }],
  },
  saleChannels: {
    key: "saleChannels",
    model: "kv_sale_channels",
    idType: "bigint",
    filters: { searchFields: ["name", "code"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  locations: {
    key: "locations",
    model: "kv_locations",
    idType: "bigint",
    filters: { branchField: "branchId", searchFields: ["name"] },
    lookups: [branchLookup],
    defaultOrderBy: [{ name: "asc" }],
  },
  settings: {
    key: "settings",
    model: "kv_settings",
    idType: "int",
    defaultOrderBy: [{ id: "asc" }],
  },
  trademarks: {
    key: "trademarks",
    model: "kv_trademarks",
    idType: "bigint",
    filters: { searchFields: ["name"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  categories: {
    key: "categories",
    model: "kv_categories",
    idType: "bigint",
    filters: { searchFields: ["name", "code"] },
    lookups: [
      { localKey: "parentId", model: "kv_categories", asName: "parentName" },
    ],
    defaultOrderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  },
  products: {
    key: "products",
    model: "kv_products",
    idType: "bigint",
    filters: { searchFields: ["name", "code"] },
    lookups: [
      { localKey: "categoryId", model: "kv_categories", asName: "categoryName" },
    ],
    defaultOrderBy: [{ name: "asc" }],
  },
  productAttributes: {
    key: "productAttributes",
    model: "kv_product_attributes",
    idType: "bigint",
    filters: { searchFields: ["name", "code"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  productInventories: {
    key: "productInventories",
    model: "kv_product_inventories",
    idType: "bigint",
    filters: { branchField: "branchId" },
    lookups: [productLookup, branchLookup],
    defaultOrderBy: [{ productId: "asc" }, { branchId: "asc" }],
  },
  pricebooks: {
    key: "pricebooks",
    model: "kv_pricebooks",
    idType: "bigint",
    filters: { branchField: "branchId", searchFields: ["name", "code"] },
    lookups: [branchLookup],
    defaultOrderBy: [{ name: "asc" }],
  },
  pricebookDetails: {
    key: "pricebookDetails",
    model: "kv_pricebook_details",
    idType: "bigint",
    lookups: [
      { localKey: "pricebookId", model: "kv_pricebooks", asName: "pricebookName" },
      productLookup,
    ],
    defaultOrderBy: [{ pricebookId: "asc" }, { productId: "asc" }],
  },
  customers: {
    key: "customers",
    model: "kv_customers",
    idType: "bigint",
    filters: { branchField: "branchId", searchFields: ["name", "phone", "code", "email"] },
    lookups: [branchLookup],
    defaultOrderBy: [{ name: "asc" }],
  },
  customerGroups: {
    key: "customerGroups",
    model: "kv_customer_groups",
    idType: "bigint",
    filters: { searchFields: ["name"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  suppliers: {
    key: "suppliers",
    model: "kv_suppliers",
    idType: "bigint",
    filters: { searchFields: ["name", "code", "phone"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  orders: {
    key: "orders",
    model: "kv_orders",
    idType: "bigint",
    filters: {
      branchField: "branchId",
      dateField: "purchaseDate",
      statusField: "status",
      searchFields: ["code", "customerName"],
    },
    child: { model: "kv_order_items", fk: "orderId", orderBy: childOrder },
    defaultOrderBy: [{ purchaseDate: "desc" }, { id: "desc" }],
  },
  invoices: {
    key: "invoices",
    model: "kv_invoices",
    idType: "bigint",
    filters: {
      branchField: "branchId",
      dateField: "purchaseDate",
      statusField: "status",
      searchFields: ["code", "customerName", "customerPhone"],
    },
    include: { items: { where: { parentItemId: null }, orderBy: { sortOrder: "asc" } }, payments: true },
    defaultOrderBy: [{ purchaseDate: "desc" }, { id: "desc" }],
  },
  returns: {
    key: "returns",
    model: "kv_returns",
    idType: "bigint",
    filters: {
      branchField: "branchId",
      dateField: "returnDate",
      statusField: "status",
      searchFields: ["code", "customerName"],
    },
    defaultOrderBy: [{ returnDate: "desc" }, { id: "desc" }],
  },
  purchaseOrders: {
    key: "purchaseOrders",
    model: "kv_purchase_orders",
    idType: "bigint",
    filters: {
      branchField: "branchId",
      dateField: "orderDate",
      statusField: "status",
      searchFields: ["code", "supplierName", "purchaseName"],
    },
    lookups: [branchLookup],
    child: { model: "kv_purchase_order_items", fk: "purchaseOrderId", orderBy: childOrder, lookups: [productLookup] },
    extraChildren: [
      {
        model: "kv_purchase_order_payments",
        fk: "purchaseOrderId",
        as: "payments",
        orderBy: [{ paidDate: "asc" }, { id: "asc" }],
      },
    ],
    defaultOrderBy: [{ orderDate: "desc" }, { id: "desc" }],
  },
  transfers: {
    key: "transfers",
    model: "kv_transfers",
    idType: "bigint",
    filters: { dateField: "transferDate", statusField: "status", searchFields: ["code", "note"] },
    child: { model: "kv_transfer_items", fk: "transferId", orderBy: childOrder, lookups: [productLookup] },
    lookups: [
      { localKey: "fromBranchId", model: "kv_branches", asName: "fromBranchName" },
      { localKey: "toBranchId", model: "kv_branches", asName: "toBranchName" },
    ],
    defaultOrderBy: [{ transferDate: "desc" }, { id: "desc" }],
  },
  surcharges: {
    key: "surcharges",
    model: "kv_surcharges",
    idType: "bigint",
    filters: { searchFields: ["name"] },
    defaultOrderBy: [{ name: "asc" }],
  },
  cashflows: {
    key: "cashflows",
    model: "kv_cashflows",
    idType: "bigint",
    filters: {
      branchField: "branchId",
      dateField: "cashflowDate",
      searchFields: ["code", "partnerName", "note"],
    },
    lookups: [branchLookup],
    defaultOrderBy: [{ cashflowDate: "desc" }, { id: "desc" }],
  },
  coupons: {
    key: "coupons",
    model: "kv_coupons",
    idType: "bigint",
    filters: { statusField: "status", searchFields: ["code", "name"] },
    defaultOrderBy: [{ createdAt: "desc" }],
  },
  vouchers: {
    key: "vouchers",
    model: "kv_vouchers",
    idType: "bigint",
    filters: { branchField: "branchId", statusField: "status", searchFields: ["code", "name"] },
    lookups: [branchLookup],
    defaultOrderBy: [{ createdAt: "desc" }],
  },
  qrTransactions: {
    key: "qrTransactions",
    model: "kv_qr_transactions",
    idType: "string",
    filters: { branchField: "branchId", dateField: "paidAt", statusField: "status" },
    defaultOrderBy: [{ createdAt: "desc" }],
  },
};
