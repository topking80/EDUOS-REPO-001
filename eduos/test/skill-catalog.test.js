import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const catalog = new URL("../../skills/", import.meta.url);
const read = url => readFileSync(url, "utf8");

function checkRelativeLinks(name, url, skill) {
  for (const [, href] of skill.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (href.startsWith("https://") || href.startsWith("#")) continue;
    assert.ok(existsSync(new URL(href, url)), name + ": broken relative link " + href);
  }
}

test("first-party skill directories, catalog rows and opt-in command agree", () => {
  const names = readdirSync(catalog, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^eduos-[a-z0-9-]+$/.test(entry.name))
    .map(entry => entry.name).sort();
  const readme = read(new URL("README.md", catalog));
  const listed = [...readme.matchAll(/^\| \[[^\]]+\]\((eduos-[a-z0-9-]+)\/SKILL\.md\) \|/gm)].map(m => m[1]).sort();
  assert.deepEqual(listed, names, "catalog rows must list every first-party skill exactly once");
  const command = readme.split("\n").find(line => line.startsWith("npx skills add ./skills "));
  assert.ok(command, "document the opt-in install command");
  assert.deepEqual([...command.matchAll(/--skill (eduos-[a-z0-9-]+)/g)].map(m => m[1]).sort(), names);
  for (const name of names) {
    const url = new URL(name + "/SKILL.md", catalog), skill = read(url);
    const frontmatter = /^---\r?\nname: ([a-z0-9-]+)\r?\ndescription: ([^\r\n]+)\r?\n---\r?\n/.exec(skill);
    assert.ok(frontmatter, name + ": skill needs name and description frontmatter");
    assert.equal(frontmatter[1], name);
    assert.ok(frontmatter[2].trim().length > 0);
    checkRelativeLinks(name, url, skill);
  }
});

test("a broken local reference identifies the skill and missing target", () => {
  const url = new URL("eduos-fixture/SKILL.md", catalog);
  assert.throws(
    () => checkRelativeLinks("eduos-fixture", url, "[Guide](missing.md)"),
    /eduos-fixture: broken relative link missing\.md/
  );
});

test("animation skills link to existing local instructions and to each other", () => {
  const names = ["eduos-animation-production", "eduos-animation-verification"];
  for (const [index, name] of names.entries()) {
    const url = new URL(name + "/SKILL.md", catalog), skill = read(url);
    assert.ok(skill.includes("../" + names[1 - index] + "/SKILL.md"), name + ": companion reference");
    assert.ok(skill.includes("../../AGENTS.md"), name + ": root rules reference");
  }
});
