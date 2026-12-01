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

const call = async (label, params, currentItem = 0) => {
  const started = Date.now();
  try {
    const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
      headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
      params: { pageSize: 100, currentItem, ...params },
      timeout: 60000,
    });
    const rows = res.data?.data || [];
    const lastModified = rows.map(r => r.lastModifiedDate).filter(Boolean);
    const purchase = rows.map(r => r.purchaseDate).filter(Boolean);
    console.log(
      `${label}\t${Date.now() - started}ms\ttotal=${res.data?.total}\trows=${rows.length}\t` +
        `lmFirst=${lastModified[0] ?? "-"}\tlmLast=${lastModified[lastModified.length - 1] ?? "-"}\t` +
        `pFirst=${purchase[0] ?? "-"}\tpLast=${purchase[purchase.length - 1] ?? "-"}`,
    );
    return res.data?.total;
  } catch (error) {
    console.log(`${label}\tERROR\t${error?.response?.status} ${JSON.stringify(error?.response?.data)?.slice(0, 160)}`);
    return null;
  }
};

const lm = { lastModifiedFrom: "2025-05-01T00:00:00", toDate: "2025-06-01T00:00:00" };
const total = await call("lm 2025-05 page0", lm, 0);
if (total) await call("lm 2025-05 lastPage", lm, Math.max(total - 100, 0));

await call("purchase 2025-05", {
  fromPurchaseDate: "2025-05-01T00:00:00",
  toPurchaseDate: "2025-05-31T23:59:59",
});

await call("lm 2026-10 page0", {
  lastModifiedFrom: "2026-10-01T00:00:00",
  toDate: "2026-11-01T00:00:00",
});
