// Tạo cặp khóa VAPID cho nhắc việc (chạy một lần): npm run vapid
import { generateKeyPairSync } from "node:crypto";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" });
const b64u = (b) => Buffer.from(b).toString("base64url");
const x = Buffer.from(jwk.x, "base64url");
const y = Buffer.from(jwk.y, "base64url");
const pub = b64u(Buffer.concat([Buffer.from([4]), x, y]));

console.log("Dán lần lượt các dòng sau vào PowerShell, trong thư mục cloudflare (khóa riêng chỉ hiện ở đây một lần, đừng chia sẻ):\n");
console.log(`$pub  = '${pub}'`);
console.log(`$priv = '${jwk.d}'`);
console.log("$pub  | npx wrangler secret put VAPID_PUBLIC_KEY");
console.log("$priv | npx wrangler secret put VAPID_PRIVATE_KEY");
console.log("\nSau đó chạy: npm run deploy");
