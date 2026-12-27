// MSW-18. One static prop study per request. No scene or media input.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Distance below the apex. At t=8 the curves meet at 128 with slope 32.
// The last four intervals ease to zero speed without a bounce.
function drop(t) {
  return t <= 8 ? 2 * t ** 2 : 192 - 4 * (12 - t) ** 2;
}

export function sample(frame, delay) {
  if (!Number.isInteger(delay) || delay < 0 || delay > 12 ||
      !Number.isInteger(frame) || frame < 0 || frame > 24 + delay) {
    throw new RangeError("Invalid paper star timing");
  }
  const elapsed = frame - 12 - delay;
  const distance = drop(Math.max(12 - frame, elapsed, 0));
  const phase = distance === 192 ? "Rest" : frame < 12 ? "Rise" :
    elapsed <= 0 ? "Apex" : elapsed < 8 ? "Descent" : "Settle";
  return { phase, height: 192 - distance };
}

function still(frame, delay) {
  const { phase, height } = sample(frame, delay);
  const label = `Frame ${frame} of ${24 + delay} · Delay ${delay}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="480" viewBox="0 0 540 480" role="img" aria-labelledby="title desc">
  <title id="title">Paper star · ${label}</title>
  <desc id="desc">${phase}. The star is ${height} units above rest. It returns to rest at frame ${24 + delay}.</desc>
  <rect width="540" height="480" fill="white"/>
  <g fill="#211b14" font-family="sans-serif" text-anchor="middle">
    <text x="270" y="39" font-size="23" font-weight="bold">Paper star · ${phase}</text>
    <text x="270" y="71" font-size="18">${label}</text>
    <path d="M98 152H442 M98 344H442" stroke="#796d59" stroke-dasharray="5 7"/>
    <text x="62" y="158" font-size="17">192</text>
    <text x="62" y="350" font-size="17">0</text>
    <g transform="translate(270 ${344 - height})">
      <path d="M0 -52L15 -20 50 -16 24 9 31 43 0 26 -31 43 -24 9 -50 -16 -15 -20Z" fill="#ffce54" stroke="#211b14" stroke-width="4" stroke-linejoin="round"/>
      <path d="M0 -48L0 0 -15 -18Z M0 0L46 -15 23 8Z M0 0L29 40 0 24Z" fill="#cb7a22"/>
      <circle r="4"/>
    </g>
    <text x="270" y="428" font-size="19">${height} units above rest</text>
    <text x="270" y="458" font-size="15">Local study · Exhibition on hold</text>
  </g>
</svg>`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.length !== 2 || !args.every(n => /^(0|[1-9][0-9]?)$/.test(n))) throw new RangeError();
    console.log(still(Number(args[0]), Number(args[1])));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    console.error("Expected frame 0 through 24 + delay and delay 0 through 12 (whole numbers).");
    process.exitCode = 1;
  }
}
