import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });
const headers = { Authorization: `Bearer ${token}` };
const base = "http://localhost:3000/api/v1/kiotviet";

const list = async path => (await (await fetch(base + path, { headers })).json()).data;

const products = await list("/products?pageSize=1");
const productId = products.items[0]?.id;
const invoices = await list("/invoices?pageSize=1");
const invoiceId = invoices.items[0]?.id;

for (const path of [`/products/${productId}`, `/invoices/${invoiceId}`]) {
  const res = await fetch(base + path, { headers });
  const body = await res.json().catch(() => ({}));
  const data = body.data || {};
  console.log(
    `${res.status}\t${path}\t${data.name || data.code || data.id}\titems=${data.items?.length ?? "-"}\tpayments=${data.payments?.length ?? "-"}`,
  );
}
