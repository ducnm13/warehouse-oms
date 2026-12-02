// PM2 cho ERP — chạy trên VPS: pm2 start ecosystem.config.cjs && pm2 save
//
// QUAN TRỌNG: chỉ chạy DUY NHẤT 1 tiến trình (exec_mode fork, instances 1).
// Worker polling KiotViet và hàng đợi webhook xử lý tuần tự trong tiến trình,
// nếu chạy cluster nhiều instance sẽ bị xử lý trùng sự kiện.
//
// Biến môi trường đọc từ file .env ở thư mục gốc dự án (server.ts tự load dotenv).
//
// Không cần Docker: PM2 chạy trực tiếp trên host, MySQL dùng bản cài sẵn của VPS.
// `interpreter_args: "--import tsx"` nghĩa là tsx phải còn trong node_modules,
// nên cài bằng `npm ci` (không dùng `--omit=dev`).

module.exports = {
  apps: [
    {
      name: "challenge-erp",
      cwd: __dirname,
      script: "server.ts",
      interpreter: "node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      kill_timeout: 10000,
      env: {
        NODE_ENV: "production",
        PORT: 3000,
      },
      error_file: "logs/pm2-error.log",
      out_file: "logs/pm2-out.log",
      time: true,
    },
  ],
};
