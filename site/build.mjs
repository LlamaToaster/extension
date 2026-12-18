// Builds site/index.html from site/_src: inlines the script and the extension's
// toaster SVG, so the page works as one file (also in previews that load no
// external scripts). Run: node site/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), "utf8");

const toaster = read("../icons/toaster.svg").replace(/<!--[\s\S]*?-->/g, "").trim();
const script = read("_src/site.js");
let html = read("_src/index.html");

for (const [mark, value] of [["<!--@TOASTER@-->", toaster], ["/*@SCRIPT@*/", script]]) {
  if (!html.includes(mark)) throw new Error(`Missing ${mark} in _src/index.html`);
  html = html.replace(mark, () => value);
}
// A content hash on the stylesheet link, so a browser never keeps an old copy after a rebuild.
const cssHash = createHash("sha1").update(read("assets/site.css")).digest("hex").slice(0, 10);
html = html.replace('href="assets/site.css"', `href="assets/site.css?v=${cssHash}"`);
// Two pages from one source. review.html: the mockup with every style, frame and the review switcher.
// index.html: production, Toast with the dark Hugging Face page, the family frame and the page links in the header.
const review = html.replace(/<!--@PROD[\s\S]*?@\/PROD-->(\r?\n)?/g, "").replace(/<!--@\/?REVIEW-->|\/\*@\/?REVIEW\*\//g, "");
const prod = html.replace(/<!--@REVIEW-->[\s\S]*?<!--@\/REVIEW-->(\r?\n)?/g, "").replace(/\/\*@REVIEW\*\/[\s\S]*?\/\*@\/REVIEW\*\/(\r?\n)?/g, "")
  .replace(/<!--@PROD\r?\n([\s\S]*?)@\/PROD-->/g, "$1");
for (const [name, page] of [["review.html", review], ["index.html", prod]]) {
  if (/@\/?(REVIEW|PROD)/.test(page)) throw new Error(`Unmatched marker left in ${name}`);
  writeFileSync(join(here, name), page);
  console.log(`site/${name}: ${(page.length / 1024).toFixed(0)} KB`);
}
