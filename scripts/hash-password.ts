import { hashPassword } from "../src/config.ts";

const password = process.argv[2] || process.env.WEB_PASSWORD;
if (!password) {
  console.error("Usage: tsx scripts/hash-password.ts 'your-password'");
  process.exit(1);
}
console.log(hashPassword(password));
