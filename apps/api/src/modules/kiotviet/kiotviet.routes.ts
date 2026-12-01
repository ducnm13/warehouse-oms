import { Router } from "express";
import {
  kiotvietBackfillQuerySchema,
  kiotvietBackfillSchema,
  kiotvietDashboardQuerySchema,
  kiotvietListQuerySchema,
  kiotvietSyncSchema,
} from "@challenge/contracts";
import { asyncHandler } from "../../common/async-handler";
import { authenticateV1, requirePermission } from "../../common/authenticate";
import { validateBody, validateQuery } from "../../common/validate";
import { kiotvietController } from "./kiotviet.controller";

export const kiotvietRouter = Router();
kiotvietRouter.use(authenticateV1);

const canView = requirePermission("kiotviet.view");
const canManage = requirePermission("kiotviet.manage");

// ---------------------------------------------------------------------------
// Tổng quan & đồng bộ (đặt trước route động /:resource để tránh xung đột)
// ---------------------------------------------------------------------------
kiotvietRouter.get(
  "/dashboard",
  canView,
  validateQuery(kiotvietDashboardQuerySchema),
  asyncHandler(kiotvietController.dashboard),
);

kiotvietRouter.get("/branch-options", canView, asyncHandler(kiotvietController.branches));

kiotvietRouter.get("/status", canView, asyncHandler(kiotvietController.status));

/** Metadata 26 phân hệ cho Frontend dựng menu/workspace. */
kiotvietRouter.get("/resources", canView, asyncHandler(kiotvietController.resources));

kiotvietRouter.get("/sync-overview", canView, asyncHandler(kiotvietController.syncOverview));

kiotvietRouter.post(
  "/sync-now",
  canManage,
  validateBody(kiotvietSyncSchema),
  asyncHandler(kiotvietController.syncNow),
);

kiotvietRouter.post(
  "/sync-invoices",
  canManage,
  validateBody(kiotvietSyncSchema),
  asyncHandler(kiotvietController.syncInvoices),
);

kiotvietRouter.post(
  "/sync-resource/:resource",
  canManage,
  validateBody(kiotvietSyncSchema),
  asyncHandler(kiotvietController.syncResource),
);

/** Backfill lịch sử hóa đơn theo từng tháng (chạy nền). */
kiotvietRouter.get(
  "/backfill-status",
  canView,
  validateQuery(kiotvietBackfillQuerySchema),
  asyncHandler(kiotvietController.backfillStatus),
);
kiotvietRouter.post(
  "/backfill",
  canManage,
  validateBody(kiotvietBackfillSchema),
  asyncHandler(kiotvietController.backfillInvoices),
);

// ---------------------------------------------------------------------------
// Quản lý webhook
// ---------------------------------------------------------------------------
kiotvietRouter.get("/webhooks", canView, asyncHandler(kiotvietController.listWebhooks));
kiotvietRouter.post("/webhooks", canManage, asyncHandler(kiotvietController.registerWebhook));
kiotvietRouter.delete("/webhooks/:id", canManage, asyncHandler(kiotvietController.removeWebhook));

// ---------------------------------------------------------------------------
// QR động & giao dịch QR
// ---------------------------------------------------------------------------
kiotvietRouter.post("/qr/generate", canManage, asyncHandler(kiotvietController.generateQr));
kiotvietRouter.get("/qr/transactions/:id", canView, asyncHandler(kiotvietController.getQrTransaction));

// ---------------------------------------------------------------------------
// Thao tác 2 chiều theo phân hệ (thanh toán hóa đơn)
// ---------------------------------------------------------------------------
kiotvietRouter.post("/invoices/:id/pay", canManage, asyncHandler(kiotvietController.payInvoice));

// ---------------------------------------------------------------------------
// CRUD chung cho 8 phân hệ (route động đặt cuối cùng)
// ---------------------------------------------------------------------------
kiotvietRouter.get(
  "/:resource",
  canView,
  validateQuery(kiotvietListQuerySchema),
  asyncHandler(kiotvietController.list),
);
kiotvietRouter.get("/:resource/:id", canView, asyncHandler(kiotvietController.detail));
kiotvietRouter.post("/:resource", canManage, asyncHandler(kiotvietController.create));
kiotvietRouter.put("/:resource/:id", canManage, asyncHandler(kiotvietController.update));
kiotvietRouter.delete("/:resource/:id", canManage, asyncHandler(kiotvietController.remove));
