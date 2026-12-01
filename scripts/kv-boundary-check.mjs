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

const call = async (label, params) => {
  const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
    headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
    params: { pageSize: 100, currentItem: 0, ...params },
    timeout: 60000,
  });
  const rows = res.data?.data || [];
  console.log(`${label}\ttotal=${res.data?.total}\tfirstP=${rows[0]?.purchaseDate}\tlastP=${rows[rows.length - 1]?.purchaseDate}`);
};

await call("may to 31T00", { fromPurchaseDate: "2025-05-01T00:00:00", toPurchaseDate: "2025-05-31T00:00:00" });
await call("may to 31T23:59:59", { fromPurchaseDate: "2025-05-01T00:00:00", toPurchaseDate: "2025-05-31T23:59:59" });
await call("may to jun01T00", { fromPurchaseDate: "2025-05-01T00:00:00", toPurchaseDate: "2025-06-01T00:00:00" });
await call("jun to 30T23:59:59", { fromPurchaseDate: "2025-06-01T00:00:00", toPurchaseDate: "2025-06-30T23:59:59" });
await call("jun to jul01T00", { fromPurchaseDate: "2025-06-01T00:00:00", toPurchaseDate: "2025-07-01T00:00:00" });
await call("jun from 01T00", { fromPurchaseDate: "2025-06-01T00:00:00", toPurchaseDate: "2025-06-30T23:59:59" });
