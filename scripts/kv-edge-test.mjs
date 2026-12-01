import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const base = "http://localhost:3000/api/v1/kiotviet";

const show = async (label, path, init) => {
  const res = await fetch(base + path, { headers, ...init });
  const body = await res.json().catch(() => ({}));
  console.log(`${res.status}\t${label}\t${JSON.stringify(body.data ?? body).slice(0, 180)}`);
};

await show("unsupported sync orders", "/sync-resource/orders", { method: "POST", body: "{}" });
await show("products filter branch", "/products?branchId=1&pageSize=1", {});
await show("invoices filter status", "/invoices?status=1&pageSize=1", {});
await show("invoices search", "/invoices?q=HD&pageSize=1", {});
await show("unknown resource", "/doesNotExist", {});
await show("unknown sync resource", "/sync-resource/doesNotExist", { method: "POST", body: "{}" });
await show("webhooks list", "/webhooks", {});
await show("qr generate (unsupported)", "/qr/generate", { method: "POST", body: JSON.stringify({ invoiceId: 1 }) });
