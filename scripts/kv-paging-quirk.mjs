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

const base = {
  fromPurchaseDate: "2025-01-01T00:00:00",
  toPurchaseDate: "2025-01-31T23:59:59",
  pageSize: 100,
};

async function call(label, extra) {
  const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
    headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
    params: { ...base, ...extra },
    timeout: 60000,
  });
  const rows = res.data?.data || [];
  console.log(
    `${label}\ttotal=${res.data?.total}\trows=${rows.length}\tfirst=${rows[0]?.id}\tlast=${rows[rows.length - 1]?.id}\tfirstP=${rows[0]?.purchaseDate}`,
  );
}

await call("ci=0", { currentItem: 0 });
await call("ci=1", { currentItem: 1 });
await call("ci=50", { currentItem: 50 });
await call("ci=99", { currentItem: 99 });
await call("ci=100", { currentItem: 100 });
await call("ci=101", { currentItem: 101 });
await call("orderBy id Asc ci=0", { currentItem: 0, orderBy: "id", orderDirection: "Asc" });
await call("orderBy id Asc ci=100", { currentItem: 100, orderBy: "id", orderDirection: "Asc" });
await call("orderBy purchaseDate Asc ci=0", { currentItem: 0, orderBy: "purchaseDate", orderDirection: "Asc" });
await call("orderBy purchaseDate Asc ci=100", { currentItem: 100, orderBy: "purchaseDate", orderDirection: "Asc" });
await call("orderDirection Asc ci=0", { currentItem: 0, orderDirection: "Asc" });
await call("orderDirection Desc ci=0", { currentItem: 0, orderDirection: "Desc" });
