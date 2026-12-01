import crypto from "node:crypto";
import fs from "node:fs";

const env = fs.readFileSync(".env", "utf8");
const secret = /^KIOTVIET_WEBHOOK_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const url = "http://localhost:3000/api/webhooks/kiotviet";
const payload = JSON.stringify({ event: "ping.update", data: { id: 1 }, timestamp: Date.now() });

const sign = (body, key) => crypto.createHmac("sha256", key).update(body, "utf8").digest("hex");

const health = await fetch(url);
console.log("GET health:", health.status, (await health.text()).slice(0, 120));

const good = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Hub-Signature": sign(payload, secret) },
  body: payload,
});
console.log("POST valid:", good.status, (await good.text()).slice(0, 160));

const bad = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Hub-Signature": "deadbeef" },
  body: payload,
});
console.log("POST invalid:", bad.status, (await bad.text()).slice(0, 160));

const alias = await fetch(url + "/invoice");
console.log("GET alias:", alias.status, (await alias.text()).slice(0, 120));
