import express, { type Express } from "express";
import cors from "cors";
import swaggerUi from "swagger-ui-express";
import { runMigrations, runWithAuditContext } from "@challenge/database";
import { requestIdMiddleware } from "./common/request-id";
import { errorHandler, notFoundHandler } from "./common/error-handler";
import { openApiDocument } from "./openapi";
import { v1Router } from "./router";
import { emitDocumentChanged } from "./common/realtime";

export { attachRealtime, emitChatMessage, emitChatConversationEvent, emitChatTyping } from "./common/realtime";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Prisma trả về BigInt cho các bảng kv_* (KiotViet). JSON.stringify không hiểu
 * BigInt nên res.json sẽ ném lỗi, cần replacer chuyển BigInt sang number khi nằm
 * trong khoảng an toàn, ngược lại sang chuỗi để không mất chính xác.
 */
function bigIntJsonReplacer(_key: string, value: unknown) {
  if (typeof value === "bigint") {
    return value >= MIN_SAFE && value <= MAX_SAFE ? Number(value) : value.toString();
  }
  return value;
}

export async function mountV1Api(app: Express) {
  app.set("json replacer", bigIntJsonReplacer);
  await runMigrations();
  const origins = (process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map(value => value.trim());
  app.use("/api/v1", requestIdMiddleware, cors({ origin: origins, credentials: true }));
  app.use("/api/v1", (req, _res, next) => {
    const forwarded = req.headers["x-forwarded-for"];
    const ipAddress = String(
      (Array.isArray(forwarded) ? forwarded[0] : forwarded) ||
        req.socket?.remoteAddress ||
        "",
    )
      .replace(/^::ffff:/, "")
      .trim();
    runWithAuditContext(
      {
        ipAddress: ipAddress || null,
        userAgent: String(req.headers["user-agent"] || "").slice(0, 500) || null,
      },
      next,
    );
  });
  app.use("/api/v1", express.json({ limit: "10mb" }));
  app.use("/api/v1", express.urlencoded({ extended: true, limit: "10mb" }));
  app.use("/api/v1/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.use("/api/v1", (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const path = req.originalUrl.split("?")[0];
    if (path.startsWith("/api/v1/chat") || path.startsWith("/api/v1/auth")) return next();
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        emitDocumentChanged({ method: req.method, path });
      }
    });
    next();
  });
  app.use("/api/v1", v1Router, notFoundHandler, errorHandler);
}