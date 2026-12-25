// End-to-end QA in a real browser: what a visitor does, checked against the raw data.
//   npm run qa                                  local preview (npm run build && npm run preview)
//   BASE_URL=https://… npm run qa               a deployment
// Screenshots go to qa/screenshots, results to qa/results.json.
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = (process.env.BASE_URL || "http://localhost:4173").replace(/\/$/, "");
const REMOTE = !/localhost|127\.0\.0\.1/.test(BASE);
const OUT = new URL("./screenshots/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch();
const errors = [];
const cache = new Map();

/** The browser's own route out of the QA sandbox is unreliable, so for a deployment every
 *  request is answered with the live response fetched from Node: same bytes, steadier path. */
async function relay(route) {
  const url = route.request().url();
  if (!cache.has(url)) cache.set(url, fetch(url).then(async (r) => ({
    status: r.status,
    headers: Object.fromEntries([...r.headers].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding)$/.test(k))),
    body: Buffer.from(await r.arrayBuffer()),
  })));
  try { await route.fulfill(await cache.get(url)); } catch { cache.delete(url); await route.abort().catch(() => {}); }
}

async function open(hash = "", { intro = false, api, ready = true, ...opts } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...opts });
  page.on("pageerror", (e) => errors.push(`${hash}: ${e.message}`));
  if (REMOTE) await page.route("**/*", relay);
  else await page.route(/fonts\.(googleapis|gstatic)\.com/, relay);
  if (api) await page.route("**/api/graph", api);
  if (!intro) await page.addInitScript(() => { try { localStorage.setItem("intro", "1"); } catch { /* fine */ } });
  await page.goto(`${BASE}/${hash}`, { waitUntil: "domcontentloaded" });
  if (ready) await page.waitForFunction(() => document.body.classList.contains("ready"), null, { timeout: 30000 });
  return page;
}
const rest = (page, ms = 1500) => page.waitForTimeout(ms);
const shot = (page, name) => page.screenshot({ path: `${OUT}${name}.png` });

/** Frames per second while something is going on. */
const fps = (page, act, ms = 1500) => page.evaluate(async ([act, ms]) => {
  const g = __app.graph, c = g.canvas, r = c.getBoundingClientRect(), gaps = [];
  let last = performance.now(), on = true;
  const tick = (t) => { gaps.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const t0 = performance.now();
  if (act === "drag") g.sim.alpha(0.5).alphaTarget(0.2).restart();
  while (performance.now() - t0 < ms) {
    if (act === "zoom") c.dispatchEvent(new WheelEvent("wheel", { deltaY: Math.sin((performance.now() - t0) / 250) * 40, clientX: r.width / 2, clientY: r.height / 2, bubbles: true }));
    await new Promise((f) => setTimeout(f, 30));
  }
  on = false;
  if (act === "drag") g.sim.alphaTarget(0);
  gaps.shift();
  return Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
}, [act, ms]);

/** Focused nodes that lie outside the part of the canvas the card or path panel leaves free. */
const offscreen = (page) => page.evaluate(() => {
  const g = __app.graph, wide = innerWidth > 760, open = document.body.classList.contains("panel-open"), path = document.body.dataset.view === "path";
  const x0 = path && wide ? 400 : 0, x1 = g.w - (open && wide ? 400 : 0), y1 = g.h * (!wide && open ? 0.38 : !wide && path ? 0.45 : 1);
  return [...g.focus].filter((n) => { const [x, y] = g.t.apply([n.x, n.y]); return x < x0 || x > x1 || y < 0 || y > y1; }).map((n) => n.id);
});
const at = (page, id) => page.evaluate((id) => __app.graph.screenPos(__app.model.byId.get(id)), id);
const focused = (page) => page.evaluate(() => [...__app.graph.focus ?? []].map((n) => n.id));

// The data as served, for working out expected answers without the app's own code.
const { data, source } = await (async () => {
  const live = await fetch(`${BASE}/api/graph`).catch(() => null);
  if (live?.ok && /json/.test(live.headers.get("content-type") ?? "")) return { data: await live.json(), source: "database" };
  return { data: await (await fetch(`${BASE}/graph.json`)).json(), source: "snapshot" };
})();
const node = new Map(data.nodes.map((n) => [n.id, n]));
const near = (id) => new Set(data.edges.flatMap((e) => (e.source === id ? [e.target] : e.target === id ? [e.source] : [])));
const linked = (a, b) => near(a).has(b);

// ---------------------------------------------------------------- one at a time: speed
{
  const t0 = Date.now();
  const page = await open("", { deviceScaleFactor: 2 });
  const ms = Date.now() - t0;
  const got = await page.evaluate(() => ({ n: __app.model.nodes.length, source: __app.source }));
  check("the whole dataset loads", got.n === data.nodes.length && got.source === source, `${got.n} nodes from the ${got.source}, ready in ${ms} ms`);
  await rest(page, 1800);
  await shot(page, "02-graph");
  const [zoom, drag] = [await fps(page, "zoom"), await fps(page, "drag")];
  check("zooming and moving nodes are smooth", zoom >= 45 && drag >= 45, `${zoom} and ${drag} fps`);
  await page.close();
  const p = await open("#path/aristophanes/lysander", { deviceScaleFactor: 2 });
  const f = await fps(p, "watch", 2000);
  check("tracing a route is smooth", f >= 45, `${f} fps`);
  await p.close();
}

// ---------------------------------------------------------------- the rest side by side
const groups = {
  async graph() {
    const page = await open("#graph/demosthenes-general");
    await rest(page);
    check("a shared link opens with every connection in view", !(await offscreen(page)).length, (await offscreen(page)).join(", ") || "none cut off");
    const again = await open("#graph/demosthenes-general");
    await rest(again);
    const where = (p) => p.evaluate(() => __app.model.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]).join());
    check("the map is the same on every visit", (await where(page)) === (await where(again)));
    await again.close();
    const off = await page.evaluate(() => __app.model.nodes.filter((n) => n.type === "event" && n.start != null).map((n) => Math.abs((n.y / 760 + 0.5) * 45 - 440 - n.start)).sort((a, b) => a - b));
    check("events sit by their year line", off[off.length >> 1] < 1 && off.at(-1) < 4, `median ${off[off.length >> 1].toFixed(1)} years off, at most ${off.at(-1).toFixed(1)}`);

    await page.fill("#search", "brasid");
    await rest(page, 150);
    await shot(page, "03-search");
    await page.keyboard.press("Enter");
    await rest(page);
    check("search flies to a node and opens its card", page.url().endsWith("#graph/brasidas") && (await page.textContent("#panel h2")) === "Brasidas" && !(await offscreen(page)).length);
    await shot(page, "04-focus-brasidas");

    const before = await focused(page);
    const [x, y] = await at(page, "cleon");
    await page.mouse.move(x, y);
    await rest(page, 300);
    check("hovering shows a card", (await page.textContent("#hovercard.on .hc-title").catch(() => "")) === "Cleon");
    await shot(page, "05-hover");
    await page.mouse.dblclick(x, y);
    await rest(page);
    const after = new Set(await focused(page)), want = new Set([...before, "cleon", ...near("cleon")]);
    check("double-click adds a node’s connections to the view", after.size === want.size && [...want].every((i) => after.has(i)), `${before.length} + Cleon’s = ${want.size}, shown ${after.size}`);
    await shot(page, "06-expanded");

    await page.evaluate(() => { location.hash = "#graph"; });
    await rest(page, 300);
    await page.evaluate(() => { const s = document.querySelector("#year"); s.value = "-430"; s.dispatchEvent(new Event("input")); });
    await rest(page, 800);
    const shown = await page.evaluate(() => __app.model.nodes.filter((n) => __app.graph.isVisible(n)).map((n) => n.id));
    check("“as of 430 BC” hides what came later", shown.length > 40 && shown.every((i) => !(node.get(i).start > -430) && !(node.get(i).birth > -430)), `${shown.length} of ${data.nodes.length} shown`);
    await shot(page, "08-graph-430bc");
    await page.fill("#search", "aegospotami");
    await page.keyboard.press("Enter");
    await rest(page, 400);
    check("a search result is never left hidden by the year", await page.evaluate(() => __app.selected?.id === "battle-of-aegospotami" && __app.graph.isVisible(__app.selected)));

    const walk = [];
    for (let i = 0; i < 5; i++) {
      walk.push(await page.evaluate(() => __app.selected.id));
      await page.click("#wander");
      await rest(page, 350);
    }
    walk.push(await page.evaluate(() => __app.selected.id));
    check("Wander only follows documented links", walk.every((id, i) => !i || linked(walk[i - 1], id)), walk.join(" → "));
    await page.close();
  },

  async route() {
    const page = await open("#path");
    // expected distance, by breadth-first search over the served edges
    const hops = (a, b) => {
      const ok = data.edges.filter((e) => e.type !== "allegiance");
      let ring = new Set([a]); const seen = new Set(ring);
      for (let d = 0; ring.size; d++) {
        if (ring.has(b)) return d;
        const next = new Set();
        for (const e of ok) for (const [s, t] of [[e.source, e.target], [e.target, e.source]])
          if (ring.has(s) && !seen.has(t) && (t === b || node.get(t).type !== "polity")) next.add(t);
        next.forEach((x) => seen.add(x));
        ring = next;
      }
      return null;
    };
    await page.fill("#path-to", "lysander");
    await page.keyboard.press("Enter");
    await rest(page, 500);
    check("six degrees can start from the second figure", (await page.inputValue("#path-from")) === "" && (await page.inputValue("#path-to")) === "Lysander" && (await page.textContent("#path-result")).includes("Pick two"));
    for (const [a, b] of [["pericles", "lysander"], ["hermippus", "thorax-of-lacedaemonia"], ["gylon", "epicles-admiral"], ["menon-ii-of-pharsalus", "chrysis-priestess"]]) {
      await page.evaluate((h) => { location.hash = h; }, `#path/${a}/${b}`);
      await rest(page, 300);
      const p = await page.evaluate(() => __app.graph.path?.map((n) => n.id));
      if (hops(a, b) === null) {
        check(`no route ${a} to ${b}, and it says so`, !p && (await page.textContent("#path-result")).includes("No documented chain"));
        continue;
      }
      const said = Number(await page.textContent(".deg .n"));
      check(`shortest route ${a} to ${b}`, p && p[0] === a && p.at(-1) === b && p.every((id, i) => !i || linked(p[i - 1], id)) && said === hops(a, b), `${said}: ${p?.join(" → ")}`);
    }
    await rest(page, 1500);
    check("the route is clear of the panel", !(await offscreen(page)).length);
    await page.mouse.click(1330, 780);
    await rest(page, 200);
    check("clicking empty ground keeps the route", await page.evaluate(() => __app.graph.path?.length > 1 && __app.graph.focus?.size === __app.graph.path.length));
    await rest(page, 7000);
    const idle = await page.evaluate(async () => { const g = __app.graph; let n = 0; const d = g.draw; g.draw = function () { n++; return d.call(this); }; await new Promise((r) => setTimeout(r, 1000)); g.draw = d; return { n, crisp: g.scale === g.dpr }; });
    check("the finished route comes to rest, at full sharpness", idle.n === 0 && idle.crisp, `${idle.n} redraws a second`);
    await shot(page, "07-six-degrees");
    await page.evaluate(() => { location.hash = "#path/cleon/cleon"; });
    await rest(page, 300);
    check("the same figure twice is explained", (await page.textContent("#path-result")).includes("two different"));
    await page.click("#path-random");
    await rest(page, 400);
    check("Surprise me finds a pair", Number(await page.textContent(".deg .n")) >= 2, `${await page.inputValue("#path-from")} to ${await page.inputValue("#path-to")}`);
    await page.close();
  },

  async timeline() {
    const page = await open("#timeline/brasidas");
    await rest(page, 900);
    await shot(page, "09-timeline-brasidas");
    check("the chart fits beside the card", await page.evaluate(() => {
      const right = document.querySelector("#panel").getBoundingClientRect().left;
      return [...document.querySelectorAll(".tl-body text, .tl-head text")].every((t) => { const r = t.getBoundingClientRect(); return r.right <= right + 1 && r.left >= 0; });
    }));
    const lines = await page.evaluate(() => [...document.querySelectorAll(".tl-link")].map((l) => Math.round(__app.timeline.x.invert(+l.getAttribute("x1")))).sort((a, b) => a - b));
    const career = data.edges.filter((e) => e.source === "brasidas" && e.type === "commanded").map((e) => node.get(e.target).start).sort((a, b) => a - b);
    check("career lines are exactly the battles commanded", lines.join() === career.join(), lines.map((y) => `${-y}`).join(", "));
    const box = await (await page.$(".tl-head")).boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + 20, { steps: 8 });
    await page.mouse.up();
    const y = await page.evaluate(() => __app.timeline.year);
    const lives = data.nodes.filter((n) => n.type === "person" && n.birth != null && n.death != null);
    const alive = lives.filter((n) => n.birth <= y && n.death >= y).length;
    const note = await page.textContent(".ro-note");
    check("dragging the axis sets the year and counts only known lives", (await page.textContent(".tl-year")) === `${-y} BC` && note.includes(`${alive} of the ${lives.length} figures`), `${-y} BC: ${note}`);
    await page.focus(".tl-head");
    await page.keyboard.press("ArrowRight");
    check("arrow keys move the year", (await page.evaluate(() => __app.timeline.year)) === y + 1);
    await page.keyboard.press("Escape");
    await page.click(".tl-play");
    await rest(page, 1500);
    const moved = await page.evaluate(() => __app.timeline.year) - y - 1;
    await page.evaluate(() => { location.hash = "#graph"; });
    await rest(page, 200);
    check("Play advances, and stops when you leave", moved >= 2 && await page.evaluate(() => !__app.timeline.playing), `${moved} years in 1.5 s`);
    await page.evaluate(() => { location.hash = "#timeline"; });
    await rest(page, 300);
    await page.evaluate(() => { __app.timeline.scroller.scrollTop = 0; });
    await shot(page, "10-timeline");
    await page.click(".tl-range button[data-r=war]");
    await rest(page, 300);
    await shot(page, "11-timeline-war-years");
    await page.close();
  },

  async access() {
    const page = await open("", { intro: true });
    await rest(page, 1200);
    await shot(page, "01-intro");
    await page.keyboard.press("Escape");
    check("Escape dismisses the introduction", await page.evaluate(() => document.body.classList.contains("intro-done")));
    await page.evaluate(() => { location.hash = "#graph/cleon"; });
    await rest(page, 300);
    await page.click("#panel .close");
    const inert = await page.evaluate(() => document.querySelector("#panel").inert); // at once, before it has slid away
    const gone = await page.waitForFunction(() => getComputedStyle(document.querySelector("#panel")).visibility === "hidden", null, { timeout: 3000 }).catch(() => null);
    check("a closed card is out of reach of the keyboard", inert && gone);
    await page.click("#about-open");
    check("About opens as a dialog that holds the focus", await page.evaluate(() => document.querySelector("#about").open && document.querySelector("#about").contains(document.activeElement)));
    await shot(page, "21-about");
    await page.keyboard.press("Escape");
    check("Escape closes it", await page.evaluate(() => !document.querySelector("#about").open));
    await page.keyboard.press("/");
    await page.keyboard.type("nothing by this name");
    check("a fruitless search says so", (await page.textContent("#search-results")).includes("Nothing here"));
    await page.close();
    const still = await open("#path/pericles/lysander", { reducedMotion: "reduce" });
    await rest(still, 400);
    const n = await still.evaluate(async () => { const g = __app.graph; let n = 0; const d = g.draw; g.draw = function () { n++; return d.call(this); }; await new Promise((r) => setTimeout(r, 700)); return n; });
    check("reduced motion is respected", n === 0 && !(await offscreen(still)).length, `${n} redraws`);
    await still.close();
  },

  async trouble() {
    const down = await open("", { api: (r) => r.fulfill({ status: 500, body: "{}" }) });
    check("if the database fails, the snapshot serves", (await down.evaluate(() => __app.source)) === "snapshot");
    await down.close();
    const t0 = Date.now();
    const slow = await open("", { api: async (r) => { await new Promise((f) => setTimeout(f, 12000)); await r.abort().catch(() => {}); } });
    check("if it hangs, the snapshot takes over", (await slow.evaluate(() => __app.source)) === "snapshot" && Date.now() - t0 < 8000, `${Date.now() - t0} ms`);
    await slow.close();
    const dead = await browser.newPage();
    await dead.route(/api\/graph|graph\.json/, (r) => r.abort());
    if (REMOTE) await dead.route((u) => !/api\/graph|graph\.json/.test(u.href), relay);
    await dead.goto(BASE, { waitUntil: "domcontentloaded" });
    await dead.waitForSelector("#loading button", { timeout: 8000 }).catch(() => {});
    check("if both are gone, it says so and offers a retry", await dead.isVisible("#loading button"));
    await dead.close();
  },

  async phone() {
    const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
    const page = await open("", { ...phone, intro: true });
    await rest(page, 1200);
    await shot(page, "20-mobile-intro");
    await page.tap("#intro-go");
    await rest(page, 1500);
    await shot(page, "13-mobile-graph");
    check("phone: the whole web fits, nothing scrolls sideways", await page.evaluate(() => {
      const g = __app.graph; const out = __app.model.nodes.filter((n) => { const [x, y] = g.t.apply([n.x, n.y]); return x < 0 || x > g.w || y < 0 || y > g.h; }).length;
      return out === 0 && document.documentElement.scrollWidth <= innerWidth;
    }));
    let [x, y] = await at(page, "alcibiades");
    await page.touchscreen.tap(x, y);
    await rest(page, 1600);
    check("phone: a tap opens the card above the visible web", (await page.textContent("#panel h2")) === "Alcibiades" && !(await offscreen(page)).length, (await offscreen(page)).join());
    await shot(page, "14-mobile-panel");
    const before = await focused(page);
    [x, y] = await at(page, "lysander");
    await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y);
    await rest(page, 1200);
    const n = (await focused(page)).length, want = new Set([...before, "lysander", ...near("lysander")]).size;
    check("phone: a double tap expands", n === want, `${before.length} to ${n}`);
    await page.evaluate(() => { location.hash = "#timeline"; });
    await rest(page, 700);
    await shot(page, "15-mobile-timeline");
    check("phone: the timeline’s toolbar is compact and no name is cut off", await page.evaluate(() => document.querySelector(".tl-toolbar").offsetHeight < 100
      && [...document.querySelectorAll(".tl-person text")].every((t) => { const r = t.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })));
    await page.evaluate(() => { location.hash = "#path/aristophanes/gylippus"; });
    await rest(page, 3500);
    await shot(page, "22-mobile-path");
    check("phone: a route is clear of its panel", !(await offscreen(page)).length);
    await page.close();
  },

  async looks() {
    const dark = { colorScheme: "dark", deviceScaleFactor: 2 };
    for (const [hash, name, ms] of [["", "16-dark-graph", 2200], ["#graph/sicilian-expedition", "17-dark-sicilian-expedition", 2000], ["#path/hermippus/thorax-of-lacedaemonia", "18-dark-six-degrees", 4200], ["#timeline/lysander", "19-dark-timeline", 1200]]) {
      const page = await open(hash, dark);
      await rest(page, ms);
      await shot(page, name);
      await page.close();
    }
    const light = await open("#graph/corfu", { deviceScaleFactor: 2 });
    await rest(light, 2000);
    await shot(light, "12-light-corcyra");
    check("city-states go by their ancient name", (await light.textContent("#panel h2")) === "Corcyra" && (await light.textContent("#panel .aka")).includes("Corfu"));
    await light.close();
  },
};
const only = process.argv.slice(2);
await Promise.all(Object.entries(groups).filter(([k]) => !only.length || only.includes(k)).map(async ([k, run]) => {
  try { await run(); } catch (e) { check(`${k}: ran to the end`, false, e.message.split("\n")[0]); }
}));
check("no script errors anywhere", !errors.length, errors.slice(0, 3).join(" | "));
await browser.close();

if (!only.length) fs.writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
