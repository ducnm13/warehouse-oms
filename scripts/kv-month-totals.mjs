import fs from "node:fs";
import axios from "axios";

const env = Object.fromEntries(
  fs
    .readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter(line => /^[A-Z0-9_]+=/.test(line))
    .map(line => {
      const index = line.indexOf("=");
      return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, "")];
    }),
);

const tokenRes = await axios.post(
  "https://api.fnb.kiotviet.vn/identity/connect/token",
  new URLSearchParams({
    scope: "PublicApi.Access.FNB",
    grant_type: "client_credentials",
    client_id: env.KIOTVIET_CLIENT_ID,
    client_secret: env.KIOTVIET_CLIENT_SECRET,
  }),
  { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 30000 },
);
const token = tokenRes.data.access_token;

const months = [];
let year = 2025;
let month = 1;
while (year < 2026 || (year === 2026 && month <= 12)) {
  months.push(`${year}-${String(month).padStart(2, "0")}`);
  month += 1;
  if (month > 12) {
    month = 1;
    year += 1;
  }
}

let grand = 0;
for (const ym of months) {
  const [y, m] = ym.split("-").map(Number);
  const from = `${ym}-01T00:00:00`;
  const next = m === 12 ? `${y + 1}-01-01T00:00:00` : `${y}-${String(m + 1).padStart(2, "0")}-01T00:00:00`;
  const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
    headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
    params: { pageSize: 1, currentItem: 0, fromPurchaseDate: from, toPurchaseDate: next },
    timeout: 60000,
  });
  const total = Number(res.data?.total) || 0;
  grand += total;
  console.log(`${ym}\t${total}`);
}
console.log(`TOTAL\t${grand}`);
