// DD-05 / DD-06: every SVG EduOS ships is safe to inline and renders offline.
//  - an accessible name: a non-empty <title>, aria-label or aria-labelledby;
//  - nothing that runs: no <script>, on* handlers, javascript: URLs,
//    <foreignObject>, <iframe>/<embed>/<object>, or entity/DOCTYPE declarations;
//  - nothing fetched: no external href or url(), no @import, no @font-face,
//    and no remote URL anywhere (hosted fonts included);
//  - fonts that work offline: every font-family stack ends in a generic family.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const SKIP = new Set(["node_modules", ".git", ".dart_tool", "build", "Pods", "coverage", ".gradle"]);
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  SKIP.has(d.name) ? [] : d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.toLowerCase().endsWith(".svg") ? [path.join(dir, d.name)] : []);
const GENERIC = /^(sans-serif|serif|monospace|system-ui|ui-sans-serif|ui-serif|ui-monospace|cursive|fantasy)$/i;

export function svgProblems(svg) {
  const p = [];
  const name = /<title[^>]*>\s*[^<\s][^<]*<\/title>/i.test(svg) || /\saria-label\s*=\s*["'][^"']*\S/i.test(svg) || /\saria-labelledby\s*=/i.test(svg);
  if (!name) p.push("no accessible name (<title>, aria-label or aria-labelledby)");
  if (/<script\b/i.test(svg)) p.push("<script>");
  if (/\son[a-z]+\s*=/i.test(svg)) p.push("an on* event handler");
  if (/javascript:/i.test(svg)) p.push("a javascript: URL");
  if (/<(foreignObject|iframe|embed|object)\b/i.test(svg)) p.push("embedded HTML or objects");
  if (/<!(ENTITY|DOCTYPE)\b/i.test(svg)) p.push("an entity or DOCTYPE declaration");
  if (/\shref\s*=\s*["']\s*(?!#|data:image\/(png|jpeg|gif|webp);)/i.test(svg)) p.push("an href to something other than #fragment or an inline image");
  if (/url\(\s*["']?\s*(?!#)/i.test(svg)) p.push("a url() to something other than #fragment");
  if (/@import|@font-face/i.test(svg)) p.push("@import or @font-face");
  // Any remote URL, hosted fonts included. xmlns values are namespace names, never fetched.
  if (/(?:https?:)?\/\/[a-z0-9-]/i.test(svg.replace(/\sxmlns(?::[a-z]+)?\s*=\s*(["'])[^"']*\1/gi, ""))) p.push("a remote URL");
  for (const m of svg.matchAll(/font-family\s*(?:=\s*["']([^"']*)["']|:\s*([^;"'}]*))/gi)) {
    const last = (m[1] ?? m[2]).split(",").pop().trim().replace(/^["']|["']$/g, "");
    if (!GENERIC.test(last)) p.push(`font-family "${(m[1] ?? m[2]).trim()}" has no generic fallback`);
  }
  return [...new Set(p)];
}

it("every committed SVG has a name, runs nothing, fetches nothing, and has offline fonts", () => {
  const files = walk(".");
  assert.ok(files.length >= 20, `found only ${files.length} SVGs; is the walk right?`);
  const bad = files.map(f => [f, svgProblems(fs.readFileSync(f, "utf8"))]).filter(([, p]) => p.length).map(([f, p]) => `${f}: ${p.join("; ")}`);
  assert.deepEqual(bad, []);
});

it("the check catches each hazard", () => {
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" role="img"><title>Map</title><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/><text font-family="Inter, Arial, sans-serif">A</text></svg>';
  assert.deepEqual(svgProblems(ok), []);
  const cases = {
    "no accessible name": ok.replace("<title>Map</title>", "<title> </title>"),
    "<script>": ok.replace("</svg>", "<script>alert(1)</script></svg>"),
    "on* event handler": ok.replace("<rect", '<rect onload="x()"'),
    "javascript: URL": ok.replace('href="#g"', 'href="javascript:x()"'),
    "embedded HTML": ok.replace("</svg>", "<foreignObject><div/></foreignObject></svg>"),
    "DOCTYPE": "<!DOCTYPE svg [<!ENTITY a 'b'>]>" + ok,
    "an href to something other": ok.replace('href="#g"', 'href="https://example.com/x.svg#g"'),
    "a url() to something other": ok.replace("url(#g)", "url(https://example.com/p.png)"),
    "@import": ok.replace("</svg>", "<style>@import url(#x);</style></svg>"),
    "remote URL": ok.replace("</svg>", "<style>text{src: local(x)} /* https://fonts.googleapis.com/css2 */</style></svg>"),
    "remote URL (protocol-relative)": ok.replace("<title>Map</title>", '<title>Map</title><metadata>//cdn.example.com/x</metadata>'),
    'font-family "Arial" has no generic': ok.replace("Inter, Arial, sans-serif", "Arial"),
    'font-family "Inter" has no generic': ok.replace("</svg>", '<style>text{font-family: Inter}</style></svg>'),
  };
  for (const [want, svg] of Object.entries(cases))
    assert.ok(svgProblems(svg).some(p => p.includes(want.replace(/^(an?|the) /, "").replace(/ \(.*\)$/, ""))), `${want}: ${JSON.stringify(svgProblems(svg))}`);
});
