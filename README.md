# The Peloponnesian War: a web of people & events

**Live:** https://peloponnesian-war-fean.vercel.app. It runs on Vercel, and the data lives in the Neon project `peloponnesian-war`.

An explorable knowledge graph of the Peloponnesian War (431–404 BC). It has four views:

- **Graph**: a force-directed web on canvas. Athens pulls left, Sparta right and Persia below; dated nodes settle top to bottom by year.
  - Click a node to focus its neighbourhood; double-click another to add its connections.
  - Hover for a poster card; search (`/`) flies you to any node.
  - "The web as of" replays the war year by year.
- **Map**: the war played battle by battle on a relief map.
  - 38 events stand at Wikipedia's coordinates. Strength cards draw the infobox's numbers as blocks (500 men, 10 ships), and a panel lists forces, losses and victor.
  - 33 arrows show who marched or sailed where. Each rests on a quoted sentence that names the force and its stops; between the stops the course is schematic.
  - Play, step or drag through the years; `#map/alcibiades` picks out one general's battles, `#map/sparta` finds a city.
- **Timeline**: events, works and figures on a scrubbable year axis. A bar covers only the years Wikipedia documents and trails off where no birth or death date is given. Select a figure to see their career.
- **Six degrees**: the shortest documented chain between any two figures. It is animated across the graph, and every hop shows its Wikipedia evidence.

## Data: Wikipedia only

No fact in this project is written by AI. `pipeline/` pulls everything from the Wikipedia and Wikimedia Commons APIs, and caches each response in `pipeline/.cache`.

| Stage | What it does |
|---|---|
| `discover.py` | Takes seeds from Wikipedia's own curation: the *People / Athenians / Spartans of the Peloponnesian War* categories, the *(Naval) battles of the Peloponnesian War* categories, and the war's campaign navbox. |
| `build.py` | Fetches wikitext, leads, talk pages ("Did you know" hooks) and Commons licences. It derives the entities and edges described below. |
| `refine.py` | Runs at the end of `build.py`, or alone with `npm run data:refine`. Dates everything again from the exact revisions the cards cite (`pinned.py`), names cities as the battle infoboxes do (Corcyra, not Corfu), and drops anything that is not a person, or a work without a date. |
| `images.py` | Self-hosts the public-domain / CC0 Commons images, using Commons' standard thumbnail size. |
| `places.py` | Writes `data/map.raw.json` for the map (`npm run data:map`): positions, forces, losses, victors and movements. `campaigns.json` only selects what to show. The script stops if a number is not in the cited infobox, a sentence is not in the cited revision, or a stop is not named in its sentences. |
| `searoute.py` | Used by `places.py`: finds a course over water between two ports, so no fleet crosses land. |
| `basemap.py` | Builds `public/map/` from Natural Earth (public domain): today's coastline and rivers, and the shaded relief. Run it only to change the base map. |
| `artwork.py` | Optional. Generates photorealistic, period-accurate illustrations. The best model is FLUX.1-Krea-dev on Hugging Face (`HF_TOKEN`, served by fal; needs Inference Providers credits). FLUX.1-schnell on Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`) and ChatGPT Image (`OPENAI_API_KEY`) are round-robin fallbacks. The only node-specific text in a prompt is its Wikipedia title and short description; the rest is generic period styling. The app labels the output "AI illustration" with the model that made it. |
| `chatgpt_art.py` | Optional, by hand. `export` writes `data/artwork-prompts.md` (the same prompts, most-connected nodes first). Generate each one in ChatGPT, save it as `007.png` (list number; numbers never change once given) or `<node id>.png`, then run `import <folder>` to crop, resize and record them as "ChatGPT Image". |

What `build.py` derives:

- **Nodes.** Figures are the category members, plus linked figures whose Wikipedia-stated lifespans overlap the war. Events are the categories and navbox, plus linked events dated 446–399 BC. Polities are combatants named in battle infoboxes. Works are plays and histories by included figures, dated 431–399 BC.
- **Edges.** `commanded` and `fought` come from battle infoboxes, including the KIA, captured and executed markers. `wrote` comes from work infoboxes. `allegiance` comes from categories and infoboxes. `mentions` means one article links another in prose, and the linking sentence is kept as evidence.
- **Dates.** `dates.py` reads lives from the opening line, then the infobox, then the short description, and keeps Wikipedia's wording. Reigns and terms of office are stored as activity, never as a lifespan. Works and the phases of the war are dated in `evidence.json`, each with the sentence that says so; the build stops if a sentence is not in the cited revision.

## Storage: Neon Postgres

`db/schema.sql` defines the tables `nodes`, `edges`, `images`, `artwork`, `places`, `map_events`, `routes` and `meta`. Every text row carries its Wikipedia URL and revision id.

```sh
npm run data:fetch            # Wikipedia -> data/graph.raw.json (+ public/img); slow, the API limits requests
npm run data:map              # cited revisions + campaigns.json -> data/map.raw.json
npm run check:data            # consistency checks; a failure stops a deploy
npm run db:sync               # check -> Postgres (DATABASE_URL from env or .env.local) -> public/graph.json
```

The app reads `/api/graph`, a Vercel function that queries Neon through `lib/graphQuery.ts`. If that fails or takes longer than four seconds, it uses the snapshot exported from the same query. The connection string is read from `DATABASE_URL` and is never logged.

## Develop, deploy, QA

```sh
npm install
npm run dev                   # http://localhost:5173
npm run build && npm run preview
npm test                      # date parser, shortest paths, search, map courses (answers worked out independently)
npm run qa                    # Playwright checks + screenshots against the preview
BASE_URL=https://<deployment> npm run qa   # the same against a deployment
git push                      # Vercel builds: typecheck -> check data -> seed Neon -> export snapshot -> vite
                              # (previews never touch Neon; they show their own committed snapshot)
```

## Licences and attribution

- **Text:** Wikipedia contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Attribution is required, so each card links its article and revision.
- **Images:** Wikimedia Commons, public domain / CC0, with the author and file credited on each card.
- **Base map:** [Natural Earth](https://www.naturalearthdata.com/), public domain.
- **Illustrations:** AI-generated (the model is named on each card and in the footer). They are decorative and not historical evidence.
