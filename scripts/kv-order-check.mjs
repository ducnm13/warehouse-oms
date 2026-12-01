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

async function page(label, path, params) {
  try {
    const res = await axios.get(`https://publicfnb.kiotapi.com${path}`, {
      headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
      params: { pageSize: 100, ...params },
      timeout: 60000,
    });
    const rows = res.data?.data || [];
    console.log(`${label}\ttotal=${res.data?.total}\trows=${rows.length}\tfirst=${rows[0]?.id}\tlast=${rows[rows.length - 1]?.id}`);
  } catch (error) {
    const message = error?.response?.data?.responseStatus?.message || error?.message || String(error);
    console.log(`${label}\tERROR\t${error?.response?.status || ""}\t${message}`);
  }
}

await page("products default ci0", "/products", { currentItem: 0 });
await page("products default ci100", "/products", { currentItem: 100 });
await page("products id Asc ci0", "/products", { currentItem: 0, orderBy: "id", orderDirection: "Asc" });
await page("products id Asc ci100", "/products", { currentItem: 100, orderBy: "id", orderDirection: "Asc" });
await page("customers default ci0", "/customers", { currentItem: 0 });
await page("customers default ci100", "/customers", { currentItem: 100 });
await page("customers id Asc ci0", "/customers", { currentItem: 0, orderBy: "id", orderDirection: "Asc" });
await page("customers id Asc ci100", "/customers", { currentItem: 100, orderBy: "id", orderDirection: "Asc" });
await page("branches id Asc", "/branches", { currentItem: 0, orderBy: "id", orderDirection: "Asc" });
await page("categories id Asc", "/categories", { currentItem: 0, orderBy: "id", orderDirection: "Asc" });
