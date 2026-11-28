import type { Request, Response } from "express";
import type { KiotVietDashboardQuery, KiotVietSyncInput } from "@challenge/contracts";
import { isKiotVietConfigured } from "./kiotviet.client";
import { getDashboard, getSyncState, listBranches, runInvoiceSync } from "./kiotviet.service";

export const kiotvietController = {
  async dashboard(req: Request, res: Response) {
    const data = await getDashboard(req.query as unknown as KiotVietDashboardQuery);
    res.json({ success: true, message: "Lấy doanh thu KiotViet thành công", data });
  },

  async branches(_req: Request, res: Response) {
    res.json({ success: true, message: "OK", data: await listBranches() });
  },

  async status(_req: Request, res: Response) {
    res.json({
      success: true,
      message: "OK",
      data: { configured: isKiotVietConfigured(), ...(await getSyncState()) },
    });
  },

  async syncNow(req: Request, res: Response) {
    const input = req.body as KiotVietSyncInput;
    const result = await runInvoiceSync(input);
    res.json({ success: true, message: "Đồng bộ KiotViet hoàn tất", data: result });
  },
};
