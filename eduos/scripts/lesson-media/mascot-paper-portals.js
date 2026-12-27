// MSW-23. One local paper study per invocation.
const args = process.argv.slice(2);
if (args.length !== 1 || !/^(?:[0-9]|1[0-2])$/.test(args[0])) {
  console.error("Choose one whole frame from 0 through 12.");
  process.exitCode = 1;
} else {
  const frame = Number(args[0]);
  const left = Math.abs(6 - frame);
  const caption = `${left} on the left · ${6 - left} on the right`;
  const slot = x => `<ellipse cx="${x}" cy="156" rx="25" ry="72" fill="#78dacf" stroke="#173447" stroke-width="3"/>
    <ellipse cx="${x}" cy="156" rx="13" ry="55" fill="#173447"/>`;
  const tiles = Array.from({ length: 6 }, (_, i) => {
    // The two strip ends meet at the slot centres in paper coordinates.
    const x = (i < left ? 248 : 392) + 36 * (i - left);
    return `<g transform="translate(${x} 132)">
      <rect width="36" height="48" fill="${i % 2 ? "#ffeabc" : "#ffc457"}" stroke="#173447" stroke-width="2"/>
      <text x="18" y="32" font-size="23" font-weight="bold">${i + 1}</text>
    </g>`;
  });
  console.log(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320" role="img" aria-labelledby="title desc">
  <title id="title">The missing middle · Frame ${frame} of 0–12</title>
  <desc id="desc">A strip numbered one through six reads across two oval slots with blank paper between them. ${caption}.</desc>
  <rect width="640" height="320" fill="white"/>
  <g font-family="sans-serif" text-anchor="middle" fill="#173447">
    <text x="320" y="49" font-size="26" font-weight="bold">The missing middle</text>
    ${slot(248)}
    ${slot(392)}
    ${tiles.join("\n    ")}
    <text x="320" y="266" font-size="20">${caption}</text>
    <text x="320" y="299" font-size="15">Frame ${frame} / 12 · Local draft · Exhibition on hold</text>
  </g>
</svg>`);
}
