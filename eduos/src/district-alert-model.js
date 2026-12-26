// SAFE-06 slice 1: the fixed list of district alert messages. A district alert is never free text, and
// no audience is told the reason beyond this wording: no student, staff, room or place details.
// The wording lives in the language catalogues (src/locales); I18N-01 serves it in the reader's
// language only when that language is `complete` (reviewed), and in English otherwise.
import { t } from "./i18n.js";

export const DISTRICT_ALERT_CODES = ["weather", "intruder", "utility_outage", "secure_area"];

export const DISTRICT_ALERT_LABEL = Object.fromEntries(DISTRICT_ALERT_CODES.map(c => [c, t(`districtAlert.${c}.title`, "en")]));

export function validDistrictAlertExpiry(code, expiresAt, now = Date.now()) {
  if (code !== "weather") return expiresAt === undefined;
  if (typeof expiresAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(expiresAt)) return false;
  const expiry = Date.parse(expiresAt);
  return Number.isFinite(expiry) && expiry > now && expiry <= now + 7 * 86400000;
}

export function districtAlertMessage(code, audience, language = "en", registry) {
  const a = { family: "family", student: "student" }[audience] || "staff";
  const opts = { purpose: "safety", ...(registry ? { registry } : {}) };
  return DISTRICT_ALERT_CODES.includes(code) ? t(`districtAlert.${code}.${a}`, language, {}, opts) : "";
}

export function districtAlertTitle(code, language = "en", registry) {
  const opts = { purpose: "safety", ...(registry ? { registry } : {}) };
  return DISTRICT_ALERT_CODES.includes(code) ? t(`districtAlert.${code}.title`, language, {}, opts) : "";
}
