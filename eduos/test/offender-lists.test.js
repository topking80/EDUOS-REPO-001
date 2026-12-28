// VISIT-01 state offender list (src/offender-list-files.js): reading a state's published file. Every name here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { OFFENDER_SOURCES, parseOffenderCsv } from "../src/offender-list-files.js";

test("a state's file is read for the name and the birth year, and nothing else is kept", () => {
  const csv = '\uFEFF"NAME","SEX","RACE","YEAR OF BIRTH","STREET","CITY"\r\n"QUILLFEATHER,ORSON  JAMES","M","X","1961","1 INVENTED WAY","NOWHERE"\r\n"VANTRESS,MIRABEL","F","X","","2 INVENTED WAY","NOWHERE"\r\n';
  assert.deepEqual(parseOffenderCsv(csv), [{ name: "QUILLFEATHER, ORSON JAMES", birthYear: 1961 }, { name: "VANTRESS, MIRABEL", birthYear: null }]);
});

test("names in separate columns and a full date of birth are read too", () => {
  assert.deepEqual(parseOffenderCsv("last_name,first_name,middle_name,date_of_birth\nQuillfeather,Orson,,03/14/1961\n"), [{ name: "Quillfeather, Orson", birthYear: 1961 }]);
});

test("a repeated person is kept once, and a row with no usable name is left out", () => {
  assert.deepEqual(parseOffenderCsv('NAME,YEAR OF BIRTH\n"A B",1950\n"A B",1950\n"A B",1951\n"",1950\n"1",1950\n').map(p => p.birthYear), [1950, 1951]);
});

test("a file without a name column, a web page or an empty answer is refused, never read as an empty list", () => {
  for (const bad of ["", "NAME,YEAR OF BIRTH\n", "CITY,ZIP\nNowhere,00000\n", "<!DOCTYPE html><html><body>Busy</body></html>", 'NAME\n"unclosed']) assert.throws(() => parseOffenderCsv(bad), bad);
});

test("each source is an official .gov address over HTTPS with nothing about a visitor in it", () => {
  for (const [code, s] of Object.entries(OFFENDER_SOURCES)) {
    const u = new URL(s.url);
    assert.match(code, /^[A-Z]{2}$/); assert.equal(u.protocol, "https:"); assert.match(u.hostname, /\.gov$/); assert.equal(u.search, "");
  }
});
