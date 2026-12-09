// Copies Cursair's story page and phone pad from ../PhoneDraw/public into cursair/ (npm run cursair).
// The story page becomes cursair/index.html; everything else keeps its name and relative paths.
const fs = require("fs");
const src = "../PhoneDraw/public/";
const files = ["ink.js", "pad.html", "protocol.js", "aim.js", "cloud.js", "qr.js", "peerjs.min.js"];
fs.mkdirSync("cursair", { recursive: true });
fs.writeFileSync("cursair/index.html", fs.readFileSync(src + "about.html", "utf8").replace('<script src="ink.js">', '<script src="/cursair/ink.js">'));
for (const f of files) fs.copyFileSync(src + f, "cursair/" + f);
console.log("cursair/: index.html + " + files.join(", "));
