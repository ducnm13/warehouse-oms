import { kiotvietSdk } from "./kiotviet.sdk";

// Tương thích ngược: các module cũ import từ kiotviet.client.
// Toàn bộ logic HTTP/OAuth đã chuyển sang kiotviet.sdk.ts.
export * from "./kiotviet.sdk";

/**
 * Facade mỏng cho các luồng đồng bộ hiện có (hóa đơn, chi nhánh, sản phẩm).
 * Code mới nên dùng trực tiếp `kiotvietSdk` để có đủ 26 phân hệ.
 */
export const kiotvietClient = {
  getBranches(): Promise<Record<string, any>[]> {
    return kiotvietSdk.getAll<Record<string, any>>("branches");
  },

  getAllInvoices(query: {
    lastModifiedFrom?: string;
    lastModifiedTo?: string;
    branchIds?: number[];
    maxPages?: number;
  }): Promise<Record<string, any>[]> {
    return kiotvietSdk.getAllInvoices(query);
  },

  getProducts(params: { lastModifiedFrom?: string; pageSize?: number; currentItem?: number } = {}) {
    return kiotvietSdk.list<Record<string, any>>("products", params);
  },
};
