// The database connection string, from the environment or .env.local. Never log it.
import fs from "node:fs";

const KEYS = ["DATABASE_URL", "POSTGRES_URL"];

export function connectionString() {
  let url = KEYS.map((k) => process.env[k]).find(Boolean);
  if (!url && fs.existsSync(".env.local")) {
    const vars = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => /^\s*\w+\s*=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^(['"])(.*)\1$/, "$2")]));
    url = KEYS.map((k) => vars[k]).find(Boolean);
  }
  // Neon's string says sslmode=require; ask for full certificate verification explicitly.
  return url?.replace(/sslmode=(require|prefer|verify-ca)\b/, "sslmode=verify-full");
}

/** Preview builds carry production's credentials; they must neither write to it nor show its data. */
export const isPreview = Boolean(process.env.VERCEL_ENV) && process.env.VERCEL_ENV !== "production";

export const redact = (err) => String(err?.message ?? err).replace(/postgres(ql)?:\/\/\S+/g, "<redacted>");
