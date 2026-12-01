import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });
const headers = { Authorization: `Bearer ${token}` };
const base = "http://localhost:3000/api/v1/kiotviet";

const overview = (await (await fetch(`${base}/sync-overview`, { headers })).json()).data;
console.log(
  `overview: configured=${overview.configured} enabled=${overview.enabled} tx=${overview.transactionIntervalSeconds}s master=${overview.masterIntervalMinutes}m cursors=${overview.cursors.length} logs=${overview.logs.length}`,
);
const unsupported = overview.cursors.filter(item => !item.supported).length;
const scheduled = overview.cursors.filter(item => item.scheduled).length;
const webhook = overview.cursors.filter(item => item.webhook).length;
console.log(`supported=${overview.cursors.length - unsupported} unsupported=${unsupported} scheduled=${scheduled} webhook=${webhook}`);
for (const item of overview.cursors) {
  console.log(`${item.supported ? "OK " : "NO "} ${item.scheduled ? "POLL" : "    "} ${item.webhook ? "HOOK" : "    "} ${item.resource}\t${item.lastStatus}\t${item.lastMessage ?? ""}`);
}
