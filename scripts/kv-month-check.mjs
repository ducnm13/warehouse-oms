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
  const started = Date.now();
  try {
    const res = await axios.get("https://publicfnb.kiotapi.com/invoices", {
      headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
      params: { pageSize: 100, currentItem: 0, ...params },
      timeout: 60000,
    });
    const dates = (res.data?.data || []).map(row => row.purchaseDate).filter(Boolean);
    console.log(
      `${label}\t${Date.now() - started}ms\ttotal=${res.data?.total}\trows=${res.data?.data?.length}\tfirstDate=${dates[0] ?? "-"}\tlastDate=${dates[dates.length - 1] ?? "-"}`,
    );
  } catch (error) {
    console.log(`${label}\tERROR\t${error?.response?.status} ${JSON.stringify(error?.response?.data)?.slice(0, 160)}`);
  }
};

await call("purchase 2025-05", { fromPurchaseDate: "2025-05-01T00:00:00", toPurchaseDate: "2025-06-01T00:00:00" });
await call("purchase 2025-06", { fromPurchaseDate: "2025-06-01T00:00:00", toPurchaseDate: "2025-07-01T00:00:00" });
await call("purchase 2026-10", { fromPurchaseDate: "2026-10-01T00:00:00", toPurchaseDate: "2026-11-01T00:00:00" });
await call("lastModified toDate 2025-06", { lastModifiedFrom: "2025-05-01T00:00:00", toDate: "2025-06-01T00:00:00" });
await call("lastModified only 2025-05", { lastModifiedFrom: "2025-05-01T00:00:00" });
