// CS-02 (docs/CLASS-SHARE.md): what a Class Share file really is, from its
// bytes. The name the sender gives only has to agree; it never decides.
// Allowed: PDFs; PNG, JPEG, GIF and WebP images (not SVG, which can carry
// script); MP3, Ogg, WAV, FLAC and M4A audio; MP4, MOV and WebM video; and
// documents: plain text, CSV, Markdown, RTF, and Word, Excel, PowerPoint and
// OpenDocument files (macro-enabled formats are refused). Everything else is
// refused, including programs, scripts, installers and archives, whatever the name says.

const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
const ascii = (b, at, s) => b.length >= at + s.length && b.toString("latin1", at, at + s.length) === s;
const ext = name => typeof name === "string" ? (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] || "").toLowerCase() : "";

const OFFICE = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet", odp: "application/vnd.oasis.opendocument.presentation" };
const TEXT = { txt: "text/plain", csv: "text/csv", md: "text/markdown" };

/** Text with no control bytes except tab, newline and carriage return, and valid UTF-8. */
function isPlainText(b) {
  for (const x of b) if (x < 9 || (x > 13 && x < 32 && x !== 27) || x === 127) return false;
  try { new TextDecoder("utf-8", { fatal: true }).decode(b); return true; } catch { return false; }
}

/**
 * The kind and media type of a file, or null when Class Share doesn't accept it.
 * `name` is the cleaned file name; its extension must fit what the bytes are.
 */
export function detectKind(b, name) {
  if (Array.isArray(b) || !Buffer.isBuffer(b) || typeof name !== "string" || b.length < 4) return null;
  const e = ext(name);
  if (ascii(b, 0, "%PDF-")) return e === "pdf" ? { kind: "pdf", mime: "application/pdf" } : null;
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return e === "png" ? { kind: "image", mime: "image/png" } : null;
  if (starts(b, 0xff, 0xd8, 0xff)) return ["jpg", "jpeg"].includes(e) ? { kind: "image", mime: "image/jpeg" } : null;
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return e === "gif" ? { kind: "image", mime: "image/gif" } : null;
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return e === "webp" ? { kind: "image", mime: "image/webp" } : null;
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return e === "wav" ? { kind: "audio", mime: "audio/wav" } : null;
  if (ascii(b, 0, "OggS")) return ["ogg", "oga", "opus"].includes(e) ? { kind: "audio", mime: "audio/ogg" } : null;
  if (ascii(b, 0, "fLaC")) return e === "flac" ? { kind: "audio", mime: "audio/flac" } : null;
  if (ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return e === "mp3" ? { kind: "audio", mime: "audio/mpeg" } : null;
  if (ascii(b, 4, "ftyp")) {
    const brand = b.toString("latin1", 8, 12);
    if (/^M4[AB] $/.test(brand)) return e === "m4a" ? { kind: "audio", mime: "audio/mp4" } : null;
    if (brand === "qt  ") return e === "mov" ? { kind: "video", mime: "video/quicktime" } : null;
    if (/^(isom|iso2|mp41|mp42|avc1|dash|MSNV)$/.test(brand)) return ["mp4", "m4v"].includes(e) ? { kind: "video", mime: "video/mp4" } : null;
    return null;
  }
  if (starts(b, 0x1a, 0x45, 0xdf, 0xa3)) return e === "webm" ? { kind: "video", mime: "video/webm" } : null;
  if (ascii(b, 0, "{\\rtf")) return e === "rtf" ? { kind: "document", mime: "application/rtf" } : null;
  // Office and OpenDocument files are ZIP containers. Accept one only when the
  // name says which and the container says it's that kind of document; any other ZIP is an archive.
  if (starts(b, 0x50, 0x4b, 0x03, 0x04)) {
    if (!OFFICE[e]) return null;
    const head = b.toString("latin1", 0, Math.min(b.length, 4096));
    const ooxml = ["docx", "xlsx", "pptx"].includes(e) && head.includes("[Content_Types].xml");
    const odf = ["odt", "ods", "odp"].includes(e) && head.includes("mimetypeapplication/vnd.oasis.opendocument.");
    // A macro project inside an OOXML file means it's really a macro-enabled one.
    if (ooxml && b.includes("vbaProject.bin")) return null;
    return ooxml || odf ? { kind: "document", mime: OFFICE[e] } : null;
  }
  // CS-04: a script dressed as text ("#!/bin/sh" in notes.txt) is refused too.
  if (TEXT[e] && isPlainText(b) && !/^(\uFEFF)?\s*#!/.test(b.toString("utf8", 0, Math.min(b.length, 64)))) return { kind: "document", mime: `${TEXT[e]}; charset=utf-8` };
  return null;
}
