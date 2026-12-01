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

const lm = { lastModifiedFrom: "2025-05-01T00:00:00", toDate: "2025-06-01T00:00:00" };
for (const currentItem of [0, 100, 1000, 5000, 10000, 25000, 50000]) {
  const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
    headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
    params: { pageSize: 100, currentItem, ...lm },
    timeout: 60000,
  });
  const rows = res.data?.data || [];
  console.log(
    `ci=${currentItem}\ttotal=${res.data?.total}\trows=${rows.length}\t` +
      `firstId=${rows[0]?.id}\tfirstP=${rows[0]?.purchaseDate}\tlastP=${rows[rows.length - 1]?.purchaseDate}`,
  );
}
