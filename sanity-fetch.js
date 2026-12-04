// Pulls the Work projects from Sanity (studio-ravichandhran.in) into src/sanity.json, which the site is built from.
// Runs before every build. Only PUBLISHED documents are read. If Sanity can't be reached, the last fetched content is
// kept; if nothing has ever been published, the site falls back to its placeholder projects (PROJECTS in app.jsx).
// A private dataset needs a read token: SANITY_READ_TOKEN=... npm run build
const fs = require("fs");
const OUT = "src/sanity.json";
const PROJECT_ID = "twr5e2xx", DATASET = "production", API = "v2024-01-01";

const img = `asset->{url, "w": metadata.dimensions.width, "h": metadata.dimensions.height}`;
const fields = `title, layout, "slug": slug.current, client, headline, disciplines, services, year, summary,
  "cover": cover{alt, ${img}}, "photos": photos[]{alt, ${img}},
  "body": body[]{_type, _key, size, caption, heading, quote, by, columns, label, url, loop, title, credits[]{role, name},
    "text": body[]{listItem, "t": pt::text(@)}, "fileUrl": file.asset->url,
    "image": image{alt, ${img}}, "images": images[]{alt, ${img}}, "poster": poster{alt, ${img}}}`;
// the Work row document sets the order; without one, every published project, oldest first
const query = `{
  "row": *[_id == "work"][0].projects[]->{${fields}},
  "all": *[_type == "project" && !(_id in path("drafts.**"))] | order(_createdAt asc){${fields}}
}`;

async function run() {
  const token = process.env.SANITY_READ_TOKEN;
  const host = token ? "api.sanity.io" : "apicdn.sanity.io";   // the CDN can't be used with a token
  const url = `https://${PROJECT_ID}.${host}/${API}/data/query/${DATASET}?query=${encodeURIComponent(query)}&perspective=published`;
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Sanity answered ${res.status}`);
  const { result } = await res.json();
  const list = (result.row && result.row.filter(Boolean).length ? result.row : result.all).filter((p) => p && p.slug && p.cover && p.cover.asset);
  fs.writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), projects: list.length ? list : null }, (k, v) => (v === null && k !== "projects" ? undefined : v), 1));
  console.log(list.length ? `sanity: ${list.length} published project(s) → ${OUT}` : "sanity: nothing published yet, using the placeholder projects");
}

run().catch((e) => {
  if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, JSON.stringify({ projects: null }));
  console.warn(`sanity: couldn't fetch (${e.message}); keeping the last content in ${OUT}`);
});
