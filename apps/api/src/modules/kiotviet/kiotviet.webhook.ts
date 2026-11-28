import crypto from "node:crypto";
import express, { Router } from "express";
import { kiotvietConfig } from "./kiotviet.client";
import { processWebhookInvoices } from "./kiotviet.service";

const rawBodyParser = express.raw({ type: () => true, limit: "5mb" });

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isValidSignature(rawBody: string, header: string | undefined, secret: string) {
  if (!header) return false;
  const provided = header.trim().replace(/^sha256=/i, "");
  const keyBase64 = Buffer.from(secret, "base64");
  const key = keyBase64.length ? keyBase64 : Buffer.from(secret, "utf8");
  const hex = crypto.createHmac("sha256", key).update(rawBody, "utf8").digest("hex");
  const base64 = crypto.createHmac("sha256", key).update(rawBody, "utf8").digest("base64");
  return safeEqual(hex, provided.toLowerCase()) || safeEqual(base64, provided);
}

function bodyToString(body: unknown) {
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (typeof body === "string") return body;
  if (body && typeof body === "object") return JSON.stringify(body);
  return "";
}

// Xử lý webhook tuần tự để giữ đúng thứ tự create/update/cancel khi KiotViet
// gửi nhiều sự kiện liên tiếp cho cùng một hóa đơn.
let webhookQueue: Promise<unknown> = Promise.resolve();

function enqueueWebhook(payload: unknown) {
  webhookQueue = webhookQueue
    .then(() => processWebhookInvoices(payload))
    .catch(error => console.error("[kiotviet] webhook processing failed:", error?.message || error));
  return webhookQueue;
}

/**
 * Webhook KiotViet: phải trả 200 trong dưới 5 giây nên chỉ xác thực chữ ký,
 * đẩy payload vào hàng đợi xử lý nền rồi phản hồi ngay.
 * Chỉ trả 4xx khi chữ ký X-Hub-Signature không hợp lệ.
 */
export function createKiotVietWebhookRouter() {
  const router = Router();

  router.get("/invoice", (_req, res) => {
    res.status(200).json({ success: true, message: "KiotViet webhook đang hoạt động" });
  });

  router.post("/invoice", rawBodyParser, (req, res) => {
    const config = kiotvietConfig();
    const rawBody = bodyToString(req.body);
    if (config.webhookSecret) {
      const signature = req.headers["x-hub-signature"];
      const header = Array.isArray(signature) ? signature[0] : signature;
      if (!isValidSignature(rawBody, header, config.webhookSecret)) {
        res.status(401).json({ success: false, message: "Chữ ký webhook không hợp lệ", data: null });
        return;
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

    res.status(200).json({ success: true, message: "Đã nhận webhook", data: null });
    if (!payload) return;
    setImmediate(() => {
      void enqueueWebhook(payload);
    });
  });

  return router;
}
