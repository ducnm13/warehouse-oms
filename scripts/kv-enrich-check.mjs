import fs from "node:fs";
import jwt from "jsonwebtoken";

const env = fs.readFileSync(".env", "utf8");
const secret = /^JWT_SECRET=(.*)$/m.exec(env)?.[1]?.trim() || "";
const token = jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "1h" });

const base = "http://localhost:3000/api/v1/kiotviet";
const headers = { Authorization: `Bearer ${token}` };

async function get(path) {
  const res = await fetch(base + path, { headers });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

const inventory = await get("/productInventories?pageSize=3");
const rows = inventory.body?.data?.items || [];
console.log("inventory", inventory.status, "total", inventory.body?.data?.total);
for (const row of rows) {
  console.log(
    `  productId=${row.productId} productName=${row.productName ?? "-"} productCode=${row.productCode ?? "-"} branchId=${row.branchId} branchName=${row.branchName ?? "-"} onHand=${row.onHand}`,
  );
}

const products = await get("/products?pageSize=2");
console.log(
  "products",
  products.status,
  (products.body?.data?.items || []).map(row => `${row.code}:${row.name}:${row.categoryName ?? "-"}`).join(" | "),
);

const categories = await get("/categories?pageSize=2");
console.log(
  "categories",
  categories.status,
  (categories.body?.data?.items || []).map(row => `${row.name}:parent=${row.parentName ?? "-"}`).join(" | "),
);

const invoices = await get("/invoices?pageSize=1");
const invoice = invoices.body?.data?.items?.[0];
console.log(
  "invoice list",
  invoices.status,
  invoice ? `${invoice.code} branch=${invoice.branchName} total=${invoice.total} items=${invoice.items?.length}` : "empty",
);
if (invoice) {
  const detail = await get(`/invoices/${invoice.id}`);
  const data = detail.body?.data;
  console.log(
    "invoice detail",
    detail.status,
    data ? `${data.code} items=${data.items?.length} payments=${data.payments?.length} subTotal=${data.subTotal} total=${data.total} paid=${data.paidAmount}` : "empty",
  );
  console.log(
    "  first item",
    data?.items?.[0]
      ? `${data.items[0].productName} qty=${data.items[0].quantity} price=${data.items[0].price} total=${data.items[0].total}`
      : "none",
  );
}
