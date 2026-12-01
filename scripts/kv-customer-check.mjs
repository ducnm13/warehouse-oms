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
    const res = await axios.get("https://publicfnb.kiotapi.com/customers", {
      headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
      params,
      timeout: 60000,
    });
    console.log(
      `${label}\t${res.status}\t${Date.now() - started}ms\ttotal=${res.data?.total}\trows=${res.data?.data?.length}\tfirst=${res.data?.data?.[0]?.id ?? "-"}`,
    );
  } catch (error) {
    console.log(`${label}\tERROR\t${Date.now() - started}ms\t${error?.response?.status} ${JSON.stringify(error?.response?.data)?.slice(0, 160)}`);
  }
};

await call("no-filter", { pageSize: 100, currentItem: 0 });
await call("lastModifiedFrom=2000", { pageSize: 100, currentItem: 0, lastModifiedFrom: "2000-01-01T00:00:00" });
await call("lastModifiedFrom=2026-11-29", { pageSize: 100, currentItem: 0, lastModifiedFrom: "2026-11-29T00:00:00" });
