import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });

const fromMonth = process.argv[2] || "2025-01";
const toMonth = process.argv[3] || "2026-12";
const res = await fetch(
  `http://localhost:3000/api/v1/kiotviet/backfill-status?fromMonth=${fromMonth}&toMonth=${toMonth}`,
  { headers: { Authorization: `Bearer ${token}` } },
);
const body = await res.json();
const data = body?.data;
console.log("running", data?.running, "summary", JSON.stringify(data?.summary));
for (const month of data?.months || []) {
  if (month.status === "IDLE" && month.dbCount === 0) continue;
  console.log(
    `${month.month}\t${month.status}\tdb=${month.dbCount}\tfetched=${month.fetched}\tfailed=${month.failed}\t${month.message || ""}`,
  );
}
