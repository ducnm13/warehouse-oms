import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });

const base = "http://localhost:3000/api/v1/kiotviet";
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

const from = "2025-01";
const to = "2025-01";

const before = await call("GET", `/backfill-status?fromMonth=${from}&toMonth=${to}`);
console.log("before", before.status, JSON.stringify(before.body?.data?.summary), JSON.stringify(before.body?.data?.months));

const start = await call("POST", "/backfill", { fromMonth: from, toMonth: to, force: true });
console.log("start", start.status, start.body?.message);

const deadline = Date.now() + 180_000;
let last;
while (Date.now() < deadline) {
  await new Promise(resolve => setTimeout(resolve, 5000));
  const current = await call("GET", `/backfill-status?fromMonth=${from}&toMonth=${to}`);
  last = current.body?.data;
  const month = last?.months?.[0];
  console.log(
    `poll running=${last?.running} status=${month?.status} db=${month?.dbCount} fetched=${month?.fetched} failed=${month?.failed} msg=${month?.message}`,
  );
  if (!last?.running && month?.status !== "RUNNING") break;
}
console.log("final", JSON.stringify(last?.months?.[0]));
