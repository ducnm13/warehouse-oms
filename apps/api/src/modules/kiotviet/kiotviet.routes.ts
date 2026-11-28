import { Router } from "express";
import { kiotvietDashboardQuerySchema, kiotvietSyncSchema } from "@challenge/contracts";
import { asyncHandler } from "../../common/async-handler";
import { authenticateV1, requirePermission } from "../../common/authenticate";
import { validateBody, validateQuery } from "../../common/validate";
import { kiotvietController } from "./kiotviet.controller";

export const kiotvietRouter = Router();
kiotvietRouter.use(authenticateV1);

kiotvietRouter.get(
  "/dashboard",
  requirePermission("kiotviet.view"),
  validateQuery(kiotvietDashboardQuerySchema),
  asyncHandler(kiotvietController.dashboard),
);

kiotvietRouter.get(
  "/branches",
  requirePermission("kiotviet.view"),
  asyncHandler(kiotvietController.branches),
);

kiotvietRouter.get(
  "/status",
  requirePermission("kiotviet.view"),
  asyncHandler(kiotvietController.status),
);

kiotvietRouter.post(
  "/sync-now",
  requirePermission("kiotviet.manage"),
  validateBody(kiotvietSyncSchema),
  asyncHandler(kiotvietController.syncNow),
);
