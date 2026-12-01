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

const fromMonth = process.argv[2] || "2025-01";
const toMonth = process.argv[3] || "2026-12";
const force = process.argv[4] === "force";

const before = await call("GET", `/backfill-status?fromMonth=${fromMonth}&toMonth=${toMonth}`);
console.log("before", before.status, JSON.stringify(before.body?.data?.summary));
console.log(
  "pending months",
  (before.body?.data?.months || [])
    .filter(month => month.status !== "SUCCESS")
    .map(month => month.month)
    .join(", "),
);

const start = await call("POST", "/backfill", { fromMonth, toMonth, force });
console.log("start", start.status, start.body?.message);
