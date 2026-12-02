import axios, { type AxiosInstance, type Method } from "axios";
import { HttpError } from "../../common/http-error";
import { normalizeKeys } from "./kiotviet.normalize";

const TOKEN_URL = "https://api.fnb.kiotviet.vn/identity/connect/token";
const API_BASE_URL = "https://publicfnb.kiotapi.com";
const TOKEN_SCOPE = "PublicApi.Access.FNB";
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const DEFAULT_TOKEN_TTL_SECONDS = 86_400;
const DEFAULT_PAGE_SIZE = 100;
const MAX_RETRY_ATTEMPTS = 4;

type TokenCache = { accessToken: string; expiresAt: number } | null;

let tokenCache: TokenCache = null;
let tokenPromise: Promise<string> | null = null;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export const kiotvietConfig = () => ({
  clientId: process.env.KIOTVIET_CLIENT_ID?.trim() || "",
  clientSecret: process.env.KIOTVIET_CLIENT_SECRET?.trim() || "",
  retailer: process.env.KIOTVIET_RETAILER?.trim() || "",
  webhookSecret:
    process.env.KIOTVIET_WEBHOOK_SECRET?.trim() || process.env.WEBHOOK_SECRET?.trim() || "",
  apiBaseUrl: process.env.KIOTVIET_API_BASE_URL?.trim() || API_BASE_URL,
  enabled: process.env.KIOTVIET_SYNC_ENABLED !== "false",
  intervalSeconds: Math.max(5, Number(process.env.KIOTVIET_SYNC_INTERVAL_SECONDS || 30)),
  transactionSyncSeconds: Math.max(
    5,
    Number(process.env.KIOTVIET_TRANSACTION_SYNC_SECONDS || process.env.KIOTVIET_SYNC_INTERVAL_SECONDS || 30),
  ),
  masterSyncMinutes: Math.max(1, Number(process.env.KIOTVIET_MASTER_SYNC_MINUTES || 15)),
  maxPages: Math.max(1, Number(process.env.KIOTVIET_MAX_PAGES || 1000)),
  debug: process.env.KIOTVIET_DEBUG === "true",
});

export const isKiotVietConfigured = () => {
  const config = kiotvietConfig();
  return Boolean(config.clientId && config.clientSecret && config.retailer);
};

function requireConfig() {
  const config = kiotvietConfig();
  if (!config.clientId || !config.clientSecret || !config.retailer) {
    throw new HttpError(
      503,
      "KIOTVIET_NOT_CONFIGURED",
      "Chưa cấu hình KIOTVIET_CLIENT_ID, KIOTVIET_CLIENT_SECRET và KIOTVIET_RETAILER",
    );
  }
  return config;
}

async function requestToken(): Promise<string> {
  const config = requireConfig();
  const body = new URLSearchParams({
    scope: TOKEN_SCOPE,
    grant_type: "client_credentials",
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  try {
    const { data } = await axios.post(TOKEN_URL, body.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 20_000,
    });
    const accessToken = String(data?.access_token || "");
    if (!accessToken) throw new Error("Phản hồi không có access_token");
    const ttl = Number(data?.expires_in) || DEFAULT_TOKEN_TTL_SECONDS;
    tokenCache = {
      accessToken,
      expiresAt: Date.now() + Math.max(60, ttl) * 1000 - TOKEN_REFRESH_MARGIN_MS,
    };
    return accessToken;
  } catch (error: any) {
    tokenCache = null;
    const message =
      error?.response?.data?.error_description ||
      error?.response?.data?.error ||
      error?.message ||
      "Không lấy được access token";
    throw new HttpError(502, "KIOTVIET_TOKEN_FAILED", `KiotViet: ${message}`);
  }
}

export async function getAccessToken(): Promise<string> {
  if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.accessToken;
  if (!tokenPromise) {
    tokenPromise = requestToken().finally(() => {
      tokenPromise = null;
    });
  }
  return tokenPromise;
}

export function resetAccessToken() {
  tokenCache = null;
}

function apiClient(token: string): AxiosInstance {
  const config = requireConfig();
  return axios.create({
    baseURL: config.apiBaseUrl,
    timeout: 30_000,
    headers: {
      Accept: "application/json",
      Retailer: config.retailer,
      Authorization: `Bearer ${token}`,
    },
    // KiotViet yêu cầu mảng lặp khóa: ?branchIds=1&branchIds=2
    paramsSerializer: { indexes: null },
  });
}

function retryAfterMs(error: any, attempt: number) {
  const raw = error?.response?.headers?.["retry-after"];
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 10_000);
  return Math.min(400 * 2 ** attempt, 5_000);
}

function toHttpError(error: any): HttpError {
  const status = Number(error?.response?.status);
  const message =
    error?.response?.data?.responseStatus?.message ||
    error?.response?.data?.message ||
    error?.response?.data?.error_description ||
    error?.message ||
    "Lỗi gọi API KiotViet";
  if (status === 429) {
    return new HttpError(429, "KIOTVIET_RATE_LIMITED", `KiotViet: ${message}`);
  }
  if (status === 404) {
    return new HttpError(404, "KIOTVIET_NOT_FOUND", `KiotViet: ${message}`);
  }
  if (status === 400 || status === 422) {
    return new HttpError(400, "KIOTVIET_INVALID_REQUEST", `KiotViet: ${message}`);
  }
  if (status === 409) {
    return new HttpError(409, "KIOTVIET_CONFLICT", `KiotViet: ${message}`);
  }
  return new HttpError(502, "KIOTVIET_API_FAILED", `KiotViet: ${message}`);
}

const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

export type KiotVietListResponse<T = Record<string, any>> = {
  total?: number;
  pageSize?: number;
  data?: T[];
  [key: string]: unknown;
};

export type KiotVietRequestOptions = {
  params?: Record<string, unknown>;
  data?: unknown;
  timeoutMs?: number;
  normalize?: boolean;
};

export type KiotVietModuleGroup = "master" | "transaction" | "finance" | "marketing";

export type KiotVietCapability = "list" | "get" | "create" | "update" | "delete" | "bulk";

export type KiotVietResourceKey =
  | "branches"
  | "users"
  | "bankAccounts"
  | "saleChannels"
  | "locations"
  | "settings"
  | "trademarks"
  | "categories"
  | "products"
  | "productAttributes"
  | "productInventories"
  | "pricebooks"
  | "pricebookDetails"
  | "customers"
  | "customerGroups"
  | "suppliers"
  | "orders"
  | "invoices"
  | "returns"
  | "purchaseOrders"
  | "transfers"
  | "surcharges"
  | "cashflows"
  | "coupons"
  | "vouchers"
  | "qrTransactions";

export type KiotVietResource = {
  key: KiotVietResourceKey;
  path: string;
  label: string;
  group: KiotVietModuleGroup;
  capabilities: KiotVietCapability[];
  /** Cho phép lấy chi tiết bằng mã thay vì id số (ví dụ /invoices/code/{code}). */
  byCode?: boolean;
  /** Endpoint không hỗ trợ phân trang chuẩn hoặc cần tham số đặc biệt. */
  custom?: boolean;
  /**
   * Public FnB API của tenant hiện tại có endpoint này không. Các phân hệ
   * không hỗ trợ vẫn có bảng trong DB và vẫn nhận dữ liệu qua webhook (nếu có),
   * nhưng không polling/không gọi REST để tránh log lỗi 404 mỗi chu kỳ.
   */
  supported?: boolean;
  /** Phân hệ có nhận dữ liệu từ webhook KiotViet. */
  webhook?: boolean;
  /**
   * Trường sắp xếp hợp lệ để phân trang ổn định. API KiotViet trả trang đầu
   * (currentItem=0) theo thứ tự giảm dần nếu không chỉ định orderBy, khiến các
   * trang sau bị trùng/thiếu bản ghi. Luôn đặt orderBy + orderDirection=Asc.
   */
  orderBy?: string;
};

export const KIOTVIET_MODULE_GROUP_LABELS: Record<KiotVietModuleGroup, string> = {
  master: "Danh mục nền tảng",
  transaction: "Bán hàng & kho",
  finance: "Tài chính & sổ quỹ",
  marketing: "Khuyến mãi & QR",
};

/**
 * Metadata của 26 phân hệ KiotViet FnB. SDK, sync engine, webhook router và
 * Frontend cùng đọc bảng này để thêm/bớt phân hệ mà không phải sửa từng nơi.
 *
 * `supported: false` = endpoint chưa mở trên tenant FnB hiện tại (đã kiểm tra
 * thực tế trả 404). Các phân hệ này vẫn có bảng DB và vẫn ghi được dữ liệu
 * webhook; khi KiotViet mở endpoint chỉ cần đổi cờ thành true.
 */
export const KIOTVIET_RESOURCES: Record<KiotVietResourceKey, KiotVietResource> = {
  branches: {
    key: "branches",
    path: "/branches",
    label: "Chi nhánh",
    group: "master",
    capabilities: ["list", "get"],
    supported: true,
    webhook: true,
    orderBy: "id",
  },
  users: {
    key: "users",
    path: "/users",
    label: "Người dùng / Nhân viên",
    group: "master",
    capabilities: ["list", "get"],
    supported: true,
    orderBy: "id",
  },
  bankAccounts: {
    key: "bankAccounts",
    path: "/bankaccounts",
    label: "Tài khoản ngân hàng",
    group: "master",
    capabilities: ["list", "get"],
    supported: false,
  },
  saleChannels: {
    key: "saleChannels",
    path: "/salechannels",
    label: "Kênh bán hàng",
    group: "master",
    capabilities: ["list", "get"],
    supported: false,
  },
  locations: {
    key: "locations",
    path: "/locations",
    label: "Địa bàn",
    group: "master",
    capabilities: ["list", "get"],
    supported: false,
  },
  settings: {
    key: "settings",
    path: "/settings",
    label: "Thiết lập cửa hàng",
    group: "master",
    capabilities: ["get"],
    supported: false,
    custom: true,
  },
  trademarks: {
    key: "trademarks",
    path: "/trademarks",
    label: "Thương hiệu",
    group: "master",
    capabilities: ["list", "get"],
    supported: false,
  },
  categories: {
    key: "categories",
    path: "/categories",
    label: "Nhóm hàng",
    group: "master",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: true,
    webhook: true,
    orderBy: "categoryId",
  },
  products: {
    key: "products",
    path: "/products",
    label: "Hàng hóa / Thực đơn",
    group: "master",
    capabilities: ["list", "get", "create", "update", "delete", "bulk"],
    supported: true,
    webhook: true,
    orderBy: "id",
  },
  productAttributes: {
    key: "productAttributes",
    path: "/attributes",
    label: "Thuộc tính hàng hóa",
    group: "master",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
  },
  productInventories: {
    key: "productInventories",
    path: "/products",
    label: "Tồn kho theo chi nhánh",
    group: "master",
    capabilities: ["get"],
    supported: true,
    custom: true,
    webhook: true,
  },
  pricebooks: {
    key: "pricebooks",
    path: "/pricebooks",
    label: "Bảng giá",
    group: "master",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
    webhook: true,
  },
  pricebookDetails: {
    key: "pricebookDetails",
    path: "/pricebookdetails",
    label: "Chi tiết bảng giá",
    group: "master",
    capabilities: ["list", "get", "update"],
    supported: false,
    webhook: true,
  },
  customers: {
    key: "customers",
    path: "/customers",
    label: "Khách hàng",
    group: "master",
    capabilities: ["list", "get", "create", "update", "delete", "bulk"],
    supported: true,
    webhook: true,
    orderBy: "id",
  },
  customerGroups: {
    key: "customerGroups",
    path: "/customergroups",
    label: "Nhóm khách hàng",
    group: "master",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
  },
  suppliers: {
    key: "suppliers",
    path: "/suppliers",
    label: "Nhà cung cấp",
    group: "master",
    capabilities: ["list", "get"],
    supported: false,
  },
  orders: {
    key: "orders",
    path: "/orders",
    label: "Đặt hàng",
    group: "transaction",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
    webhook: true,
  },
  invoices: {
    key: "invoices",
    path: "/invoices",
    label: "Hóa đơn",
    group: "transaction",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: true,
    byCode: true,
    webhook: true,
    orderBy: "id",
  },
  returns: {
    key: "returns",
    path: "/returns",
    label: "Trả hàng",
    group: "transaction",
    capabilities: ["list", "get"],
    supported: false,
  },
  purchaseOrders: {
    key: "purchaseOrders",
    path: "/purchaseorders",
    label: "Đặt hàng nhập / Nhập hàng",
    group: "transaction",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
  },
  transfers: {
    key: "transfers",
    path: "/transfers",
    label: "Chuyển hàng nội bộ",
    group: "transaction",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
  },
  surcharges: {
    key: "surcharges",
    path: "/surcharges",
    label: "Thu khác",
    group: "finance",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
  },
  cashflows: {
    key: "cashflows",
    path: "/cashflows",
    label: "Sổ quỹ",
    group: "finance",
    capabilities: ["list", "get", "create", "update"],
    supported: false,
  },
  coupons: {
    key: "coupons",
    path: "/coupons",
    label: "Coupon",
    group: "marketing",
    capabilities: ["list", "get", "update"],
    supported: false,
  },
  vouchers: {
    key: "vouchers",
    path: "/vouchers",
    label: "Voucher",
    group: "marketing",
    capabilities: ["list", "get", "create", "update", "delete"],
    supported: false,
  },
  qrTransactions: {
    key: "qrTransactions",
    path: "/qr/transactions",
    label: "Giao dịch QR",
    group: "marketing",
    capabilities: ["get"],
    supported: false,
    custom: true,
    webhook: true,
  },
};

export const KIOTVIET_WEBHOOK_EVENTS = [
  "customer.update",
  "customer.delete",
  "product.update",
  "product.delete",
  "stock.update",
  "order.update",
  "invoice.update",
  "pricebook.update",
  "pricebook.delete",
  "pricebookdetail.update",
  "pricebookdetail.delete",
  "category.update",
  "category.delete",
  "branch.update",
  "branch.delete",
  "payment.qr.update",
] as const;

export type KiotVietWebhookEvent = (typeof KIOTVIET_WEBHOOK_EVENTS)[number];

function getResource(resource: KiotVietResourceKey): KiotVietResource {
  const definition = KIOTVIET_RESOURCES[resource];
  if (!definition) {
    throw new HttpError(400, "KIOTVIET_UNKNOWN_RESOURCE", `Phân hệ KiotViet không hợp lệ: ${resource}`);
  }
  return definition;
}

function assertCapability(definition: KiotVietResource, capability: KiotVietCapability) {
  if (!definition.capabilities.includes(capability)) {
    throw new HttpError(
      400,
      "KIOTVIET_UNSUPPORTED_OPERATION",
      `Phân hệ ${definition.label} không hỗ trợ thao tác ${capability}`,
    );
  }
}

function assertSupported(definition: KiotVietResource) {
  if (definition.supported === false) {
    throw new HttpError(
      400,
      "KIOTVIET_ENDPOINT_UNSUPPORTED",
      `KiotViet FnB chưa mở endpoint ${definition.label} cho tenant hiện tại`,
    );
  }
}

export type KiotVietFetchAllResult<T> = {
  data: T[];
  total: number;
  pages: number;
};

/**
 * SDK KiotViet FnB: OAuth2 client_credentials, phân trang tự động,
 * retry 429/5xx và metadata cho 26 phân hệ.
 */
class KiotVietSdk {
  async request<T = any>(method: Method, path: string, options: KiotVietRequestOptions = {}): Promise<T> {
    const config = kiotvietConfig();
    const isIdempotent = method === "GET" || method === "HEAD" || method === "PUT" || method === "DELETE";
    let authRetried = false;
    let lastError: any;

    for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt++) {
      const token = await getAccessToken();
      try {
        const { data } = await apiClient(token).request<T>({
          method,
          url: path,
          params: options.params,
          data: options.data,
          timeout: options.timeoutMs ?? 30_000,
        });
        return options.normalize ? (normalizeKeys(data) as T) : data;
      } catch (error: any) {
        lastError = error;
        const status = Number(error?.response?.status);
        if (status === 401 && !authRetried) {
          authRetried = true;
          resetAccessToken();
          continue;
        }
        const retryable = status === 429 || (RETRYABLE_STATUS.has(status) && isIdempotent);
        if (retryable && attempt < MAX_RETRY_ATTEMPTS - 1) {
          const waitMs = retryAfterMs(error, attempt);
          if (config.debug) {
            console.warn(`[kiotviet-sdk] ${method} ${path} -> ${status}, thử lại sau ${waitMs}ms`);
          }
          await delay(waitMs);
          continue;
        }
        throw toHttpError(error);
      }
    }
    throw toHttpError(lastError);
  }

  /**
   * Duyệt từng trang bằng currentItem + pageSize và xử lý ngay khi trang về.
   * Dùng cho các phân hệ lớn (vd. 50k khách hàng) để không giữ toàn bộ dữ liệu
   * trong RAM và có thể ghi tiến độ sau mỗi trang.
   */
  async forEachPage<T = Record<string, any>>(
    path: string,
    params: Record<string, unknown> = {},
    options: {
      pageSize?: number;
      maxPages?: number;
      /**
       * Trường sắp xếp hợp lệ. Nếu bỏ trống, API trả trang đầu theo thứ tự giảm
       * dần, khiến currentItem phân trang bị trùng/thiếu. Các phân hệ lớn nên
       * truyền orderBy (vd. "id", "categoryId") để phân trang ổn định.
       */
      orderBy?: string;
      onPage: (rows: T[], meta: { page: number; currentItem: number; total?: number }) => Promise<void> | void;
    },
  ): Promise<{ total: number; pages: number; fetched: number; truncated: boolean }> {
    const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    const maxPages = options.maxPages ?? kiotvietConfig().maxPages;
    const orderParams = options.orderBy ? { orderBy: options.orderBy, orderDirection: "Asc" } : {};
    let currentItem = 0;
    let total: number | undefined;
    let previousFirstId: unknown;
    let pages = 0;
    let fetched = 0;
    let completed = false;

    for (let page = 0; page < maxPages; page++) {
      const response = await this.request<KiotVietListResponse<T>>("GET", path, {
        params: { ...params, ...orderParams, pageSize, currentItem },
      });
      pages += 1;
      const rows = Array.isArray(response?.data) ? response.data : [];
      if (!rows.length) {
        completed = true;
        break;
      }

      const firstId = (rows[0] as any)?.id;
      if (page > 0 && firstId !== undefined && firstId === previousFirstId) {
        completed = true;
        break;
      }
      previousFirstId = firstId;

      total = Number(response?.total);
      fetched += rows.length;
      await options.onPage(rows, {
        page: pages,
        currentItem,
        total: Number.isFinite(total) ? Number(total) : undefined,
      });

      if (rows.length < pageSize) {
        completed = true;
        break;
      }
      if (Number.isFinite(total) && currentItem + rows.length >= total) {
        completed = true;
        break;
      }
      currentItem += rows.length;
    }

    const resolvedTotal = Number.isFinite(total) ? Number(total) : fetched;
    // Chạm maxPages khi vẫn còn dữ liệu => lần đồng bộ này chưa lấy hết.
    if (!completed && fetched >= resolvedTotal) completed = true;

    return { total: resolvedTotal, pages, fetched, truncated: !completed };
  }

  /** Tải toàn bộ bản ghi của một endpoint bằng currentItem + pageSize. */
  async fetchAllPages<T = Record<string, any>>(
    path: string,
    params: Record<string, unknown> = {},
    options: { pageSize?: number; maxPages?: number; orderBy?: string } = {},
  ): Promise<KiotVietFetchAllResult<T>> {
    const collected: T[] = [];
    const seen = new Set<string>();
    const summary = await this.forEachPage<T>(path, params, {
      pageSize: options.pageSize,
      maxPages: options.maxPages,
      orderBy: options.orderBy,
      onPage: rows => {
        for (const row of rows) {
          const id = (row as any)?.id;
          if (id !== undefined && id !== null) {
            const key = String(id);
            if (seen.has(key)) continue;
            seen.add(key);
          }
          collected.push(row);
        }
      },
    });

    return { data: collected, total: summary.total, pages: summary.pages };
  }

  async list<T = Record<string, any>>(
    resource: KiotVietResourceKey,
    params: Record<string, unknown> = {},
  ): Promise<KiotVietListResponse<T>> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "list");
    return this.request<KiotVietListResponse<T>>("GET", definition.path, {
      params: {
        ...(definition.orderBy ? { orderBy: definition.orderBy, orderDirection: "Asc" } : {}),
        ...params,
        pageSize: params.pageSize ?? DEFAULT_PAGE_SIZE,
        currentItem: params.currentItem ?? 0,
      },
    });
  }

  async getAll<T = Record<string, any>>(
    resource: KiotVietResourceKey,
    params: Record<string, unknown> = {},
    options: { pageSize?: number; maxPages?: number; orderBy?: string } = {},
  ): Promise<T[]> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "list");
    const result = await this.fetchAllPages<T>(definition.path, params, {
      ...options,
      orderBy: options.orderBy ?? definition.orderBy,
    });
    return result.data;
  }

  async get<T = Record<string, any>>(
    resource: KiotVietResourceKey,
    idOrCode: string | number,
    options: { byCode?: boolean; params?: Record<string, unknown> } = {},
  ): Promise<T> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "get");
    const useCode = options.byCode ?? (definition.byCode && !/^\d+$/.test(String(idOrCode)));
    const path = useCode
      ? `${definition.path}/code/${encodeURIComponent(String(idOrCode))}`
      : `${definition.path}/${encodeURIComponent(String(idOrCode))}`;
    return this.request<T>("GET", path, { params: options.params });
  }

  async create<T = Record<string, any>>(
    resource: KiotVietResourceKey,
    payload: Record<string, unknown> | Record<string, unknown>[],
  ): Promise<T> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "create");
    return this.request<T>("POST", definition.path, { data: payload });
  }

  async update<T = Record<string, any>>(
    resource: KiotVietResourceKey,
    idOrCode: string | number,
    payload: Record<string, unknown>,
  ): Promise<T> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "update");
    const path = `${definition.path}/${encodeURIComponent(String(idOrCode))}`;
    return this.request<T>("PUT", path, { data: payload });
  }

  async remove<T = Record<string, any>>(resource: KiotVietResourceKey, idOrCode: string | number): Promise<T> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "delete");
    const path = `${definition.path}/${encodeURIComponent(String(idOrCode))}`;
    return this.request<T>("DELETE", path);
  }

  /** Ghi hàng loạt theo quy ước /{resource}/batch. */
  async bulk<T = Record<string, any>>(
    resource: KiotVietResourceKey,
    payload: Record<string, unknown>[],
  ): Promise<T> {
    const definition = getResource(resource);
    assertSupported(definition);
    assertCapability(definition, "bulk");
    return this.request<T>("POST", `${definition.path}/batch`, { data: payload });
  }

  // -------------------------------------------------------------------
  // Tiện ích theo phân hệ
  // -------------------------------------------------------------------
  async getSettings<T = Record<string, any>>(): Promise<T> {
    return this.request<T>("GET", "/settings");
  }

  async getInvoice<T = Record<string, any>>(
    idOrCode: string | number,
    params: Record<string, unknown> = { includePayment: true },
  ): Promise<T> {
    const useCode = !/^\d+$/.test(String(idOrCode));
    const path = useCode
      ? `/invoices/code/${encodeURIComponent(String(idOrCode))}`
      : `/invoices/${encodeURIComponent(String(idOrCode))}`;
    return this.request<T>("GET", path, { params });
  }

  async getInvoiceByCode<T = Record<string, any>>(
    code: string,
    params: Record<string, unknown> = { includePayment: true },
  ): Promise<T> {
    return this.request<T>("GET", `/invoices/code/${encodeURIComponent(code)}`, { params });
  }

  async getAllInvoices(query: {
    lastModifiedFrom?: string;
    lastModifiedTo?: string;
    branchIds?: number[];
    includePayment?: boolean;
    maxPages?: number;
  }): Promise<Record<string, any>[]> {
    const result = await this.fetchAllPages<Record<string, any>>(
      "/invoices",
      {
        lastModifiedFrom: query.lastModifiedFrom,
        // KiotViet dùng `toDate` làm cận trên của lastModifiedFrom.
        toDate: query.lastModifiedTo,
        branchIds: query.branchIds?.length ? query.branchIds : undefined,
        includePayment: query.includePayment ?? true,
        includeInvoiceDetails: true,
      },
      { maxPages: query.maxPages, orderBy: "id" },
    );
    return result.data;
  }

  /** Tồn kho theo chi nhánh của một sản phẩm (2.4.9). */
  async getProductInventory<T = Record<string, any>>(
    productId: string | number,
    params: Record<string, unknown> = {},
  ): Promise<KiotVietFetchAllResult<T>> {
    return this.fetchAllPages<T>(`/products/${encodeURIComponent(String(productId))}/inventories`, params);
  }

  async getProductAttributes<T = Record<string, any>>(
    productId: string | number,
    params: Record<string, unknown> = {},
  ): Promise<KiotVietFetchAllResult<T>> {
    return this.fetchAllPages<T>(`/products/${encodeURIComponent(String(productId))}/attributes`, params);
  }

  async createProductAttribute<T = Record<string, any>>(
    productId: string | number,
    payload: Record<string, unknown>,
  ): Promise<T> {
    return this.request<T>("POST", `/products/${encodeURIComponent(String(productId))}/attributes`, {
      data: payload,
    });
  }

  async updateProductAttribute<T = Record<string, any>>(
    productId: string | number,
    attributeId: string | number,
    payload: Record<string, unknown>,
  ): Promise<T> {
    return this.request<T>(
      "PUT",
      `/products/${encodeURIComponent(String(productId))}/attributes/${encodeURIComponent(String(attributeId))}`,
      { data: payload },
    );
  }

  /** Ghi nhận thanh toán cho hóa đơn (2.14.2). */
  async payInvoice<T = Record<string, any>>(
    invoiceId: string | number,
    payload: Record<string, unknown>,
  ): Promise<T> {
    return this.request<T>("POST", `/invoices/${encodeURIComponent(String(invoiceId))}/payments`, {
      data: payload,
    });
  }

  async listVoucherCampaigns<T = Record<string, any>>(
    params: Record<string, unknown> = {},
  ): Promise<KiotVietFetchAllResult<T>> {
    return this.fetchAllPages<T>("/vouchercampaigns", params);
  }

  async issueVoucher<T = Record<string, any>>(
    voucherId: string | number,
    payload: Record<string, unknown> = {},
  ): Promise<T> {
    return this.request<T>("POST", `/vouchers/${encodeURIComponent(String(voucherId))}/issue`, {
      data: payload,
    });
  }

  async cancelVoucher<T = Record<string, any>>(
    voucherId: string | number,
    payload: Record<string, unknown> = {},
  ): Promise<T> {
    return this.request<T>("POST", `/vouchers/${encodeURIComponent(String(voucherId))}/cancel`, {
      data: payload,
    });
  }

  async updateCouponStatus<T = Record<string, any>>(
    couponId: string | number,
    status: number | string,
  ): Promise<T> {
    return this.request<T>("PUT", `/coupons/${encodeURIComponent(String(couponId))}`, { data: { status } });
  }

  async updateSurchargeStatus<T = Record<string, any>>(
    surchargeId: string | number,
    isActive: boolean,
  ): Promise<T> {
    return this.request<T>("PUT", `/surcharges/${encodeURIComponent(String(surchargeId))}`, {
      data: { isActive },
    });
  }

  /** Sinh mã QR động cho một hóa đơn/đơn hàng (2.29). */
  async generateQr<T = Record<string, any>>(payload: Record<string, unknown>): Promise<T> {
    return this.request<T>("POST", "/qr/generate", { data: payload });
  }

  async getQrTransaction<T = Record<string, any>>(transactionId: string | number): Promise<T> {
    return this.request<T>("GET", `/qr/transactions/${encodeURIComponent(String(transactionId))}`);
  }

  /** Đăng ký webhook (một số tenant FnB cho phép qua API, một số cấu hình trên portal). */
  async listWebhooks<T = Record<string, any>>(params: Record<string, unknown> = {}): Promise<T> {
    return this.request<T>("GET", "/webhooks", { params });
  }

  async registerWebhook<T = Record<string, any>>(payload: Record<string, unknown>): Promise<T> {
    return this.request<T>("POST", "/webhooks", { data: payload });
  }

  async removeWebhook<T = Record<string, any>>(webhookId: string | number): Promise<T> {
    return this.request<T>("DELETE", `/webhooks/${encodeURIComponent(String(webhookId))}`);
  }
}

export const kiotvietSdk = new KiotVietSdk();
