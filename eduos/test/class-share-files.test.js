// CS-02: a Class Share handout's type comes from its bytes, and its name must agree.
import { it } from "node:test";
import assert from "node:assert/strict";
import { detectKind } from "../src/class-share-files.js";

const b = (...parts) => Buffer.concat(parts.map(p => typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p)));
const ftyp = brand => b([0, 0, 0, 0x18], "ftyp", brand, [0, 0, 0, 0], "isommp41");
const zipWith = (...names) => b("PK\x03\x04", ...names.map(n => `\x00\x00${n}\x00\x00`));

it("accepts what each kind really looks like", () => {
  const ok = [
    [b("%PDF-1.7\n"), "a.pdf", "pdf"],
    [b([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "x"), "a.png", "image"],
    [b([0xff, 0xd8, 0xff, 0xe0], "x"), "a.jpg", "image"],
    [b("GIF89a", "x"), "a.gif", "image"],
    [b("RIFF\x00\x00\x00\x00WEBPVP8 "), "a.webp", "image"],
    [b("RIFF\x00\x00\x00\x00WAVEfmt "), "a.wav", "audio"],
    [b("OggS", "x"), "a.ogg", "audio"],
    [b("fLaC", "x"), "a.flac", "audio"],
    [b("ID3\x03", "x"), "a.mp3", "audio"],
    [ftyp("M4A "), "a.m4a", "audio"],
    [ftyp("isom"), "a.mp4", "video"],
    [ftyp("qt  "), "a.mov", "video"],
    [b([0x1a, 0x45, 0xdf, 0xa3], "x"), "a.webm", "video"],
    [b("{\\rtf1 hello}"), "a.rtf", "document"],
    [zipWith("[Content_Types].xml", "word/document.xml"), "a.docx", "document"],
    [b("PK\x03\x04", "\x00\x00mimetypeapplication/vnd.oasis.opendocument.text"), "a.odt", "document"],
    [Buffer.from("Name,Score\nAda,9\n", "utf8"), "a.csv", "document"],
    [Buffer.from("# Notes — café\n", "utf8"), "a.md", "document"]
  ];
  for (const [bytes, name, kind] of ok) assert.equal(detectKind(bytes, name)?.kind, kind, name);
});

it("refuses mismatched names, programs, macros, archives, SVG and binary text", () => {
  const no = [
    [b("%PDF-1.7\n"), "a.docx"],
    [b("MZ\x90\x00"), "a.exe"],
    [b("MZ\x90\x00"), "a.pdf"],
    [b("\x7fELF"), "a.txt"],
    [zipWith("[Content_Types].xml", "word/vbaProject.bin"), "a.docx"],
    [zipWith("[Content_Types].xml"), "a.docm"],
    [zipWith("photo.jpg"), "a.zip"],
    [zipWith("photo.jpg"), "a.docx"],
    [b('<svg xmlns="http://www.w3.org/2000/svg"/>'), "a.svg"],
    [b("<html><script>x</script>"), "a.html"],
    [b("hello\x00world"), "a.txt"],
    [b([0xc3, 0x28]), "a.txt"],
    [b(""), "a.txt"],
    [b("%PDF-1.7\n"), "noextension"],
    [b("%PDF-1.7\n"), ["a.pdf"]],
    [b("#!/bin/sh\nrm -rf ~\n"), "a.txt"],
    [Buffer.from("\uFEFF  #!/usr/bin/env node\n", "utf8"), "a.md"]
  ];
  for (const [bytes, name] of no) assert.equal(detectKind(bytes, name), null, name);
});
