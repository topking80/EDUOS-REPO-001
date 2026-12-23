// A teacher-authored scene plan, not a video generator. No media or network access.
const limits = { title: 100, cue: 240, narration: 600, caption: 240 };
const labels = { title: "Scene title", cue: "Visual cue (teacher only)", narration: "Narration text", caption: "Caption" };
const maximum = 8;
const blank = () => ({ title: "", cue: "", narration: "", caption: "", seconds: "10" });
const node = (tag, text) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
};
const button = (text, run) => {
  const el = node("button", text);
  el.type = "button";
  el.onclick = run;
  return el;
};

export function validateStoryboard(scenes) {
  if (!Array.isArray(scenes) || scenes.length > maximum) return null;
  const result = [];
  for (const scene of scenes) {
    if (!scene || typeof scene !== "object") return null;
    const clean = {};
    for (const [key, max] of Object.entries(limits)) {
      if (typeof scene[key] !== "string" || scene[key].length > max ||
          (key !== "cue" && !scene[key].trim())) return null;
      clean[key] = scene[key].trim();
    }
    if (!/^(?:[3-9]|[1-5][0-9]|60)$/.test(String(scene.seconds))) return null;
    clean.seconds = String(scene.seconds);
    result.push(clean);
  }
  return result;
}
export function storyboardCopy(scenes, teacher) {
  const clean = validateStoryboard(scenes);
  if (!clean?.length) return "";
  return ["Storyboard transcript", ...clean.map((s, i) => [
    "Scene " + (i + 1) + " · " + s.title + " · " + s.seconds + " seconds",
    teacher && s.cue ? "Visual cue (teacher only): " + s.cue : "",
    "Narration: " + s.narration,
    "Caption: " + s.caption,
  ].filter(Boolean).join("\n"))].join("\n\n");
}

export function storyboardEditor(root, notice) {
  const list = root.querySelector("#storyboardScenes"),
    add = root.querySelector("#addScene");
  let rows = [];
  const feedback = (message, index) => {
    notice(message);
    (list.children[index]?.querySelector("input") ?? add).focus();
  };
  function render() {
    list.replaceChildren();
    add.disabled = rows.length === maximum;
    root.querySelector("#sceneCount").textContent = rows.length + " of " + maximum + " scenes";
    rows.forEach((scene, i) => {
      const item = node("fieldset");
      item.className = "story-scene";
      item.append(node("legend", "Scene " + (i + 1)));
      for (const [key, max] of Object.entries(limits)) {
        const label = node("label", labels[key]), input = node(key === "title" ? "input" : "textarea");
        input.maxLength = max;
        input.value = scene[key];
        input.dataset.sceneField = key;
        input.oninput = () => { scene[key] = input.value; };
        label.append(input);
        item.append(label);
      }
      const duration = node("label", "Duration (3–60 seconds)"), seconds = node("input");
      seconds.type = "number";
      seconds.min = "3";
      seconds.max = "60";
      seconds.step = "1";
      seconds.value = scene.seconds;
      seconds.dataset.sceneField = "seconds";
      seconds.oninput = () => { scene.seconds = seconds.value; };
      duration.append(seconds);
      item.append(duration);
      const controls = node("div");
      controls.className = "buttons";
      const up = button("Move earlier", () => move(i, -1)),
        down = button("Move later", () => move(i, 1)),
        remove = button("Remove scene", () => {
          rows.splice(i, 1);
          render();
          feedback("Scene removed.", Math.min(i, rows.length - 1));
        });
      up.disabled = i === 0;
      down.disabled = i === rows.length - 1;
      for (const control of [up, down, remove]) control.setAttribute("aria-label", control.textContent + " " + (i + 1));
      controls.append(up, down, remove);
      item.append(controls);
      list.append(item);
    });
  }
  function move(i, offset) {
    const next = i + offset;
    if (next < 0 || next >= rows.length) return;
    [rows[i], rows[next]] = [rows[next], rows[i]];
    render();
    feedback("Moved scene to position " + (next + 1) + ".", next);
  }
  add.onclick = () => {
    if (rows.length === maximum) return;
    rows.push(blank());
    render();
    feedback("Added scene " + rows.length + ".", rows.length - 1);
  };
  return {
    read: () => rows.map(s => ({ ...s })),
    load(scenes) {
      rows = validateStoryboard(scenes) ?? [];
      render();
      root.open = rows.length > 0;
    },
    validate() {
      if (validateStoryboard(rows)) return true;
      const index = rows.findIndex(row => !validateStoryboard([row]));
      root.open = true;
      notice("Complete the title, narration, caption and whole-second duration (3–60) for scene " + (index + 1) + ".", true);
      list.children[index]?.querySelector("input")?.focus();
      return false;
    },
  };
}

let pauseCurrent = () => {}, disposeCurrent = () => {};
export function stopStoryboard() { pauseCurrent(); }
export function disposeStoryboard() {
  disposeCurrent();
  pauseCurrent = disposeCurrent = () => {};
}

export function renderStoryboard(scenes) {
  disposeStoryboard();
  const clean = validateStoryboard(scenes);
  if (!clean?.length) return null;
  const section = node("section"), viewer = node("div"), title = node("h4"), narration = node("p"),
    caption = node("p"), position = node("p"), controls = node("div"), transcript = node("ol");
  section.className = "storyboard-preview";
  viewer.className = "story-scene no-print";
  controls.className = "buttons";
  position.className = "fine";
  position.setAttribute("aria-live", "polite");
  let index = 0, timer = null;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const previous = button("Previous scene", () => step(-1)),
    next = button("Next scene", () => step(1)),
    play = button("Play scenes", () => {
      if (timer !== null) { pause(); return; }
      if (motion.matches || document.hidden) return;
      play.textContent = "Pause";
      schedule();
    });
  function pause() {
    clearTimeout(timer);
    timer = null;
    play.textContent = "Play scenes";
    play.disabled = motion.matches;
  }
  function draw() {
    const s = clean[index];
    position.textContent = "Scene " + (index + 1) + " of " + clean.length + " · " + s.seconds + " seconds";
    title.textContent = s.title;
    narration.textContent = s.narration;
    caption.textContent = "Caption: " + s.caption;
    previous.disabled = index === 0;
    next.disabled = index === clean.length - 1;
  }
  function step(offset) {
    pause();
    index = Math.max(0, Math.min(clean.length - 1, index + offset));
    draw();
  }
  function schedule() {
    timer = setTimeout(() => {
      if (document.hidden || motion.matches || index >= clean.length - 1) { pause(); return; }
      index++;
      draw();
      schedule();
    }, Number(clean[index].seconds) * 1000);
  }
  pauseCurrent = pause;
  disposeCurrent = () => { pause(); motion.removeEventListener("change", pause); };
  motion.addEventListener("change", pause);
  pause();
  draw();
  controls.append(previous, play, next);
  viewer.append(position, title, narration, caption, controls,
    node("p", "Optional timed preview; no audio. Pause restarts the current scene when resumed. Timed playback is unavailable with reduced motion. Use Previous/Next or the transcript for manual review."));
  for (const s of clean) {
    const item = node("li");
    item.append(node("h4", s.title + " · " + s.seconds + " seconds"),
      node("p", "Narration: " + s.narration), node("p", "Caption: " + s.caption));
    transcript.append(item);
  }
  section.append(node("h3", "Storyboard preview"), viewer, node("h4", "Complete transcript"), transcript);
  return section;
}
