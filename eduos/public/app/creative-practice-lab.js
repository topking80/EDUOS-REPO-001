import { states, events, buildStateRules, nextState, stateTrace, validateTransform, matchesExhibit,
  makeTimeline, sceneAtFrame, sceneProject, sampleProject } from "./creative-practice-model.js";
import {frameSize,frameCount,palette,ringColors,ringSpreads,createEffect,editEffect,effectPlacement,effectStrip} from "./creative-effects-model.js";

const instructions = {
  studio: {
    title: "Animation Studio", objective: "Tell a three-scene story with one moving circle. Use timing to show a pause or change of direction.",
    setup: "1. Start the workspace. 2. Choose each destination and duration. 3. Write short captions, check the cuts with the frame slider and download your project before leaving.",
    native: "No installation needed. The JSON records the scene plan. This lab cannot reopen it or render a video.",
    paper: "Draw three boxes. Mark each start and finish, carry the last position into the next box and write the caption below. Multiply seconds by 24 for frame counts. Which pause helps the story?",
  },
  timeline: {
    title: "Animation timeline lab", objective: "Plan three visual beats and use one frame clock to connect each caption to its scene.",
    setup: "Use the local browser timeline. Choose a duration for each scene and a frame rate. Build and scrub the result yourself; this does not render video.",
    native: "On a teacher-approved computer, create a separate local animation project using the existing Manim and FFmpeg workflow, or an approved local HTML renderer. Keep the question, demonstration and review as separate scenes. Record frame ranges and captions. Export only original visuals and a static alternative. No paid Keyframes pack, media account, install or upload is required for this practice.",
    link: ["Manim animation reference", "https://docs.manim.community/en/stable/reference/manim.animation.animation.Animation.html"],
    paper: "Write Question, Demonstrate, Review in order. At 24 frames per second choose 2, 5 and 3 seconds. Compute start and exclusive end frames for each, then identify which scene contains frame 48. Explain why no frame belongs to two scenes.",
  },
  rive: {
    title: "Rive concepts lab", objective: "Design a simple state machine for a fictional robot. Distinguish poses, events and transitions.",
    setup: "Use a separate browser-only state machine. Set destinations for Wave, Ask and Finish, then test the graph. This is a practice model, not the Rive Editor or a Rive runtime.",
    native: "If the teacher has approved access to the Rive Editor, create your own project and artboard from blank. Draw an original robot with simple shapes. Give Idle, Greet and Explain each a distinct pose and label. In a state machine connect Entry to Idle; use data-bound event conditions to move Idle to Greet, Greet to Explain, then Explain to Idle. Preview, test and save only inside the approved environment. Do not publish, buy credits, use another learner's project or upload personal artwork.",
    link: ["Rive state machine guide", "https://rive.app/docs/editor/state-machine/state-machine"],
    paper: "Draw three labeled circles for Idle, Greet and Explain. Add arrows labeled Wave, Ask and Finish. Trace the sequence including an invalid Ask from Idle. Record the state after every event.",
  },
  unity: {
    title: "Unity concepts lab", objective: "Distinguish position, rotation and scale by building a fictional exhibit block.",
    setup: "Use the independent virtual exhibit workspace. Set X, Y, Z, Y-axis rotation and dimensions before checking the exhibit. The diagrams are projections, not the Unity Editor or a 3D engine.",
    native: "With a teacher-approved, appropriately licensed Unity Hub and Editor on a managed desktop, create a separate local 3D project named ExhibitLab. Create a scene and a cube named ExhibitBlock. In the Inspector set Position (2, 1, -1), Rotation (0, 90, 0) and Scale (2, 1, 1). Save the scene to your own local folder. Change the position to (-2, 2, 1), restore the target and reopen the scene to verify. No cloud account, asset-store download, deployment or installation is initiated by EduOS.",
    link: ["Unity Transform documentation", "https://docs.unity3d.com/6000.0/Documentation/Manual/class-Transform.html"],
    paper: "Draw top and side axes. Mark the object's center at (2, 1, -1) and label yaw 90°, scale (2, 1, 1). Compare with (-2, 2, 1). Explain which values change location, turn the object or change its dimensions.",
  },
  effects: {
    title: "Pixel effects lab",
    objective: "Draw a non-combat effect, compare independent frames, and export a sprite strip with frame locations.",
    setup: "Start a separate 8 by 8 workspace with four frames. Choose Blank, Star bloom or Sparkle ring, select X, Y and a named color, and place a pixel. Scrub frames by hand; nothing plays automatically. Downloads contain only generated pixels and fixed numeric placement metadata.",
    native: "After teacher approval, inspect the PNG strip in a local Unity project's Sprite Editor with four 8 by 8 rectangles from left to right. Compare the top-left JSON coordinates with the editor before creating a clip. This PNG is not a Unity package or Rive file. In an approved Rive editor use four poses as visual references for an original state machine. No native import, editor, account or upload is performed here.",
    paper: "Draw four labeled 8 by 8 grids. For a ring, mark the center four cells. Move each pair outward along its axis by 0, 1, 2, 3 squares for Wide or 0, 1, 1, 2 for Tight. Circle the held beat and write rectangle X offsets 0, 8, 16, 24. Explain why the strip is 32 by 8.",
  },
};
const by = id => document.getElementById(id);
function el(tag, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function button(label, action) {
  const b = el("button", label); b.type = "button"; b.onclick = action; return b;
}
function select(label, values, initial) {
  const wrapper = el("label", label);
  const input = el("select");
  for (const v of values) input.add(new Option(String(v), String(v)));
  input.value = String(initial); wrapper.append(input); return [wrapper, input];
}
function group() {
  const wrapper = el("div"); wrapper.className = "lab-grid"; return wrapper;
}
function visual() {
  const wrapper = el("div"); wrapper.className = "lab-visual"; return wrapper;
}
function status(message) { by("feedback").textContent = message; }

const SVG_NS = "http://www.w3.org/2000/svg";
function svgElement(tag, attrs, text = "") {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) n.setAttribute(key, String(value));
  n.textContent = text; return n;
}
function diagram() {
  return svgElement("svg", { class: "lab-diagram", viewBox: "0 0 240 170", "aria-hidden": "true" });
}

function rive(workspace) {
  const config = group(), ruleSelects = [
    select("Idle + Wave goes to", states, "Idle"),
    select("Greet + Ask goes to", states, "Greet"),
    select("Explain + Finish goes to", states, "Explain"),
  ];
  config.append(...ruleSelects.map(([wrap]) => wrap));
  const output = visual(), svg = diagram(), current = el("p"), trace = el("p");
  output.append(svg, current, trace);
  let graph = null, state = "Idle", history = ["Idle"];
  function draw() {
    const left = state === "Greet" ? "100,98 68,63 68,39" : "100,98 75,120";
    const right = state === "Explain" ? "140,98 175,75 193,75" : "140,98 165,120";
    svg.replaceChildren(svgElement("rect", { x: 98, y: 37, width: 44, height: 43, rx: 10, class: "shape" }),
      svgElement("circle", { cx: 111, cy: 54, r: 3, fill: "currentColor" }),
      svgElement("circle", { cx: 129, cy: 54, r: 3, fill: "currentColor" }),
      svgElement("rect", { x: 100, y: 86, width: 40, height: 44, rx: 7, class: "shape" }),
      svgElement("path", { d: "M " + left.replaceAll(" ", " L "), fill: "none", class: "shape" }),
      svgElement("path", { d: "M " + right.replaceAll(" ", " L "), fill: "none", class: "shape" }),
      svgElement("text", { x: 120, y: 154, "text-anchor": "middle" }, state));
    current.textContent = "Current state: " + state;
    trace.textContent = "Trace: " + history.join(" → ");
  }
  const controls = group();
  const actions = events.map(event => button(event, () => {
    const changed = nextState(state, event, graph);
    status(changed === state ? "No transition. State remains " + state + "." : state + " → " + changed);
    state = changed;
    // Keep only the most recent 12 visible states.
    history = [...history, state].slice(-12); draw();
  }));
  actions.forEach(action => { action.disabled = true; });
  function invalidate() {
    graph = null; actions.forEach(action => { action.disabled = true; });
    state = "Idle"; history = ["Idle"]; draw(); status("Build your revised graph before testing.");
  }
  ruleSelects.forEach(([, input]) => { input.onchange = invalidate; });
  const build = button("Build graph", () => {
    graph = buildStateRules(ruleSelects.map(([, input]) => input.value));
    if (!graph) return status("Choose a valid destination for every rule.");
    state = "Idle"; history = ["Idle"]; actions.forEach(action => { action.disabled = false; }); draw();
    status("Graph built. Try Wave, Ask and Finish. Aim for Idle → Greet → Explain → Idle.");
  });
  const check = button("Check graph", () => {
    if (!graph) return status("Build a graph first.");
    status(stateTrace(graph).join(",") === "Idle,Greet,Explain,Idle" ?
      "Correct graph. Now test an out-of-order event and explain why it stays in the same state." :
      "Not yet. Check each destination and test again.");
  });
  controls.append(...actions, check);
  workspace.append(el("p", "Goal: make Wave greet the visitor, Ask explain the lesson, and Finish return to Idle."),
    config, build, controls, output); draw();
}

function unity(workspace) {
  const config = group(), axes = ["X", "Y", "Z"];
  const values = Array.from({ length: 11 }, (_, i) => i - 5);
  const pos = axes.map(axis => select("Position " + axis, values, 0));
  const yaw = select("Y rotation (degrees)", [0, 90, 180, 270], 0);
  const scale = axes.map(axis => select("Scale " + axis, [1, 2, 3], 1));
  config.append(...pos.map(([wrap]) => wrap), yaw[0], ...scale.map(([wrap]) => wrap));
  const output = visual(), summary = el("p"), svg = diagram();
  output.append(svg, summary);
  function read() {
    return { position: pos.map(([, v]) => Number(v.value)), turn: Number(yaw[1].value),
      size: scale.map(([, v]) => Number(v.value)) };
  }
  function draw() {
    const { position, turn, size } = read();
    if (!validateTransform(position, turn, size)) return status("Choose valid bounded transform values.");
    const [x, y, z] = position;
    const cx = 120 + x * 10, cy = 76 - z * 10;
    const w = size[0] * 10, h = size[2] * 10;
    svg.replaceChildren(svgElement("text", { x: 8, y: 13 }, "Top view: X / Z"),
      svgElement("line", { x1: 45, y1: 76, x2: 195, y2: 76, class: "axis" }),
      svgElement("line", { x1: 120, y1: 18, x2: 120, y2: 135, class: "axis" }),
      svgElement("text", { x: 200, y: 80 }, "+X"), svgElement("text", { x: 122, y: 26 }, "+Z"),
      svgElement("rect", { x: cx-w/2, y: cy-h/2, width: w, height: h, transform: "rotate(" + turn + " " + cx + " " + cy + ")", class: "shape" }),
      svgElement("circle", { cx, cy, r: 2, fill: "currentColor" }),
      svgElement("text", { x: 10, y: 159 }, "Height position Y: " + y + "; scale Y: " + size[1]));
    summary.textContent = "Position (" + position.join(", ") + "), Y rotation " + turn + "°, Scale (" + size.join(", ") + ").";
  }
  [...pos, yaw, ...scale].forEach(([, input]) => { input.onchange = () => { draw(); status("Transform updated."); }; });
  workspace.append(el("p", "Target: position (2, 1, -1), Y rotation 90°, scale (2, 1, 1). Move, turn, and resize the exhibit."),
    config, button("Check target", () => {
      const { position, turn, size } = read();
      status(matchesExhibit(position, turn, size) ? "Target matched. Try moving to (-2, 2, 1), then restore the target." :
        "Not yet. Compare your position, rotation and scale with the target.");
    }), output); draw();
}

function download(blob,name) {
  if (!blob) return status("Couldn't create the download. Try again.");
  const url=URL.createObjectURL(blob),a=el("a");
  a.href=url; a.download=name; document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  status("Download created: "+name+". Keep it in your approved local folder.");
}

function studio(workspace) {
  workspace.append(el("p", "Keep space ahead of the circle. Each scene starts where the last ends. Repeat a destination to hold. Describe the action in 80 characters or fewer. Leave out names and personal details."));
  const controls = ["Roll to the middle", "Wait a moment", "Roll to the right"].map((text, i) => {
    const box = el("fieldset"), grid = group(), legend = el("legend");
    const [position, target] = select("Finish", ["Left", "Middle", "Right"], i === 2 ? "Right" : "Middle");
    const [duration, seconds] = select("Seconds", [1, 2, 3, 4, 5], i === 1 ? 1 : 2);
    const label = el("label", "Caption"), caption = el("input");
    caption.maxLength = 80; caption.required = true; caption.autocomplete = "off"; caption.value = text;
    label.append(caption); grid.append(position, duration); box.append(legend, grid, label);
    workspace.append(box);
    for (const input of [target, seconds, caption]) input.oninput = update;
    return { target, seconds, caption, legend };
  });
  const view = visual(), svg = diagram(), label = el("label", "Frame at 24 fps"), frame = el("input");
  frame.type = "range"; frame.min = "0"; frame.value = "0"; frame.oninput = draw;
  const description = el("p");
  description.setAttribute("aria-live", "polite");
  label.append(frame); view.append(svg, label, description);
  let project;
  const save = button("Download project JSON", () => {
    if (project) download(new Blob([JSON.stringify(project, null, 2) + "\n"], { type: "application/json" }), "EduOS-scenes.json");
  });
  workspace.append(view, save, el("p", "Reset or leaving clears your work. The downloaded file is a local scene plan only."));
  function update() {
    project = sceneProject(controls.map(({ target, seconds, caption }) => ({
      x: [40, 120, 200][target.selectedIndex], seconds: Number(seconds.value), caption: caption.value
    })));
    controls.forEach(({ legend }, i) => {
      const scene = project?.scenes[i];
      legend.textContent = `Scene ${i + 1}` + (scene ? ` · frames ${scene.startFrame}–${scene.endFrame - 1}` : "");
    });
    frame.disabled = save.disabled = !project;
    if (!project) {
      svg.replaceChildren(); description.textContent = "Enter a caption for every scene to preview and download."; return;
    }
    frame.max = String(project.scenes.at(-1).endFrame - 1);
    draw();
  }
  function draw() {
    const n = Number(frame.value), sample = sampleProject(project, n);
    svg.replaceChildren(svgElement("line", { x1: 12, y1: 106, x2: 228, y2: 106 }),
      svgElement("circle", { cx: sample.x, cy: 85, r: 20, fill: "#eab542" }));
    description.textContent = `Frame ${n} · Range 0–${frame.max} · Circle at ${Math.round(sample.x / 2.4)}% from left · ${sample.caption}`;
  }
  update();
}

function timeline(workspace) {
  const config = group(), selections = ["Question seconds", "Demonstrate seconds", "Review seconds"]
    .map(label => select(label, [1, 2, 3, 4, 5], 1));
  const fps = select("Frames per second", [12, 24, 30], 24);
  config.append(...selections.map(([wrap]) => wrap), fps[0]);
  const output = visual(), ranges = el("ol"), frameText = el("p"),
    caption = el("p"), svg = diagram();
  const scrub = el("input");
  scrub.type = "range"; scrub.min = "0"; scrub.value = "0"; scrub.disabled = true;
  const label = el("label", "Preview frame"); label.append(scrub);
  output.append(ranges, label, frameText, caption, svg);
  let built = null;
  function draw() {
    if (!built) {
      ranges.replaceChildren(); frameText.textContent = "Build a timeline before previewing.";
      caption.textContent = ""; svg.replaceChildren(); return;
    }
    const frame = Number(scrub.value), scene = sceneAtFrame(built, frame);
    if (!scene) return;
    frameText.textContent = "Frame " + frame + " of " + (built.at(-1).endFrame - 1) + " — " + scene.title;
    const k = built.indexOf(scene);
    caption.textContent = ["What happens when we split a shape into equal parts?",
      "The four equal parts are visible.", "Point to one part and explain why it is a quarter."][k];
    svg.replaceChildren(svgElement("rect", { x: 45, y: 45, width: 150, height: 80, class: "shape" }));
    if (k > 0) for (let i = 1; i < 4; i++) svg.append(svgElement("line",
      { x1: 45 + i * 37.5, y1: 45, x2: 45 + i * 37.5, y2: 125, class: "shape" }));
    if (k === 2) svg.append(svgElement("text", { x: 64, y: 92, "text-anchor": "middle" }, "¼"));
  }
  [...selections, fps].forEach(([, input]) => { input.onchange = () => {
    built = null; scrub.disabled = true; draw(); status("Build the changed timeline before previewing.");
  }; });
  scrub.oninput = draw;
  workspace.append(el("p", "Build Question = 2 seconds, Demonstrate = 5 seconds, Review = 3 seconds at 24 fps. Verify frame 48 begins Demonstrate and frame 168 begins Review."),
    config, button("Build timeline", () => {
      built = makeTimeline(selections.map(([, input]) => Number(input.value)), Number(fps[1].value));
      if (!built) return status("Choose valid durations.");
      ranges.replaceChildren(...built.map(s => el("li", s.title + ": " + s.startFrame + " to " + (s.endFrame - 1) + " (end exclusive: " + s.endFrame + ")")));
      scrub.max = String(built.at(-1).endFrame - 1); scrub.value = "0"; scrub.disabled = false; draw();
      status("Timeline built. Scrub the frame slider; each visual and caption changes at the same boundary.");
    }), button("Check timing", () => {
      if (!built) return status("Build the timeline first.");
      status(built[0].endFrame === 48 && built[1].endFrame === 168 && built[2].endFrame === 240 && Number(fps[1].value) === 24 ?
        "Correct: 240 frames, with scene boundaries at 48 and 168." : "Not yet. Compare your frame rate and scene lengths with the goal.");
    }), output); draw();
}

function effects(workspace) {
  let frames = createEffect();
  const coords = Array.from({length:frameSize},(_,i)=>i);
  const [presetLabel,preset] = select("Starting drawing",["Blank","Star bloom","Sparkle ring"],"Blank");
  const [inkLabel,ink] = select("Ring color",ringColors,"Teal");
  const [spreadLabel,spread] = select("Ring spread",ringSpreads,"Wide");
  const ringOptions = group();
  ringOptions.append(inkLabel,spreadLabel);
  ringOptions.hidden = true;
  preset.onchange = () => { ringOptions.hidden = preset.value !== "Sparkle ring"; };
  const [xLabel,x] = select("Pixel X (column)",coords,3);
  const [yLabel,y] = select("Pixel Y (row)",coords,3);
  const [colorLabel,color] = select("Pixel color",Object.keys(palette),"Gold");
  const [fpsLabel,fps] = select("Frames per second in export",[4,8,12],8);
  const config = group(); config.append(presetLabel,xLabel,yLabel,colorLabel,fpsLabel);
  const output = visual(), canvas = el("canvas"), summary = el("p"), frameText = el("p");
  canvas.width=canvas.height=frameSize; canvas.className="fx-preview";
  canvas.setAttribute("role","img"); canvas.setAttribute("aria-label","Pixel art preview");
  const scrub=el("input"); scrub.type="range"; scrub.min="0"; scrub.max=String(frameCount-1); scrub.step="1"; scrub.value="0";
  const scrubLabel=el("label","Preview frame"); scrubLabel.append(scrub);
  output.append(scrubLabel,frameText,canvas,summary);
  function paint(target,pixels,width,height) {
    const ctx=target.getContext("2d"); if (!ctx) return false;
    ctx.clearRect(0,0,width,height);
    pixels.forEach((name,i)=>{if(palette[name]) {ctx.fillStyle=palette[name];ctx.fillRect(i%width,Math.floor(i/width),1,1);}});
    return true;
  }
  function draw() {
    const i=Number(scrub.value),px=Number(x.value),py=Number(y.value);
    if (!frames[i] || x.value==="" || y.value==="" || !coords.includes(px) || !coords.includes(py)) return;
    if (!paint(canvas,frames[i],frameSize,frameSize)) return status("Preview not available. Use the paper alternative.");
    frameText.textContent="Frame "+(i+1)+" of "+frameCount;
    const name=frames[i][py*frameSize+px],count=frames[i].filter(v=>v!=="Transparent").length;
    summary.textContent="Pixel ("+px+", "+py+"): "+name+". Painted pixels in this frame: "+count+".";
    canvas.setAttribute("aria-label","Frame "+(i+1)+", "+count+" painted pixels");
  }
  [x,y].forEach(input=>{input.onchange=draw;}); scrub.oninput=draw;

  const loadStart=button("Load starting drawing and replace all four frames",()=>{
    const fresh=createEffect(preset.value,ink.value,spread.value); if(!fresh)return status("Choose a valid starting drawing.");
    frames=fresh;scrub.value="0";draw();status(preset.value === "Sparkle ring" ? "Loaded "+ink.value+" ring. "+(spread.value === "Wide" ? "Each step moves one square outward." : "Frames 2 and 3 hold the same pose.") : "Starting drawing loaded. Previous frame edits were cleared.");
  });
  const place=button("Place pixel",()=>{
    if (x.value===""||y.value===""||!editEffect(frames,Number(scrub.value),Number(x.value),Number(y.value),color.value))
      return status("Choose a valid frame, pixel coordinate and color.");
    draw();status("Pixel updated in this frame only.");
  });
  const png=button("Download PNG strip",()=>{
    const placement=effectPlacement(frames,Number(fps.value)),pixels=effectStrip(frames);
    if(!placement||!pixels)return status("Choose a valid frame rate.");
    const sheet=el("canvas");sheet.width=placement.width;sheet.height=placement.height;
    if(!paint(sheet,pixels,sheet.width,sheet.height))return status("Couldn't draw the PNG. Try the paper alternative.");
    sheet.toBlob(blob=>download(blob,placement.image),"image/png");
  });
  const json=button("Download frame JSON",()=>{
    const placement=effectPlacement(frames,Number(fps.value));
    if(!placement)return status("Choose a valid frame rate.");
    download(new Blob([JSON.stringify(placement,null,2)+"\n"],{type:"application/json"}),"EduOS-effects.json");
  });
  const controls=group(); controls.append(loadStart,place,png,json);
  workspace.append(el("p","Goal: compare a steady expansion with a held beat. Choose Sparkle ring and try each spread. Changing options keeps your edits until you load a drawing. Transparent erases a pixel. Re-export both files after changing your frames or rate."),
    config,ringOptions,controls,output,el("p","The strip is 32 by 8 pixels. Four rectangles begin at X = 0, 8, 16, 24; Y = 0. Metadata uses pixel coordinates from the top-left, and each frame's end is exclusive."));
  draw();
}

const requested = new URLSearchParams(location.search).get("lab");
if (Object.hasOwn(instructions, requested)) {
  const info = instructions[requested], panel = by("lab"), workspace = by("workspace");
  panel.hidden = false; by("lab-intro").hidden = true;
  by("lab-title").textContent = info.title; by("lab-objective").textContent = info.objective;
  by("lab-setup").textContent = info.setup; by("native-setup").textContent = info.native; by("paper").textContent = info.paper;
  if (info.link) {
    const link = el("a", info.link[0]); link.href = info.link[1]; link.target = "_blank"; link.rel = "noopener noreferrer nofollow";
    by("native-reference").append(link, el("span", " (External reference only. EduOS sends no student information.)"));
  }
  for (const a of document.querySelectorAll("nav a"))
    if (new URLSearchParams(new URL(a.href).search).get("lab") === requested) a.setAttribute("aria-current", "page");
  const start = by("start");
  start.onclick = () => {
    workspace.replaceChildren(); workspace.hidden = false;
    if (requested === "studio") studio(workspace);
    else if (requested === "rive") rive(workspace);
    else if (requested === "unity") unity(workspace);
    else if (requested === "timeline") timeline(workspace);
    else if (requested === "effects") effects(workspace);
    const first = workspace.querySelector("select");
    start.textContent = "Reset workspace"; status("Workspace ready. Your previous practice in this tab was cleared.");
    first?.focus();
  };
}
