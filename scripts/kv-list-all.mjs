import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });
const headers = { Authorization: `Bearer ${token}` };
const base = "http://localhost:3000/api/v1/kiotviet";

const metaRes = await fetch(`${base}/resources`, { headers });
const meta = (await metaRes.json()).data;

for (const resource of meta) {
  const res = await fetch(`${base}/${resource.key}?pageSize=2`, { headers });
  const body = await res.json().catch(() => ({}));
  const data = body.data || {};
  console.log(
    `${res.status}\t${resource.key}\ttotal=${data.total ?? "-"}\titems=${data.items?.length ?? "-"}${
      res.status >= 400 ? `\t${JSON.stringify(body).slice(0, 140)}` : ""
    }`,
  );
}
