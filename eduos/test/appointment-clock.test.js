// APP-02: the school's clock for clients that have no time-zone data.
import { it } from "node:test";
import assert from "node:assert/strict";
import { schoolClock } from "../src/role-app-util.js";

it("APP-02: times read as the school's clock does, on both sides of a clock change and across midnight", () => {
  assert.deepEqual(schoolClock("2027-01-05T20:00:00Z", "2027-01-05T20:15:00Z", "America/New_York"),
    { day: "2027-01-05", starts: "15:00", ends: "15:15", zone: "EST" });
  assert.deepEqual(schoolClock(new Date("2027-07-06T19:00:00Z"), new Date("2027-07-06T19:15:00Z"), "America/New_York"),
    { day: "2027-07-06", starts: "15:00", ends: "15:15", zone: "EDT" });
  assert.deepEqual(schoolClock("2027-01-06T05:00:00Z", "2027-01-06T05:30:00Z", "America/New_York"),
    { day: "2027-01-06", starts: "00:00", ends: "00:30", zone: "EST" });
});
