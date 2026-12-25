import pg from "pg";
import { loadGraph } from "../lib/graphQuery.js";

let pool: pg.Pool | undefined;

export default async function handler(_req: unknown, res: any) {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  // Previews share production's database; answering 503 makes them show their own snapshot.
  if (!url || process.env.VERCEL_ENV === "preview") {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: url ? "preview deployments use their own snapshot" : "DATABASE_URL not configured" });
    return;
  }
  pool ??= new pg.Pool({
    connectionString: url.replace(/sslmode=(require|prefer|verify-ca)\b/, "sslmode=verify-full"),
    max: 2, connectionTimeoutMillis: 6000, query_timeout: 6000,
  });
  try {
    const graph = await loadGraph(pool);
    // The data only changes with a deployment, and each deployment starts with an empty cache.
    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800");
    res.status(200).json(graph);
  } catch (err) {
    // Log the message only: never the connection string.
    console.error("graph query failed:", (err as Error).message?.replace(/postgres(ql)?:\/\/\S+/g, "<redacted>"));
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: "database query failed" });
  }
}
