#!/usr/bin/env node
/**
 * Read-only safety check for the live ERP. Changes nothing.
 *
 *   node --env-file=.env scripts/check-production.mjs
 *
 * FAIL = fix before going live. WARN = worth fixing. Exit code 1 if anything FAILs.
 */
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const DEMO_PASSWORDS = ["admin123", "staff123", "promoter123", "supervisor123", "password", "123456"];
const PLACEHOLDER_SECRETS = [
  "bentop-erp-production-secret-change-me",
  "generate-a-secret-with-openssl-rand-base64-32",
  "change-me",
  "secret",
];
const DEMO_DB_PASSWORDS = ["bentop_secret", "postgres", "password", ""];
const DEMO_PRODUCT_PREFIX = /^BT-(TS|PN|JK|AC|DR)-00[1-4]$/;
const DEMO_EMAILS = [
  "admin@bentop.com",
  "siti@bentop.com",
  "james@bentop.com",
  "mei@bentop.com",
  "viewer@bentop.com",
  "promoter@bentop.com",
  "supervisor@bentop.com",
];

const results = [];
const report = (level, check, detail) => results.push({ level, check, detail });

// ─── Settings in .env ──────────────────────────────────────────
const secret = process.env.AUTH_SECRET ?? "";
if (!secret) report("FAIL", "AUTH_SECRET", "not set");
else if (PLACEHOLDER_SECRETS.includes(secret) || /change[-_ ]?me/i.test(secret)) report("FAIL", "AUTH_SECRET", "is a placeholder");
else if (secret.length < 32) report("FAIL", "AUTH_SECRET", `only ${secret.length} characters; use openssl rand -base64 32`);
else report("OK", "AUTH_SECRET", "set, not a placeholder");

const authUrl = process.env.AUTH_URL ?? "";
if (!authUrl.startsWith("https://")) report("FAIL", "AUTH_URL", `should be the public https address, is "${authUrl || "(not set)"}"`);
else report("OK", "AUTH_URL", authUrl);

let dbPassword = null;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  dbPassword = decodeURIComponent(url.password);
  if (DEMO_DB_PASSWORDS.includes(dbPassword)) report("FAIL", "Database password", "is the default from the docs");
  else if (dbPassword.length < 16) report("WARN", "Database password", `only ${dbPassword.length} characters`);
  else report("OK", "Database password", "not a default");
} catch {
  report("FAIL", "DATABASE_URL", "missing or not a valid URL");
}

if (process.env.ALLOW_DEMO_SEED === "true") report("FAIL", "ALLOW_DEMO_SEED", "is true; remove it so demo data can't be loaded");

if (process.env.OAUTH_ALLOWED_REDIRECT_HOSTS && /localhost|127\.0\.0\.1/.test(process.env.OAUTH_ALLOWED_REDIRECT_HOSTS)) {
  report("WARN", "OAUTH_ALLOWED_REDIRECT_HOSTS", "includes localhost (testing only)");
}
report(process.env.OPENAI_API_KEY ? "OK" : "INFO", "OPENAI_API_KEY", process.env.OPENAI_API_KEY ? "set (Ask AI assistant on)" : "not set (Ask AI assistant stays off)");

// ─── Database port reachable from the network? ────────────────
const container = process.env.DB_CONTAINER || "bentop-erp-db-1";
try {
  const out = execFileSync("docker", ["port", container, "5432"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const exposed = out.split("\n").filter((l) => /^(0\.0\.0\.0|\[::\]|::):/.test(l.trim()));
  if (exposed.length) report("FAIL", "Database port", `open to the network (${exposed.join(", ")}); bind to 127.0.0.1`);
  else report("OK", "Database port", out.replace(/\n/g, ", ") || "not published");
} catch {
  report("SKIP", "Database port", `could not ask Docker about ${container}`);
}

// ─── Accounts and data ─────────────────────────────────────────
const prisma = new PrismaClient();
try {
  const users = await prisma.user.findMany({ where: { isActive: true }, select: { email: true, role: true, passwordHash: true } });
  const weak = [];
  for (const u of users) {
    for (const pw of DEMO_PASSWORDS) {
      if (await bcrypt.compare(pw, u.passwordHash)) {
        weak.push(`${u.email} (${u.role})`);
        break;
      }
    }
  }
  if (weak.length) report("FAIL", "Weak/demo passwords", `${weak.length} active account(s): ${weak.join(", ")}`);
  else report("OK", "Weak/demo passwords", `none among ${users.length} active accounts`);

  const demoUsers = users.filter((u) => DEMO_EMAILS.includes(u.email.toLowerCase())).map((u) => u.email);
  if (demoUsers.length) report("WARN", "Demo accounts", `still active: ${demoUsers.join(", ")}. Rename to real people or deactivate.`);
  else report("OK", "Demo accounts", "none active");

  const products = await prisma.product.findMany({ select: { skuPrefix: true } });
  const demoProducts = products.filter((p) => DEMO_PRODUCT_PREFIX.test(p.skuPrefix)).length;
  if (demoProducts) report("WARN", "Demo data", `${demoProducts} sample products (BT-TS-001 ...). Review with: node --env-file=.env scripts/cleanup-demo-data.mjs`);
  else report("OK", "Demo data", "no sample products found");

  const aiUsers = await prisma.user.count({ where: { aiAccess: true, isActive: true } });
  report("INFO", "AI access", `${aiUsers} active account(s) have AI access switched on`);
} catch (error) {
  report("FAIL", "Database", `could not read: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
} finally {
  await prisma.$disconnect();
}

const width = Math.max(...results.map((r) => r.check.length));
for (const r of results) console.log(`${r.level.padEnd(4)}  ${r.check.padEnd(width)}  ${r.detail}`);
const failed = results.filter((r) => r.level === "FAIL").length;
const warned = results.filter((r) => r.level === "WARN").length;
console.log(`\n${failed} to fix, ${warned} warning(s).`);
process.exit(failed ? 1 : 0);
