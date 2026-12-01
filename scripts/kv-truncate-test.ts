import "dotenv/config";
import { kiotvietSdk } from "../apps/api/src/modules/kiotviet/kiotviet.sdk";

const onePage = await kiotvietSdk.forEachPage("/products", {}, { maxPages: 1, onPage: () => {} });
console.log("maxPages=1", onePage);

const all = await kiotvietSdk.forEachPage("/products", {}, { maxPages: 100, onPage: () => {} });
console.log("maxPages=100", all);
