import axios, { type AxiosInstance } from "axios";
import { HttpError } from "../../common/http-error";

const TOKEN_URL = "https://api.fnb.kiotviet.vn/identity/connect/token";
const API_BASE_URL = "https://publicfnb.kiotapi.com";
const TOKEN_SCOPE = "PublicApi.Access.FNB";
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const DEFAULT_TOKEN_TTL_SECONDS = 86_400;

type TokenCache = { accessToken: string; expiresAt: number } | null;

let tokenCache: TokenCache = null;
let tokenPromise: Promise<string> | null = null;

export const kiotvietConfig = () => ({
  clientId: process.env.KIOTVIET_CLIENT_ID?.trim() || "",
  clientSecret: process.env.KIOTVIET_CLIENT_SECRET?.trim() || "",
  retailer: process.env.KIOTVIET_RETAILER?.trim() || "",
  webhookSecret:
    process.env.KIOTVIET_WEBHOOK_SECRET?.trim() || process.env.WEBHOOK_SECRET?.trim() || "",
  enabled: process.env.KIOTVIET_SYNC_ENABLED !== "false",
  intervalSeconds: Math.max(5, Number(process.env.KIOTVIET_SYNC_INTERVAL_SECONDS || 30)),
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
    baseURL: API_BASE_URL,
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

async function get<T>(
  path: string,
  params: Record<string, unknown> = {},
  retried = false,
): Promise<T> {
  const token = await getAccessToken();
  try {
    const { data } = await apiClient(token).get<T>(path, { params });
    return data;
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 401 && !retried) {
      resetAccessToken();
      return get<T>(path, params, true);
    }
    const message =
      error?.response?.data?.responseStatus?.message ||
      error?.response?.data?.message ||
      error?.message ||
      "Lỗi gọi API KiotViet";
    throw new HttpError(502, "KIOTVIET_API_FAILED", `KiotViet: ${message}`);
  }
}

export type KiotVietInvoiceQuery = {
  lastModifiedFrom?: string;
  lastModifiedTo?: string;
  branchIds?: number[];
  pageSize?: number;
  currentItem?: number;
  includePayment?: boolean;
};

export type KiotVietListResponse<T> = {
  total?: number;
  pageSize?: number;
  data?: T[];
  [key: string]: unknown;
};

export const kiotvietClient = {
  async getBranches(): Promise<Record<string, any>[]> {
    const response = await get<KiotVietListResponse<Record<string, any>>>("/branches", {
      pageSize: 100,
      currentItem: 0,
    });
    return Array.isArray(response?.data) ? response.data : [];
  },

  async getInvoices(query: KiotVietInvoiceQuery): Promise<KiotVietListResponse<Record<string, any>>> {
    return get<KiotVietListResponse<Record<string, any>>>("/invoices", {
      lastModifiedFrom: query.lastModifiedFrom,
      lastModifiedTo: query.lastModifiedTo,
      branchIds: query.branchIds?.length ? query.branchIds : undefined,
      pageSize: query.pageSize ?? 100,
      currentItem: query.currentItem ?? 0,
      includePayment: query.includePayment ?? true,
    });
  },

  /**
   * Lấy toàn bộ hóa đơn theo cửa sổ thời gian, tự động phân trang.
   * KiotViet dùng `currentItem` làm offset và trả `total` tổng bản ghi.
   */
  async getAllInvoices(query: Omit<KiotVietInvoiceQuery, "pageSize" | "currentItem"> & { maxPages?: number }) {
    const pageSize = 100;
    const maxPages = query.maxPages ?? 200;
    const collected: Record<string, any>[] = [];
    let currentItem = 0;
    let previousFirstId: unknown;
    for (let page = 0; page < maxPages; page++) {
      const response = await this.getInvoices({
        ...query,
        pageSize,
        currentItem,
        includePayment: true,
      });
      const rows = Array.isArray(response?.data) ? response.data : [];
      const firstId = rows[0]?.id;
      if (page > 0 && firstId !== undefined && firstId === previousFirstId) break;
      previousFirstId = firstId;
      collected.push(...rows);
      const total = Number(response?.total);
      if (rows.length < pageSize) break;
      if (Number.isFinite(total) && currentItem + rows.length >= total) break;
      currentItem += rows.length;
    }
    return collected;
  },

  async getProducts(params: { lastModifiedFrom?: string; pageSize?: number; currentItem?: number } = {}) {
    return get<KiotVietListResponse<Record<string, any>>>("/products", {
      lastModifiedFrom: params.lastModifiedFrom,
      pageSize: params.pageSize ?? 100,
      currentItem: params.currentItem ?? 0,
    });
  },
};
