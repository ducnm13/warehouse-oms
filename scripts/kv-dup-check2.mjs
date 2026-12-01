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

async function collect(label, order) {
  try {
    const params = {
      fromPurchaseDate: "2025-01-01T00:00:00",
      toPurchaseDate: "2025-01-31T23:59:59",
      pageSize: 100,
      ...order,
    };
    const ids = [];
    const seen = new Map();
    let currentItem = 0;
    let total = 0;
    let pages = 0;
    while (pages < 60) {
      const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
        headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
        params: { ...params, currentItem },
        timeout: 60000,
      });
      pages += 1;
      total = Number(res.data?.total);
      const rows = res.data?.data || [];
      if (!rows.length) break;
      for (const row of rows) {
        ids.push(row.id);
        seen.set(row.id, (seen.get(row.id) || 0) + 1);
      }
      if (rows.length < params.pageSize) break;
      if (currentItem + rows.length >= total) break;
      currentItem += rows.length;
    }
    const distinct = new Set(ids).size;
    const repeated = [...seen.entries()].filter(([, n]) => n > 1);
    console.log(`${label}\ttotal=${total}\tfetched=${ids.length}\tdistinct=${distinct}\tdup=${ids.length - distinct}\trepeated=${repeated.length}`);
  } catch (error) {
    const message = error?.response?.data?.responseStatus?.message || error?.message || String(error);
    console.log(`${label}\tERROR\t${error?.response?.status || ""}\t${message}`);
  }
}

await collect("orderBy id Asc", { orderBy: "id", orderDirection: "Asc" });
await collect("orderBy purchaseDate Asc", { orderBy: "purchaseDate", orderDirection: "Asc" });
await collect("orderBy modifiedDate Asc", { orderBy: "modifiedDate", orderDirection: "Asc" });
