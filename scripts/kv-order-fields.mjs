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

async function tryOrder(path, orderBy) {
  try {
    const res = await axios.get(`https://publicfnb.kiotapi.com${path}`, {
      headers: { Retailer: env.KIOTVIET_RETAILER, Authorization: `Bearer ${token}` },
      params: { pageSize: 3, currentItem: 0, orderBy, orderDirection: "Asc" },
      timeout: 30000,
    });
    console.log(`${path} orderBy=${orderBy}\tOK total=${res.data?.total}\trows=${res.data?.data?.length}`);
  } catch (error) {
    const message = error?.response?.data?.responseStatus?.message || error?.message || String(error);
    console.log(`${path} orderBy=${orderBy}\tERROR ${error?.response?.status}\t${message}`);
  }
}

for (const field of ["id", "categoryId", "code", "name", "createdDate", "modifiedDate", "parentId"]) {
  await tryOrder("/categories", field);
}
for (const field of ["id", "userId", "code", "name", "userName"]) {
  await tryOrder("/users", field);
}
