import test from "node:test";
import assert from "node:assert/strict";
import { validateMediaIntent, MediaPipelineError } from "../src/media-pipeline.js";

test("media intent accepts a server-reserved canonical UUID", () => {
  const assetId = "4b2c8d1e-6f30-4f4e-9a52-9b4a1c2d3e4f";
  const intent = validateMediaIntent({
    assetId,
    kind: "image",
    mimeType: "image/png",
    byteSize: 1024
  });
  assert.equal(intent.id, assetId);
  assert.equal(Object.isFrozen(intent), true);
});

test("media intent still generates an ID when none is reserved", () => {
  const intent = validateMediaIntent({
    kind: "image",
    mimeType: "image/png",
    byteSize: 1024
  });
  assert.match(intent.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test("media intent rejects malformed or non-UUID reserved IDs", () => {
  for (const assetId of ["", "asset-1", "../object", 42, null]) {
    assert.throws(
      () => validateMediaIntent({ assetId, kind: "image", mimeType: "image/png", byteSize: 1024 }),
      error => error instanceof MediaPipelineError &&
        error.code === "invalid_media_asset_id" && error.status === 400
    );
  }
});

test("reserved IDs do not bypass media type or size validation", () => {
  const assetId = "4b2c8d1e-6f30-4f4e-9a52-9b4a1c2d3e4f";
  assert.throws(
    () => validateMediaIntent({ assetId, kind: "image", mimeType: "image/svg+xml", byteSize: 1024 }),
    error => error.code === "unsupported_media_type"
  );
  assert.throws(
    () => validateMediaIntent({ assetId, kind: "image", mimeType: "image/png", byteSize: 21 * 1024 * 1024 }),
    error => error.code === "media_size_out_of_range"
  );
});
