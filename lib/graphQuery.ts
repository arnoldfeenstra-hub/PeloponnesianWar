// The graph payload, from the database. Used by the Vercel function (api/graph.ts) and
// by scripts/export.ts, which snapshots it to public/graph.json. Fields that are null
// are left out: they are most of a node, and the client treats absent and null alike.
import type { Pool } from "pg";

const compact = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "")) as T;

export async function loadGraph(pool: Pool) {
  const [nodes, edges, meta, places, events, routes] = await Promise.all([
    pool.query(`
      SELECT n.*, row_to_json(i.*) AS img, row_to_json(a.*) AS art
      FROM nodes n
      LEFT JOIN images i ON i.node_id = n.id
      LEFT JOIN artwork a ON a.node_id = n.id
      ORDER BY n.id`),
    pool.query(`SELECT source, target, type, side, flags, weight, evidence FROM edges ORDER BY id`),
    pool.query(`SELECT value FROM meta WHERE key = 'war'`),
    pool.query(`SELECT * FROM places ORDER BY id`),
    pool.query(`SELECT * FROM map_events ORDER BY ord`),
    pool.query(`SELECT * FROM routes ORDER BY ord`),
  ]);
  return {
    war: meta.rows[0]?.value,
    nodes: nodes.rows.map((n) => compact({
      id: n.id, type: n.type, title: n.title, label: n.label, desc: n.short_desc, bio: n.bio,
      story: n.story, story_section: n.story_section, dyk: n.dyk, side: n.side, side_src: n.side_src,
      dates: n.dates, date_src: n.date_src, birth: n.birth, death: n.death,
      birth_approx: n.birth_approx || null, death_approx: n.death_approx || null,
      active_start: n.active_start, active_end: n.active_end,
      start: n.year_start, end: n.year_end, approx: n.year_approx || null,
      result: n.result, location: n.location, url: n.wiki_url, revid: Number(n.wiki_revid),
      img: n.img && compact({
        url: n.img.url, thumb: n.img.thumb, page: n.img.commons_page, license: n.img.license,
        artist: n.img.artist, w: n.img.width, h: n.img.height,
      }),
      art: n.art && { url: n.art.url, model: n.art.model },
    })),
    edges: edges.rows.map((e) => compact({
      source: e.source, target: e.target, type: e.type, side: e.side,
      flags: e.flags, weight: e.weight === 1 ? null : e.weight, evidence: e.evidence,
    })),
    map: {
      places: places.rows.map((p) => compact({
        id: p.id, name: p.name, at: [p.lon, p.lat], node: p.node_id, title: p.title, url: p.wiki_url, revid: Number(p.wiki_revid),
      })),
      events: events.rows.map((e) => compact({ id: e.event_id, kind: e.kind, at: [e.lon, e.lat], placed: e.placed, won: e.won, sides: e.sides })),
      routes: routes.rows.map((r) => compact({
        id: r.id, event: r.event_id, node: r.node_id, after: r.after_id, year: r.year, side: r.side, by: r.travel, who: r.who,
        path: r.path, stops: r.stops, quotes: r.quotes,
      })),
    },
  };
}
