/**
 * Kiểm tra sức khoẻ tích hợp KiotViet FnB trên server.
 *
 * Chạy tại thư mục gốc dự án (nơi có .env):
 *   npm run kiotviet:doctor
 *
 * Script chỉ đọc: không ghi DB, không đồng bộ, không thay đổi cấu hình.
 * Kiểm tra lần lượt: biến môi trường → DNS/HTTPS → OAuth token → API chi nhánh
 * → dữ liệu đã đồng bộ trong MySQL → log đồng bộ gần nhất.
 */
import "dotenv/config";
import mysql from "mysql2/promise";

const TOKEN_URL = "https://api.fnb.kiotviet.vn/identity/connect/token";
const API_BASE = (process.env.KIOTVIET_API_BASE_URL || "https://publicfnb.kiotapi.com").replace(/\/+$/, "");
const TOKEN_SCOPE = "PublicApi.Access.FNB";

const ok = message => console.log(`  ✓ ${message}`);
const warn = message => console.log(`  ! ${message}`);
const fail = message => console.log(`  ✗ ${message}`);
const line = title => console.log(`\n── ${title} ${"─".repeat(Math.max(0, 58 - title.length))}`);
const mask = value =>
  !value ? "(trống)" : value.length <= 8 ? "***" : `${value.slice(0, 4)}…${value.slice(-3)} (${value.length} ký tự)`;

function checkEnv() {
  line("Biến môi trường");
  const required = ["KIOTVIET_CLIENT_ID", "KIOTVIET_CLIENT_SECRET", "KIOTVIET_RETAILER"];
  let missing = 0;
  for (const key of required) {
    const value = (process.env[key] || "").trim();
    if (!value) {
      fail(`${key} chưa được cấu hình`);
      missing += 1;
    } else if (key === "KIOTVIET_RETAILER") {
      ok(`${key} = ${value}`);
    } else {
      ok(`${key} = ${mask(value)}`);
    }
  }
  const enabled = process.env.KIOTVIET_SYNC_ENABLED;
  if (enabled === "false") warn("KIOTVIET_SYNC_ENABLED=false → worker đồng bộ đang tắt");
  else ok(`KIOTVIET_SYNC_ENABLED = ${enabled || "(mặc định true)"}`);
  const webhook = process.env.KIOTVIET_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "";
  if (!webhook) warn("Chưa có KIOTVIET_WEBHOOK_SECRET → webhook sẽ không xác thực được chữ ký");
  else ok(`Webhook secret = ${mask(webhook)}`);
  if (!process.env.DATABASE_URL) {
    fail("DATABASE_URL chưa được cấu hình");
    missing += 1;
  } else {
    ok("DATABASE_URL đã cấu hình");
  }
  return missing === 0;
}

async function requestToken() {
  line("OAuth2 token");
  const body = new URLSearchParams({
    scope: TOKEN_SCOPE,
    grant_type: "client_credentials",
    client_id: (process.env.KIOTVIET_CLIENT_ID || "").trim(),
    client_secret: (process.env.KIOTVIET_CLIENT_SECRET || "").trim(),
  });
  const started = Date.now();
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    const detail = payload.error_description || payload.error || `HTTP ${response.status}`;
    fail(`Không lấy được token: ${detail}`);
    return null;
  }
  ok(`Lấy token thành công (${Date.now() - started}ms, hết hạn sau ${payload.expires_in || "?"}s)`);
  return payload.access_token;
}

async function callApi(token, path, label) {
  const started = Date.now();
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      Accept: "application/json",
      Retailer: (process.env.KIOTVIET_RETAILER || "").trim(),
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.responseStatus?.message || payload?.message || `HTTP ${response.status}`;
    fail(`${label}: ${detail}`);
    return null;
  }
  ok(`${label}: OK (${Date.now() - started}ms)`);
  return payload;
}

function databaseConfig() {
  const raw = process.env.DATABASE_URL || "";
  const url = new URL(raw);
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username || "root"),
    password: decodeURIComponent(url.password || ""),
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
  };
}

async function checkDatabase() {
  line("Cơ sở dữ liệu");
  let connection;
  try {
    connection = await mysql.createConnection(databaseConfig());
    const [invoiceRows] = await connection.query("SELECT COUNT(*) AS total FROM kv_invoices");
    const [paymentRows] = await connection.query("SELECT COUNT(*) AS total FROM kv_invoice_payments");
    const [latestInvoiceRows] = await connection.query(
      "SELECT code, purchaseDate FROM kv_invoices ORDER BY purchaseDate DESC LIMIT 1",
    );
    const [logRows] = await connection.query(
      `SELECT syncKey, status, fetched, processed, failed, message, startedAt, finishedAt
       FROM kv_sync_logs ORDER BY startedAt DESC LIMIT 5`,
    );
    ok(`kv_invoices: ${Number(invoiceRows[0]?.total || 0).toLocaleString("vi-VN")} bản ghi`);
    ok(`kv_invoice_payments: ${Number(paymentRows[0]?.total || 0).toLocaleString("vi-VN")} bản ghi`);
    if (latestInvoiceRows[0]) {
      ok(`Hóa đơn mới nhất: ${latestInvoiceRows[0].code} · ${latestInvoiceRows[0].purchaseDate}`);
    } else {
      warn("Chưa có hóa đơn nào trong DB → đồng bộ chưa từng chạy thành công");
    }
    if (logRows.length) {
      console.log("  Log đồng bộ gần nhất:");
      for (const row of logRows) {
        const status = String(row.status || "").padEnd(7);
        console.log(
          `    ${status} ${row.syncKey} · fetched=${row.fetched} processed=${row.processed} failed=${row.failed}` +
            (row.message ? ` · ${String(row.message).slice(0, 120)}` : ""),
        );
      }
    } else {
      warn("Chưa có log đồng bộ nào → worker có thể chưa chạy hoặc chưa cấu hình");
    }
  } catch (error) {
    fail(`Không kết nối được MySQL: ${error?.message || error}`);
  } finally {
    await connection?.end().catch(() => undefined);
  }
}

async function main() {
  console.log("KIOTVIET FNB DOCTOR — kiểm tra kết nối & đồng bộ trên server");
  const envOk = checkEnv();
  if (!envOk) {
    console.log("\nKết luận: cấu hình .env còn thiếu. Điền đủ rồi chạy lại.");
    process.exitCode = 1;
    return;
  }

  let token = null;
  try {
    line("Kết nối HTTPS tới KiotViet");
    ok(`API base: ${API_BASE}`);
    token = await requestToken();
  } catch (error) {
    fail(`Không kết nối được tới KiotViet: ${error?.message || error}`);
    warn("Kiểm tra firewall/outbound của VPS (port 443) và DNS.");
  }

  if (token) {
    line("Gọi thử API");
    const branches = await callApi(token, "/branches?pageSize=1", "GET /branches");
    if (branches?.total != null) ok(`Tổng chi nhánh: ${branches.total}`);
    const today = new Date();
    const from = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    await callApi(
      token,
      `/invoices?pageSize=1&orderBy=id&orderDirection=Asc&fromPurchaseDate=${from}&toPurchaseDate=${from}`,
      "GET /invoices (hôm nay)",
    );
  }

  await checkDatabase();

  line("Gợi ý");
  console.log("  • Worker chỉ chạy khi server khởi động sau khi .env đã có đủ 3 biến KIOTVIET_*.");
  console.log("  • Xem log: pm2 logs challenge-erp --lines 200 | grep kiotviet   (hoặc docker compose logs app)");
  console.log("  • Nếu DB trống nhưng API OK: bấm 'Đồng bộ ngay' trong Không gian KiotViet hoặc chạy backfill.");
}

main().catch(error => {
  console.error("\nDoctor lỗi không mong muốn:", error);
  process.exitCode = 1;
});
