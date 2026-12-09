import { test } from "node:test";
import assert from "node:assert/strict";
import { SchoolAvatarModel as M } from "../src/school-avatar-model.js";

test("school avatar model validates bounded shapes, mascots, decorations and palette", () => {
  assert.equal(M.validate({ shape: "shield", mascot: "owl", primary: "#123456" }), null);
  assert.equal(M.validate({ shape: "triangle" }), "invalid_shape");
  assert.equal(M.validate({ mascot: "arbitrary-svg" }), "invalid_mascot");
  assert.equal(M.validate({ decoration: "animation" }), "invalid_decoration");
  assert.equal(M.validate({ primary: "url(javascript:alert(1))" }), "invalid_primary");
  assert.equal(M.validate({ initials: "A B" }), "invalid_initials");
  assert.equal(M.validate({ initials: "ABCDE" }), "invalid_initials");
  assert.equal(M.validate({ label: "<img src=x>" }), "invalid_label");
  assert.equal(M.validate({ unexpected: true }), "unknown_avatar_field");
  assert.equal(M.validate(null), "invalid_avatar");
});

test("school avatar normalization fills defaults and canonicalizes values", () => {
  const value = M.normalize({ initials: "hhs", primary: "#ABCDEF", label: "  Harbor High  " });
  assert.equal(value.shape, "shield");
  assert.equal(value.mascot, "owl");
  assert.equal(value.initials, "HHS");
  assert.equal(value.primary, "#abcdef");
  assert.equal(value.label, "Harbor High");
  assert.ok(Object.isFrozen(value));
  assert.throws(() => M.normalize({ mascot: "custom" }), /invalid_mascot/);
});

test("avatar SVG rendering is deterministic, static, accessible and safely escaped", () => {
  const config = { shape: "crest", mascot: "eagle", primary: "#123456", secondary: "#f0b442", accent: "#ffffff", initials: "HHS", label: "Harbor & High" };
  const a = M.renderSvg(config, 192);
  const b = M.renderSvg(config, 192);
  assert.equal(a, b);
  assert.match(a, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="192" height="192"/);
  assert.match(a, /<title id="avatar-title">Harbor &amp; High<\/title>/);
  assert.match(a, />HHS<\/text>/);
  assert.doesNotMatch(a, /<script|onload|href=|foreignObject|<animate|<image/i);
  assert.throws(() => M.renderSvg(config, 15), /invalid_size/);
  assert.throws(() => M.renderSvg(config, 1025), /invalid_size/);
  assert.throws(() => M.renderSvg(config, 64.5), /invalid_size/);
});

test("all built-in mascots, shapes and decorations render without external references", () => {
  for (const shape of M.SHAPES) for (const mascot of M.MASCOTS) for (const decoration of M.DECORATIONS) {
    const svg = M.renderSvg({ ...M.DEFAULTS, shape, mascot, decoration });
    assert.match(svg, /<svg /);
    assert.doesNotMatch(svg.replace(' xmlns="http://www.w3.org/2000/svg"', ""), /https?:\/\//, "only the SVG namespace, which names no resource");
    assert.doesNotMatch(svg, /<script|<foreignObject|<image|<use|<animate/i);
  }
});
