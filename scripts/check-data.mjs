// Fails the build when the dataset claims something that cannot be right.
// Runs before seeding, so a bad parse never reaches Neon.   npm run check:data
import fs from "node:fs";

const g = JSON.parse(fs.readFileSync("data/graph.raw.json", "utf8"));
const art = fs.existsSync("data/artwork.json") ? JSON.parse(fs.readFileSync("data/artwork.json", "utf8")) : [];
const N = new Map(g.nodes.map((n) => [n.id, n]));
const problems = [];
const bad = (id, msg) => problems.push(`${id}: ${msg}`);
const has = (v) => v !== null && v !== undefined;

if (N.size !== g.nodes.length) bad("nodes", "duplicate ids");
if (g.war.start !== -431 || g.war.end !== -404) bad("war", `dated ${g.war.start}..${g.war.end}`);
for (const p of g.war.phases) {
  if (!(p.start <= p.end && p.start >= g.war.start && p.end <= g.war.end)) bad(p.name, "phase outside the war");
  if (!p.src) bad(p.name, "phase without a source");
}

const linked = new Set();
for (const e of g.edges) {
  const s = N.get(e.source), t = N.get(e.target);
  if (!s || !t) { bad(`${e.source} -> ${e.target}`, "edge to a missing node"); continue; }
  linked.add(s.id).add(t.id);
  if (!e.evidence || !e.evidence_url) bad(`${s.id} -> ${t.id}`, `${e.type} without evidence`);
  if (e.type === "commanded") {
    if (s.type !== "person" || t.type !== "event") bad(`${s.id} -> ${t.id}`, "commanded is person -> event");
    if (has(s.death) && !s.death_approx && t.start > s.death) bad(s.id, `commanded at ${t.id} after dying`);
    if (has(s.birth) && !s.birth_approx && (t.end ?? t.start) < s.birth + 15) bad(s.id, `commanded at ${t.id} aged under 15`);
  }
  if (e.type === "fought" && (s.type !== "polity" || t.type !== "event")) bad(`${s.id} -> ${t.id}`, "fought is polity -> event");
  if (e.type === "wrote") {
    if (s.type !== "person" || t.type !== "work") bad(`${s.id} -> ${t.id}`, "wrote is person -> work");
    // posthumous premieres (Bacchae, Oedipus at Colonus) come within a few years
    if (has(t.start) && ((has(s.birth) && t.start < s.birth + 15) || (has(s.death) && t.start > s.death + 5)))
      bad(t.id, `dated ${-t.start} BC, outside ${s.title}'s life`);
  }
}

for (const n of g.nodes) {
  if (!linked.has(n.id)) bad(n.id, "no connections");
  if (!n.bio) bad(n.id, "no text");
  if (!n.revid || !/^https:\/\/en\.wikipedia\.org\/wiki\//.test(n.url)) bad(n.id, "no Wikipedia revision");
  for (const k of ["bio", "story", "result", "location", "dyk"])
    if (/\{\{|\}\}|\[\[|\]\]|<ref|\(\s*;|\(\s*\)|pronunciation:\)/.test(n[k] ?? "")) bad(n.id, `markup left in ${k}`);
  if (n.type === "person") {
    if (/\b(ship|vessel|trireme|hegemony|domination|personal name)\b/i.test(n.desc ?? "")) bad(n.id, `not a person: ${n.desc}`);
    for (const k of ["birth", "death", "active_start", "active_end"])
      if (has(n[k]) && (n[k] < -520 || n[k] > -330)) bad(n.id, `${k} ${n[k]}`);
    if (has(n.birth) && has(n.death) && !(n.death > n.birth && n.death - n.birth <= 110)) bad(n.id, `lifespan ${n.birth}..${n.death}`);
    if (n.birth === g.war.start && n.death === g.war.end) bad(n.id, "the war's dates given as a lifespan");
    if ((has(n.birth) || has(n.death)) && !n.dates) bad(n.id, "years without Wikipedia's wording");
  }
  if (n.type === "event" && !(n.start >= -446 && n.end <= -398 && n.start <= n.end)) bad(n.id, `event dated ${n.start}..${n.end}`);
  if (n.type === "work") {
    if (!n.date_src) bad(n.id, "date without its source sentence");
    if (has(n.start) && !(n.date_src ?? "").includes(String(-n.start))) bad(n.id, `source sentence does not say ${-n.start}`);
  }
  if (n.img) {
    if (!/public domain|^pd|cc0/i.test(n.img.license)) bad(n.id, `image licence ${n.img.license}`);
    for (const u of [n.img.url, n.img.thumb]) if (u?.startsWith("/") && !fs.existsSync("public" + u)) bad(n.id, `missing file ${u}`);
  }
}
for (const a of art) {
  if (!N.has(a.node_id)) console.warn(`note: artwork for ${a.node_id}, which is not in the graph (ignored)`);
  else if (!fs.existsSync("public" + a.url)) bad(a.node_id, `missing artwork file ${a.url}`);
}

// ---------------------------------------------------------------- the map
const map = JSON.parse(fs.readFileSync("data/map.raw.json", "utf8"));
const P = new Map(map.places.map((p) => [p.id, p]));
const onMap = ([lon, lat]) => lon > 11 && lon < 31 && lat > 34 && lat < 42.5;
for (const p of map.places) {
  if (!onMap(p.at)) bad(p.id, `placed at ${p.at}`);
  if (!p.revid || !p.url.startsWith("https://en.wikipedia.org/wiki/")) bad(p.id, "place without its article");
  if (p.node && !N.has(p.node)) bad(p.id, "place of a node that is not in the graph");
}
for (const e of map.events) {
  const n = N.get(e.id);
  if (n?.type !== "event") { bad(e.id, "on the map but not an event"); continue; }
  if (!onMap(e.at)) bad(e.id, `placed at ${e.at}`);
  if (e.placed && String(P.get(e.placed)?.at) !== String(e.at)) bad(e.id, `not where ${e.placed} is`);
  for (const s of e.sides ?? []) {
    if (!s.names.length) bad(e.id, "a side without a name");
    for (const l of [...s.strength, ...s.losses]) if (/\{\{|\}\}|\[\[|\]\]|\||<|@@/.test(l.t)) bad(e.id, `markup left in “${l.t}”`);
    const text = s.strength.map((l) => l.t).join("; ").replaceAll(",", "");
    for (const v of s.count?.parts ?? (s.count ? [s.count.lo] : [])) if (!text.includes(String(v))) bad(e.id, `${v} is not in “${text}”`);
  }
  if (e.won && !/victory/i.test(n.result)) bad(e.id, `a winner, but the result reads “${n.result}”`);
}
for (const r of map.routes) {
  if (!N.has(r.event ?? r.node)) bad(r.id, "movement of nobody");
  if (!r.quotes.length || r.quotes.some((q) => !N.has(q.node) || !q.text)) bad(r.id, "movement without a source sentence");
  if (!r.path.every(onMap) || r.stops.some((s) => s.i >= r.path.length)) bad(r.id, "path off the map");
}

if (problems.length) {
  console.error(`check-data: ${problems.length} problem(s)\n  ` + problems.join("\n  "));
  process.exit(1);
}
console.log(`check-data: ok (${g.nodes.length} nodes, ${g.edges.length} edges, ${art.length} artworks; ${map.places.length} places, ${map.events.length} events and ${map.routes.length} movements on the map)`);
