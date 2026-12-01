import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "2h" });
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const base = "http://localhost:3000/api/v1/kiotviet";

for (const resource of process.argv.slice(2)) {
  const started = Date.now();
  const res = await fetch(`${base}/sync-resource/${resource}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ full: true }),
  });
  const body = await res.json().catch(() => ({}));
  const data = body.data || {};
  console.log(
    `${res.status} ${resource} | processed=${data.processed ?? "?"} failed=${data.failed ?? "?"} fetched=${data.fetched ?? "?"} | ${((Date.now() - started) / 1000).toFixed(1)}s${res.status >= 400 ? ` | ${JSON.stringify(body).slice(0, 200)}` : ""}`,
  );
}
