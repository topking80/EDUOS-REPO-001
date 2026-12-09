(function (root) {
  "use strict";

  const HEX = /^#[0-9a-f]{6}$/i;
  const SHAPES = Object.freeze(["shield", "circle", "crest", "rounded"]);
  const MASCOTS = Object.freeze(["owl", "eagle", "lion", "bear", "fox", "wolf", "panther", "tiger", "star", "book"]);
  const DECORATIONS = Object.freeze(["none", "stars", "rays", "laurel"]);
  const DEFAULTS = Object.freeze({
    shape: "shield",
    mascot: "owl",
    primary: "#17365d",
    secondary: "#f2b544",
    accent: "#ffffff",
    initials: "HS",
    label: "School avatar",
    decoration: "none"
  });

  const ICONS = Object.freeze({
    owl: '<path d="M32 15c-8-9-20-5-21 7-1 10 4 17 12 19l9-5 9 5c8-2 13-9 12-19-1-12-13-16-21-7Z"/><circle cx="23" cy="27" r="5" fill="#ffffff"/><circle cx="41" cy="27" r="5" fill="#ffffff"/><circle cx="23" cy="27" r="2.2" fill="#17283e"/><circle cx="41" cy="27" r="2.2" fill="#17283e"/><path d="m29 35 3 5 3-5Z" fill="#f2b544"/>',
    eagle: '<path d="M8 21 27 25 32 16 37 25 56 21 46 42 32 52 18 42Z"/><path d="m12 24 16 5-9 8ZM52 24 36 29l9 8Z" fill="#ffffff"/><path d="m28 33 4 7 4-7Z" fill="#f2b544"/>',
    lion: '<circle cx="32" cy="33" r="23"/><path d="M18 19 32 12 46 19 50 34 44 47 32 53 20 47 14 34Z" fill="#ffffff"/><path d="M23 30q4-5 8 0 4-5 8 0l-2 11-6 5-6-5Z"/><circle cx="25" cy="29" r="2" fill="#17283e"/><circle cx="39" cy="29" r="2" fill="#17283e"/>',
    bear: '<path d="M13 25a9 9 0 1 1 17-5 9 9 0 1 1 4 0 9 9 0 1 1 17 5v12c0 12-8 19-19 19S13 49 13 37Z"/><ellipse cx="32" cy="38" rx="12" ry="10" fill="#ffffff"/><circle cx="27" cy="32" r="2" fill="#17283e"/><circle cx="37" cy="32" r="2" fill="#17283e"/><ellipse cx="32" cy="39" rx="3" ry="2" fill="#17283e"/>',
    fox: '<path d="M10 16 26 23 32 18 38 23 54 16 50 43 32 55 14 43Z"/><path d="m17 23 10 7-5 14ZM47 23 37 30l5 14Z" fill="#ffffff"/><path d="m26 37 6 4 6-4-6 12Z" fill="#17283e"/>',
    wolf: '<path d="M12 12 28 21 32 17 36 21 52 12 49 39 32 55 15 39Z"/><path d="m18 22 10 7-5 14ZM46 22 36 29l5 14Z" fill="#ffffff"/><path d="m24 35 8 4 8-4-8 13Z" fill="#17283e"/>',
    panther: '<path d="M12 22 24 16 32 21 40 16 52 22 48 44 32 54 16 44Z"/><path d="M21 30q5-5 10 0 5-5 10 0l-3 10-7 5-7-5Z" fill="#ffffff"/><circle cx="26" cy="31" r="2"/><circle cx="38" cy="31" r="2"/>',
    tiger: '<path d="M13 20 25 17 32 22 39 17 51 20 48 43 32 55 16 43Z"/><path d="M20 24 27 32 23 42M44 24 37 32 41 42M29 22 32 31 35 22" fill="none" stroke="#ffffff" stroke-width="4"/><path d="M24 36q8 7 16 0l-3 10h-10Z"/>',
    star: '<path d="m32 8 7 16 17 2-13 12 4 17-15-9-15 9 4-17L8 26l17-2Z"/>',
    book: '<path d="M8 15q13-5 24 4 11-9 24-4v34q-13-5-24 4-11-9-24-4Z"/><path d="M32 19v34" fill="none" stroke="#ffffff" stroke-width="3"/><path d="M14 24q8-2 13 2M14 32q8-2 13 2M50 24q-8-2-13 2M50 32q-8-2-13 2" fill="none" stroke="#ffffff" stroke-width="2"/>'
  });

  const escapeXml = value => String(value).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[ch]);

  function validate(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return "invalid_avatar";
    const allowed = new Set(["shape", "mascot", "primary", "secondary", "accent", "initials", "label", "decoration"]);
    for (const key of Object.keys(input)) if (!allowed.has(key)) return "unknown_avatar_field";
    for (const key of ["shape", "mascot", "decoration"]) {
      const values = key === "shape" ? SHAPES : key === "mascot" ? MASCOTS : DECORATIONS;
      if (input[key] !== undefined && !values.includes(input[key])) return "invalid_" + key;
    }
    for (const key of ["primary", "secondary", "accent"]) {
      if (input[key] !== undefined && !(typeof input[key] === "string" && HEX.test(input[key]))) return "invalid_" + key;
    }
    if (input.initials !== undefined && !(typeof input.initials === "string" && /^[A-Z0-9]{1,4}$/.test(input.initials))) return "invalid_initials";
    if (input.label !== undefined && !(typeof input.label === "string" && input.label.trim().length >= 1 && input.label.trim().length <= 60 && !/[<>]/.test(input.label))) return "invalid_label";
    return null;
  }

  function normalize(input) {
    const value = { ...DEFAULTS, ...(input || {}) };
    // Initials are typed in any case and stored upper case, so fold before validating.
    if (typeof value.initials === "string") value.initials = value.initials.toUpperCase();
    const error = validate(value);
    if (error) throw new TypeError(error);
    value.primary = value.primary.toLowerCase();
    value.secondary = value.secondary.toLowerCase();
    value.accent = value.accent.toLowerCase();
    value.initials = value.initials.toUpperCase();
    value.label = value.label.trim();
    return Object.freeze(value);
  }

  function renderSvg(input, size = 512) {
    const v = normalize(input);
    if (!Number.isInteger(size) || size < 16 || size > 1024) throw new RangeError("invalid_size");
    const base = v.shape === "circle"
      ? '<circle cx="32" cy="32" r="29"/>'
      : v.shape === "rounded"
        ? '<rect x="4" y="4" width="56" height="56" rx="13"/>'
        : v.shape === "crest"
          ? '<path d="M7 7h50v27c0 13-10 22-25 26C17 56 7 47 7 34Z"/>'
          : '<path d="M7 7h50v25c0 15-10 24-25 29C17 56 7 47 7 32Z"/>';
    const decoration = v.decoration === "stars"
      ? '<g fill="' + v.accent + '"><path d="m12 14 2 4 4 1-4 2-2 4-2-4-4-2 4-1Z"/><path d="m52 14 2 4 4 1-4 2-2 4-2-4-4-2 4-1Z"/></g>'
      : v.decoration === "rays"
        ? '<g stroke="' + v.accent + '" stroke-width="2" stroke-linecap="round"><path d="M32 3v6M13 9l4 5M51 9l-4 5M5 29h6M53 29h6"/></g>'
        : v.decoration === "laurel"
          ? '<g fill="none" stroke="' + v.accent + '" stroke-width="2"><path d="M12 48Q3 30 15 15M52 48Q61 30 49 15"/><path d="m8 33 9-2m-5-9 8 2m24 7 9 2m-5-11-8 2"/></g>'
          : "";
    const mascot = ICONS[v.mascot];
    const initials = escapeXml(v.initials);
    const title = escapeXml(v.label);
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 64 64" role="img" aria-labelledby="avatar-title">' +
      '<title id="avatar-title">' + title + '</title>' +
      '<g fill="' + v.primary + '">' + base + '</g>' +
      '<g fill="' + v.secondary + '">' + mascot + '</g>' +
      decoration +
      '<text x="32" y="61" text-anchor="middle" font-family="system-ui,sans-serif" font-size="5" font-weight="800" fill="' + v.accent + '">' + initials + '</text>' +
      '</svg>';
  }

  root.EduOSSchoolAvatarModel = Object.freeze({
    DEFAULTS, SHAPES, MASCOTS, DECORATIONS, validate, normalize, renderSvg
  });
})(typeof window !== "undefined" ? window : globalThis);
