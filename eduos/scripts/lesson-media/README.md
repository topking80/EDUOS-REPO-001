# Lesson Studio bundled media

Maintainer-only authoring, with Python 3.12, FFmpeg and the platform libraries
required by [Manim Community](https://docs.manim.community/en/stable/installation.html).
No renderer, Python package, vendor account or external service is needed by the
web app or in production. All content here is original EduOS instructional
material: one silent vector scene, two synthesized tones, and analysis of those
tones. No downloaded artwork, audio, recordings or student data. Output files
are distributed under this repository's code/content terms; library licenses
apply to the authoring tools, not to a third-party clip or audio sample.

From the repository root, activate a clean virtual environment and run:

```sh
python -m pip install -r eduos/scripts/lesson-media/requirements.txt
python -m manim --renderer=cairo -r 960,540 --fps 24 --disable_caching \
  --media_dir /tmp/eduos-fractions -o equivalent-fractions \
  eduos/scripts/lesson-media/fractions.py EquivalentFractions
video=$(find /tmp/eduos-fractions/videos -name equivalent-fractions.mp4 -print -quit)
ffmpeg -y -i "$video" -an -c:v libx264 -pix_fmt yuv420p -crf 24 \
  -movflags +faststart eduos/public/app/lesson-media/equivalent-fractions.mp4
python eduos/scripts/lesson-media/harmonics.py eduos/public/app/lesson-media
cd eduos && node --test test/lesson-media.test.js
```

The WAVs are 1-second, 16 kHz mono PCM with a ramp at both ends. librosa
measures the steady-state frequency amplitudes, normalized to each sample's
440 Hz base. The richer synthetic sample adds harmonics at 880, 1320, and 1760 Hz.
The script verifies them against the authored amplitudes before emitting the
bundled table. Fonts/encoders may affect video bytes across computers; verify
its content and duration, not exact video bytes.

The assets are intentionally nonsensitive static files. Only the teacher-only
Lesson Studio page exposes the controls; the files contain no tenant data.
The matching fractions or 440 Hz preset shows an optional player in preview.
Nothing autoplays. Text in the player and the existing printable alternative
cover the same concepts. Media is not included in text downloads, assigned to
classes, cached for offline browsing, or published to a third-party host.

## Review a local media staging manifest (dry run only)

Before copying new public or original learning assets into the repository, a
maintainer can check an isolated local staging directory against a materialized
review manifest. Do not use this on student, staff, or district recordings,
untrusted live directories or production file stores. The manifest has the
following shape (the hash is a placeholder: replace it with the SHA-256 of the
reviewed bytes):

```json
{
  "version": 1,
  "assets": [
    {
      "id": "sample",
      "path": "media/sample.png",
      "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS",
      "rights": "original",
      "sourceUrl": null,
      "attribution": "Original EduOS illustration",
      "reviewReference": "Maintainer review ticket or evidence reference"
    }
  ]
}
```

For externally authored assets the source must be a credential-free HTTPS URL,
and the recorded rights must be `public-domain`, `CC0-1.0`, `CC-BY-4.0` or
`CC-BY-SA-4.0`. This deliberately narrow policy is for a draft staging check,
not a finding that the particular content can legally be distributed. Keep
specific license evidence and attribution separately, and obtain independent
review before copying or publishing. Link-only resources must stay links,
rather than being placed in this file manifest.

```sh
node eduos/scripts/verify-lesson-asset-manifest.js /canonical/path/to/staging /canonical/path/to/manifest.json
node --test eduos/test/lesson-asset-manifest.test.js
```

The command reads only explicitly listed, bounded regular files (20 MiB each,
128 MiB total, 100 files maximum); refuses duplicate IDs/paths, traversal,
symlinks (including ancestor aliases), hard-linked files, unsupported media extensions, missing rights metadata and changed
hashes; emits nothing to stdout on failure. It does not fetch sources, modify
or delete files, decode media, detect malicious payloads, approve a license,
create catalog records or authorize publication. Any success is byte-integrity
evidence only. Use canonical absolute paths and keep the staging directory immutable during review. The checks do not provide isolation against concurrent filesystem mutation. The existing
district catalog, content controls and authorization remain authoritative.

## Offline motion sample

From the repository root, use Node 22 and local FFmpeg with libx264. Use a
private, empty staging directory with no concurrent writers.

```sh
out=$(mktemp -d)
node eduos/scripts/export-lesson-motion.js "$out"
node eduos/scripts/verify-lesson-asset-manifest.js "$out" "$out/asset-manifest.json"
sample=eduos/public/app/lesson-media/motion-sample
node eduos/scripts/verify-lesson-asset-manifest.js "$sample" "$sample/asset-manifest.json"
node --test eduos/test/lesson-motion-export.test.js
```

The quarters fixture adds private teacher cues to the shared lesson text.
The silent preview uses 12 frames per second. End frames are exclusive.
The timing hash covers compact JSON rows of start and end seconds followed
by start and end frames. The 200 KiB limit includes both manifests. The
verifier accepts three additional root files for this export, named
`motion-manifest.json`, `captions.vtt` and `transcript.txt`. Teacher review
is pending. The export does not publish or assign the lesson.
