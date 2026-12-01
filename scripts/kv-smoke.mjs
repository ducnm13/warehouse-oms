import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });

const base = "http://localhost:3000/api/v1/kiotviet";
const headers = { Authorization: `Bearer ${token}` };

async function get(path) {
  const res = await fetch(base + path, { headers });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

const checks = [
  ["/status", null],
  ["/resources", d => `${d.length} resources`],
  ["/branch-options", d => `${d.length} branches`],
  ["/sync-overview", d => `cursors=${d.cursors?.length} logs=${d.logs?.length}`],
  ["/dashboard", d => `invoices=${d.kpis?.invoiceCount} revenue=${d.kpis?.revenue}`],
  ["/branches", d => `total=${d.total}`],
  ["/users", d => `total=${d.total}`],
  ["/categories", d => `total=${d.total}`],
  ["/products?pageSize=3", d => `total=${d.total} items=${d.items?.length}`],
  ["/customers?pageSize=3", d => `total=${d.total}`],
  ["/invoices?pageSize=2", d => `total=${d.total} items=${d.items?.length}`],
  ["/productInventories?pageSize=3", d => `total=${d.total}`],
  ["/qrTransactions?pageSize=3", d => `total=${d.total}`],
];

for (const [path, summarize] of checks) {
  try {
    const { status, body } = await get(path);
    const data = body?.data;
    const extra = summarize && data !== undefined ? ` | ${summarize(data)}` : "";
    console.log(`${status} ${path}${extra}${status >= 400 ? ` | ${JSON.stringify(body).slice(0, 200)}` : ""}`);
  } catch (error) {
    console.log(`ERR ${path} | ${error.message}`);
  }
}
