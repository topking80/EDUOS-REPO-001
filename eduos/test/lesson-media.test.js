import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { measuredHarmonics } from "../public/app/lesson-media/harmonics-data.js";

const asset = name => readFileSync(new URL("../public/app/lesson-media/" + name, import.meta.url));

test("bundled fractions clip is a compact MP4", () => {
  const clip = asset("equivalent-fractions.mp4");
  assert.equal(clip.toString("ascii", 4, 8), "ftyp");
  assert.ok(clip.length > 5000 && clip.length <= 220_000);
});

test("both one-second WAV samples and measured frequency bands are included", () => {
  for (const id of ["base", "layered"]) {
    const wav = asset("tone-" + id + ".wav");
    assert.equal(wav.toString("ascii", 0, 4), "RIFF");
    assert.equal(wav.toString("ascii", 8, 12), "WAVE");
    assert.equal(wav.readUInt16LE(22), 1); // mono
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.readUInt32LE(40), 32000); // 16-bit samples
    assert.deepEqual(measuredHarmonics[id].map(row => row.hz), [440, 880, 1320, 1760]);
  }
  assert.deepEqual(measuredHarmonics.base.map(row => row.percent), [100, 0, 0, 0]);
  assert.deepEqual(measuredHarmonics.layered.map(row => row.percent), [100, 50, 25, 12.5]);
});

test("quarters video has fast-start H.264 video and no sound track", () => {
  const clip = asset("motion-sample/quarters.mp4");
  assert.ok(clip.indexOf("moov") > 0 && clip.indexOf("moov") < clip.indexOf("mdat"));
  assert.ok(clip.includes("avc1") && clip.includes("vide"));
  assert.ok(!clip.includes("soun"));
});
