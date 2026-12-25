// npm test. Expected answers are worked out here from the raw snapshot, not by the code under test.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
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
