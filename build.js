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
