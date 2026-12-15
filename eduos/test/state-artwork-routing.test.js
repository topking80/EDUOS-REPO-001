import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, lstatSync } from "node:fs";

const appJs = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/app/app.css", import.meta.url), "utf8");
const screenDart = readFileSync(new URL("../mobile/flutter/lib/ui/screens/state_artwork_screens.dart", import.meta.url), "utf8");
const pubspec = readFileSync(new URL("../mobile/flutter/pubspec.yaml", import.meta.url), "utf8");

const sheets = [
  "132-puerto-rico-home.webp",
  "133-american-samoa-home.webp",
  "134-us-virgin-islands-home.webp",
  "135-guam-home.webp",
  "136-northern-mariana-islands-home.webp",
  "137-select-your-state-or-territory.webp",
  "138-arizona-select-a-district.webp",
  "139-alabama-select-a-district.webp",
  "140-arkansas-select-a-district.webp",
  "141-california-select-a-district.webp",
  "142-alaska-select-a-district.webp",
  "143-connecticut-select-a-district.webp",
  "144-georgia-select-a-district.webp",
];

test("ART-2 web routes and data table are wired", () => {
  for (const name of ["VIEWS.statepicker", "VIEWS.territory", "VIEWS.districtpicker"]) {
    assert.match(appJs, new RegExp(name.replace(".", "\\.") + "\\s*=\\s*async"));
  }
  assert.match(appJs, /"statepicker", "territory", "districtpicker"/);
  for (const id of ["pr", "as", "vi", "gu", "mp"]) assert.match(appJs, new RegExp(`id: '${id}'`));
  for (const code of ["AL", "AK", "AZ", "AR", "CA", "CT", "GA"]) {
    assert.match(appJs, new RegExp(`code: '${code}', name:`));
  }
  for (const sheet of sheets) {
    assert.match(appJs, new RegExp(sheet.replace(/[.]/g, "\\.")));
  }
  assert.match(appJs, /ART_SHEETS\s*=\s*'\/app\/artwork'/);
  assert.match(appJs, /openView\('territory', \{ territoryId:/);
  assert.match(appJs, /openView\('districtpicker', \{ districtStateCode:/);
  assert.match(appJs, /go\("statepicker"\)/);
});

test("ART-2 artwork tiles have accessible labels and focusable controls", () => {
  assert.match(appJs, /aria-label': label/);
  assert.match(appJs, /class: 'art-tile'/);
  assert.match(appJs, /alt/); // artSheet takes alt
  assert.match(css, /\.art-tile[\s\S]*min-height:\s*44px/);
  assert.match(css, /\.art-tile:focus-visible/);
});

test("ART-2 ships real artwork assets (no symlinks)", () => {
  for (const sheet of sheets) {
    const web = new URL(`../public/app/artwork/${sheet}`, import.meta.url);
    const flutter = new URL(`../mobile/flutter/assets/artwork/${sheet}`, import.meta.url);
    assert.ok(existsSync(web), `missing web ${sheet}`);
    assert.ok(existsSync(flutter), `missing flutter ${sheet}`);
    assert.equal(lstatSync(web).isSymbolicLink(), false, `web ${sheet} is a symlink`);
    assert.equal(lstatSync(flutter).isSymbolicLink(), false, `flutter ${sheet} is a symlink`);
  }
  // The old symlink locations must not come back.
  for (const p of ["../public/artwork", "../mobile/flutter/assets/artwork/132-puerto-rico-home.png"]) {
    const u = new URL(p, import.meta.url);
    if (existsSync(u)) assert.equal(lstatSync(u).isSymbolicLink(), false, `${p} must not be a symlink`);
  }
  for (const sheet of sheets) {
    assert.match(screenDart, new RegExp(sheet.replace(/[.]/g, "\\.")));
  }
  assert.match(pubspec, /- assets\/artwork\//);
});
