import crypto from "node:crypto";
import express, { Router } from "express";
import { kiotvietConfig } from "./kiotviet.client";
import { handleKiotVietWebhook } from "./kiotviet.events";

const rawBodyParser = express.raw({ type: () => true, limit: "5mb" });

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Xác thực HMAC SHA-256 với secret dạng Base64 (hoặc raw UTF-8). */
function isValidSignature(rawBody: string, header: string | undefined, secret: string) {
  if (!header) return false;
  const provided = header.trim().replace(/^sha256=/i, "");
  const keys = [Buffer.from(secret, "utf8")];
  const decoded = Buffer.from(secret, "base64");
  if (decoded.length && decoded.toString("base64").replace(/=+$/, "") === secret.replace(/=+$/, "")) {
    keys.push(decoded);
  }
  for (const key of keys) {
    const hex = crypto.createHmac("sha256", key).update(rawBody, "utf8").digest("hex");
    const base64 = crypto.createHmac("sha256", key).update(rawBody, "utf8").digest("base64");
    if (safeEqual(hex, provided.toLowerCase()) || safeEqual(base64, provided)) return true;
  }
  return false;
}

function bodyToString(body: unknown) {
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (typeof body === "string") return body;
  if (body && typeof body === "object") return JSON.stringify(body);
  return "";
}

// Xử lý webhook tuần tự để giữ đúng thứ tự create/update/delete khi KiotViet
// gửi nhiều sự kiện liên tiếp cho cùng một bản ghi.
let webhookQueue: Promise<unknown> = Promise.resolve();

function enqueueWebhook(payload: unknown) {
  webhookQueue = webhookQueue
    .then(() => handleKiotVietWebhook(payload))
    .catch(error => console.error("[kiotviet] webhook processing failed:", error?.message || error));
  return webhookQueue;
}

function handleIncoming(rawBody: string, signature: string | undefined) {
  const config = kiotvietConfig();
  if (config.webhookSecret) {
    if (!isValidSignature(rawBody, signature, config.webhookSecret)) {
      return { ok: false as const, status: 401, message: "Chữ ký webhook không hợp lệ" };
    }
  } else if (rawBody) {
    console.warn("[kiotviet] WEBHOOK_SECRET chưa cấu hình, bỏ qua kiểm tra chữ ký");
  }

  let payload: unknown = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    console.warn("[kiotviet] webhook payload không phải JSON hợp lệ");
  }
  if (payload) setImmediate(() => void enqueueWebhook(payload));
  return { ok: true as const, status: 200, message: "Đã nhận webhook" };
}

/**
 * Webhook KiotViet: endpoint duy nhất hứng toàn bộ sự kiện (customer/product/
 * stock/order/invoice/pricebook/pricebookdetail/category/branch/payment.qr).
 * Phải trả 200 trong dưới 5 giây nên chỉ xác thực chữ ký rồi xử lý nền.
 */
export function createKiotVietWebhookRouter() {
  const router = Router();

  const health = (_req: express.Request, res: express.Response) => {
    res.status(200).json({ success: true, message: "KiotViet webhook đang hoạt động" });
  };

  const receive = (req: express.Request, res: express.Response) => {
    const signatureHeader = req.headers["x-hub-signature"];
    const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
    const result = handleIncoming(bodyToString(req.body), signature);
    res.status(result.status).json({ success: result.ok, message: result.message, data: null });
  };

  // Endpoint chính (đăng ký trong KiotViet) và endpoint hóa đơn cũ để tương thích.
  router.get("/", health);
  router.post("/", rawBodyParser, receive);
  router.get("/invoice", health);
  router.post("/invoice", rawBodyParser, receive);

  return router;
}
