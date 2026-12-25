// Snapshot the database into public/graph.json: the fallback when /api/graph is
// slow or down, and the data preview deployments show.
import fs from "node:fs";
import pg from "pg";
import { loadGraph } from "../lib/graphQuery.ts";
import { connectionString, isPreview, redact } from "./dsn.mjs";

const url = connectionString();
if (isPreview || !url) {
  console.log(`export: ${isPreview ? "preview build" : "DATABASE_URL not set"}, keeping the committed public/graph.json`);
  process.exit(0);
}
const pool = new pg.Pool({ connectionString: url });
try {
  const g = await loadGraph(pool);
  fs.mkdirSync("public", { recursive: true });
  fs.writeFileSync("public/graph.json", JSON.stringify(g));
  console.log(`export: wrote public/graph.json from Postgres (${g.nodes.length} nodes, ${g.edges.length} edges)`);
} catch (err) {
  console.error("export failed:", redact(err));
  process.exitCode = 1;
} finally {
  await pool.end();
}
