import fs from "node:fs";
import jwt from "jsonwebtoken";

const secret = /^JWT_SECRET=(.*)$/m.exec(fs.readFileSync(".env", "utf8"))?.[1]?.trim() || "";
process.stdout.write(jwt.sign({ sub: 1, id: 1, username: "admin" }, secret, { expiresIn: "4h" }));
