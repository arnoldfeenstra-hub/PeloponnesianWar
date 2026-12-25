// npm test. Expected answers are worked out here from the raw snapshot, not by the code under test.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { course, project, unpack, type XY } from "../src/geo.ts";
import { dateLine, Model, nameOf, type Graph, type PathOptions } from "../src/data.ts";

const raw: Graph = JSON.parse(fs.readFileSync(new URL("../public/graph.json", import.meta.url), "utf8"));
const model = new Model(structuredClone(raw));
const type = new Map(raw.nodes.map((n) => [n.id, n.type]));
const people = raw.nodes.filter((n) => n.type === "person").map((n) => n.id);

/** Distance by plain breadth-first search over the raw edge list. */
function distance(from: string, to: string, o: PathOptions): number | null {
  const near = new Map<string, Set<string>>();
  for (const e of raw.edges) {
    if (e.type === "allegiance" && !o.viaPolities) continue;
    if (e.type === "mentions" && o.strongOnly) continue;
    for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) near.set(a, (near.get(a) ?? new Set()).add(b));
  }
  let ring = new Set([from]), seen = new Set(ring);
  for (let d = 0; ring.size; d++) {
    if (ring.has(to)) return d;
    ring = new Set([...ring].flatMap((x) => (x !== from && type.get(x) === "polity" && !o.viaPolities ? [] : [...(near.get(x) ?? [])])).filter((x) => !seen.has(x)));
    ring.forEach((x) => seen.add(x));
  }
  return null;
}

for (const o of [{}, { viaPolities: true }, { strongOnly: true }, { viaPolities: true, strongOnly: true }] as PathOptions[]) {
  test(`shortest paths are shortest and real: ${JSON.stringify(o)}`, () => {
    let checked = 0;
    for (let i = 0; i < people.length; i += 3) for (let j = i + 1; j < people.length; j += 5) {
      const [a, b] = [model.byId.get(people[i])!, model.byId.get(people[j])!];
      const paths = model.shortestPaths(a, b, o);
      const want = distance(a.id, b.id, o);
      assert.equal(paths.length ? paths[0].length - 1 : null, want, `${a.id} -> ${b.id}`);
      for (const p of paths) {
        assert.equal(p.length - 1, want);
        assert.ok(p[0] === a && p[p.length - 1] === b);
        assert.equal(new Set(p).size, p.length);
        for (let k = 1; k < p.length; k++) assert.ok(raw.edges.some((e) => (e.source === p[k - 1].id && e.target === p[k].id) || (e.target === p[k - 1].id && e.source === p[k].id)));
        if (!o.viaPolities) assert.ok(p.slice(1, -1).every((n) => n.type !== "polity"));
      }
      checked++;
    }
    assert.ok(checked > 400, `${checked} pairs`);
  });
}

test("a figure is not a route to themselves", () => {
  const n = model.byId.get("pericles")!;
  assert.deepEqual(model.shortestPaths(n, n), []);
});

test("nothing is dated before Wikipedia documents it", () => {
  for (const n of model.nodes) if (n.type === "person" && n.birth != null) assert.equal(n.appear, n.birth, n.id);
  const brasidas = model.byId.get("brasidas")!; // no known birth: enters with his first command
  assert.equal(brasidas.birth, undefined);
  assert.equal(brasidas.appear, Math.min(...raw.edges.filter((e) => e.source === "brasidas" && e.type === "commanded").map((e) => raw.nodes.find((n) => n.id === e.target)!.start!)));
});

test("dates and names read as on Wikipedia", () => {
  const at = (id: string) => model.byId.get(id)!;
  assert.equal(dateLine(at("agesilaus-ii")), "445/4 – 360/59 BC");
  assert.equal(dateLine(at("pharnabazus-ii")), "ruled 413 – 374 BC");
  assert.equal(dateLine(at("battle-of-abydos")), "November 411 BC");
  assert.equal(dateLine(at("the-knights")), "424 BC");
  assert.equal(dateLine(at("endius")), "");
  assert.equal(nameOf(at("corfu")), "Corcyra");
});

test("search finds a city by either name, ignores accents, and ranks names over descriptions", () => {
  const top = (q: string) => model.search(q)[0]?.id;
  assert.equal(top("corcyra"), "corfu");
  assert.equal(top("corfu"), "corfu");
  assert.equal(top("athens"), "classical-athens");
  assert.equal(top("ALCÍBIADES"), "alcibiades");
  assert.equal(top("zzz"), undefined);
});

// ---------------------------------------------------------------- the map
const ground = JSON.parse(fs.readFileSync(new URL("../public/map/land.json", import.meta.url), "utf8"));
const rings: XY[][] = ground.land.map((r: number[]) => unpack(r, ground.q).map(project));
const onLand = ([x, y]: XY) => {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
  return inside;
};

test("the ground is where it should be", () => {
  for (const [name, at, land] of [["Sparta", [22.4236, 37.0819], true], ["Olympus", [22.35, 40.085], true], ["Syracuse’s hinterland", [15.1, 37.1], true],
    ["mid-Aegean", [25.1, 38.75], false], ["Ionian Sea", [18.6, 38.1], false]] as [string, XY, boolean][])
    assert.equal(onLand(project(at)), land, name);
});

test("fleets keep to the water", () => {
  let sea = 0;
  for (const r of raw.map.routes.filter((x) => x.by === "sea")) {
    const ends = r.stops.map((s) => project(r.path[s.i])); // a city's own coordinates lie ashore
    const dry = course(r.path).filter((p) => onLand(p) && !ends.some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) < (/Sparta/.test(r.stops[0].name) ? 40 : 14)));
    assert.deepEqual(dry, [], r.id);
    sea++;
  }
  assert.ok(sea > 15);
});

test("the map only places what the graph holds", () => {
  const ids = new Set(raw.nodes.map((n) => n.id));
  for (const e of raw.map.events) assert.ok(ids.has(e.id), e.id);
  for (const r of raw.map.routes) {
    assert.ok(ids.has((r.event ?? r.node)!), r.id);
    assert.ok(r.quotes.length > 0 && r.stops.length > 0, r.id);
  }
  // spot checks against the infoboxes
  const force = (id: string) => raw.map.events.find((e) => e.id === id)!.sides!.map((s) => [s.side, s.count?.lo]);
  assert.deepEqual(force("battle-of-arginusae"), [["sparta", 120], ["athens", 155]]);
  assert.deepEqual(force("battle-of-abydos"), [["athens", 92], ["sparta", 97]]);
  assert.deepEqual(force("battle-of-tanagra-426-bc"), [["athens", 2000], ["sparta", undefined]]);
});
