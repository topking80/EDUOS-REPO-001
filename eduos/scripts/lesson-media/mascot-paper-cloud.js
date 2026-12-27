// MSW-19. Local paper cutout, anchored at the midpoint of its flat base.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function proportions(frame) {
  if (!Number.isInteger(frame) || frame < 0 || frame > 24) throw new RangeError("Invalid frame");
  // Ease into and out of each extreme over six intervals.
  const u = (6 - Math.abs(frame % 12 - 6)) / 6;
  const factor = 1 + 0.5 * u * u * (3 - 2 * u);
  return frame <= 12 ? [factor, 1 / factor] : [1 / factor, factor];
}

function still(frame) {
  const [x, y] = proportions(frame);
  const pose = x === y ? "Rest" : x > y ? "Squash" : "Stretch";
  const size = `Width ${(100 * x).toFixed(1)}% · Height ${(100 * y).toFixed(1)}%`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 410" width="540" height="410" role="img" aria-labelledby="title desc">
  <title id="title">Paper cloud · ${pose} · Frame ${frame}</title>
  <desc id="desc">${size} of resting dimensions. The base stays fixed and the filled area stays constant.</desc>
  <rect width="540" height="410" fill="white"/>
  <g font-family="sans-serif" text-anchor="middle" fill="#142f43">
    <text x="270" y="39" font-size="24" font-weight="bold">Paper cloud · ${pose}</text>
    <text x="270" y="69" font-size="17">Frame ${frame} / 24</text>
    <path d="M45 305H495" stroke="#142f43" stroke-width="2"/>
    <g transform="translate(270 305) scale(${x} ${y})">
      <path fill="#163f55" d="M-82 0C-142 0 -142 -80 -78 -80C-72 -146 30 -153 48 -88C123 -105 153 0 81 0Z"/>
      <path fill="#76d4ce" d="M-82 -7C-133 -7 -130 -76 -71 -72C-68 -138 24 -143 43 -79C111 -102 145 -7 81 -7Z"/>
      <path fill="#d3f6ec" d="M-111 -43Q-102 -69 -65 -63Q-50 -117 -9 -116Q-38 -102 -43 -49Q-88 -60 -111 -43Z"/>
      <path fill="#328899" d="M-82 -7Q13 -17 45 -57Q83 -78 110 -46Q118 -7 81 -7Z"/>
      <path fill="#ffe095" d="M1 -85Q4 -64 20 -61Q4 -58 1 -37Q-2 -58 -18 -61Q-2 -64 1 -85Z"/>
    </g>
    <text x="270" y="345" font-size="18">${size}</text>
    <text x="270" y="381" font-size="15">Local study · Exhibition on hold</text>
  </g>
</svg>`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !/^(?:[0-9]|1[0-9]|2[0-4])$/.test(args[0])) {
    console.error("Choose one whole frame from 0 through 24.");
    process.exitCode = 1;
  } else console.log(still(Number(args[0])));
}
