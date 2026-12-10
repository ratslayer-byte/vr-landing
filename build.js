// Inlines the bundle and fonts into dist/index.html. Images stay as files in dist/img.
const fs = require("fs");
const f = (pkg, file) => fs.readFileSync(`node_modules/@fontsource/${pkg}/files/${file}`).toString("base64");
const face = (fam, w, b) => `@font-face{font-family:"${fam}";font-weight:${w};font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${b}) format("woff2")}`;
const fonts = [
  face("Inter Tight", 500, f("inter-tight", "inter-tight-latin-500-normal.woff2")),
  face("Inter Tight", 700, f("inter-tight", "inter-tight-latin-700-normal.woff2")),
].join("\n");
const b = fs.readFileSync("dist/bundle.js", "utf8").replace(/<\/script/gi, "<\\/script");
const t = fs.readFileSync("template.html", "utf8");
fs.writeFileSync("dist/index.html", t.replace("/*FONTS*/", () => fonts).replace("/*BUNDLE*/", () => b));
console.log("built dist/index.html");
// Cursair's interactive story (a code-only Work project): a static page the project page embeds at /cursair/
fs.cpSync("cursair", "dist/cursair", { recursive: true });
// local preview (`serve -s`): no clean-URL redirect, or /cursair/index.html becomes /cursair/index and gets the site
fs.writeFileSync("dist/serve.json", JSON.stringify({ cleanUrls: false }));
console.log("copied cursair/");
// Match the Mood's live prototype, embedded the same way
fs.cpSync("match-the-mood", "dist/match-the-mood", { recursive: true });
console.log("copied match-the-mood/");
// SEO: favicon, social image, robots.txt and a sitemap of the home page plus every project page
for (const f of fs.readdirSync("seo")) fs.copyFileSync(`seo/${f}`, `dist/${f}`);
{
  const SITE = "https://www.ravichandhran.in";
  let slugs = ["match-the-mood", "cursair"];
  try { slugs = slugs.concat(JSON.parse(fs.readFileSync("src/sanity.json", "utf8")).projects.map((p) => p.slug).filter(Boolean)); } catch {}
  const urls = ["/", ...[...new Set(slugs)].map((s) => `/work/${s}`)];
  fs.writeFileSync("dist/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${SITE}${u}</loc></url>`).join("\n")}\n</urlset>\n`);
  console.log(`wrote sitemap.xml (${urls.length} pages)`);
}
