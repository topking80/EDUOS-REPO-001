const letters = ["A", "B", "C"];
const indexes = ["0", "1", "2"];
const positions = ["First", "Second", "Third"];
const samples = {
  evidence: {
    label: "Sort evidence and interpretation",
    prompt: "A school newspaper says 24 books were checked out on Monday. Sort the three statements.",
    items: [
      "The report says 24 books were checked out on Monday.",
      "Students must have borrowed books to prepare for a test.",
      "The number reported is for Monday, not for the whole week.",
    ],
    key: ["evidence", "interpretation", "evidence"],
    explanation: "A and C can be checked directly against the report. B gives a reason the report does not establish.",
  },
  sequence: {
    label: "Put steps in order",
    prompt: "Order the steps for adding a sourced quotation to a report.",
    items: [
      "Explain how the quotation supports your point.",
      "Choose a quotation that addresses your point.",
      "Put the quotation in your report and cite the source.",
    ],
    key: ["1", "2", "0"],
    explanation: "Choose the evidence first. Then quote and cite it before explaining why it matters.",
  },
  compare: {
    label: "Compare three options",
    prompt: "All three seeds germinated. Which changed the most in stem length over one week?",
    items: ["Plant A: 2 cm to 7 cm.", "Plant B: 5 cm to 8 cm.", "Plant C: 4 cm to 8 cm."],
    key: ["0"],
    explanation: "Plant A grew 5 cm, compared with 3 cm for B and 4 cm for C. Compare the changes, not just the final lengths.",
  },
};
const categories = {evidence: "Direct evidence", interpretation: "Interpretation"};
const itemChoices = Object.fromEntries(indexes.map((id, i) => [id, "Item " + letters[i]]));
const instruction = {
  evidence: "Mark each item as direct evidence or interpretation.",
  sequence: "Write the letters in order, using each once.",
  compare: "Choose one item and explain why it fits.",
};
const bounded = (s, n) => typeof s === "string" && s.trim().length > 0 && s.length <= n;

function validAnswers(kind, values) {
  if (!Array.isArray(values)) return false;
  if (kind === "evidence") return values.length === 3 && values.every(x => Object.hasOwn(categories, x));
  if (kind === "sequence") return values.length === 3 && new Set(values).size === 3 && values.every(x => indexes.includes(x));
  return kind === "compare" && values.length === 1 && indexes.includes(values[0]);
}
export function validatePractice(p) {
  if (!p || !Object.hasOwn(samples, p.kind) || !bounded(p.prompt, 320) ||
      !bounded(p.explanation, 420) || !Array.isArray(p.items) || p.items.length !== 3 ||
      !p.items.every(x => bounded(x, 180)) ||
      new Set(p.items.map(x => x.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " "))).size !== 3 ||
      !validAnswers(p.kind, p.key)) return null;
  return { kind: p.kind, prompt: p.prompt.trim(), items: p.items.map(x => x.trim()),
    key: [...p.key], explanation: p.explanation.trim() };
}
export function checkPractice(p, responses) {
  const exercise = validatePractice(p);
  if (!exercise || !validAnswers(exercise.kind, responses)) return "incomplete";
  return responses.every((answer, i) => answer === exercise.key[i]) ? "correct" : "retry";
}
export function practiceCopy(p, teacher) {
  const exercise = validatePractice(p);
  if (!exercise) return "";
  const {kind, prompt, items, key, explanation} = exercise;
  const paper = ["Practice: " + samples[kind].label, prompt, instruction[kind],
    ...items.map((item, i) => letters[i] + ". " + item)];
  if (teacher) {
    const answer = kind === "evidence" ? key.map((x, i) => letters[i] + ": " + categories[x]).join("; ")
      : key.map(x => letters[Number(x)]).join(" → ");
    paper.push("Practice answer (teacher only): " + answer, explanation);
  }
  return paper.join("\n");
}
const node = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });
function select(label, options) {
  const control = node("select"), row = node("label", label);
  control.add(new Option("Choose an option", ""));
  for (const [id, name] of Object.entries(options)) control.add(new Option(name, id));
  row.append(control);
  return [row, control];
}
function answerInputs(parent, kind, items) {
  let labels;
  if (kind === "evidence") labels = letters.map((letter, i) => items ? letter + ". " + items[i] : "Item " + letter + " category");
  else if (kind === "sequence") labels = positions.map(x => x + " item");
  else labels = ["Best option"];
  return labels.map(label => {
    const [row, control] = select(label, kind === "evidence" ? categories : itemChoices);
    parent.append(row);
    return control;
  });
}
export function practiceEditor(root, notice) {
  const mode = root.querySelector("#practiceKind");
  const panel = root.querySelector("#practiceFields"), answers = root.querySelector("#practiceAnswers");
  const prompt = root.querySelector("#practicePrompt"), explanation = root.querySelector("#practiceExplanation");
  const items = [...root.querySelectorAll(".practice-item")];
  let choices = [];
  function update(key = []) {
    const kind = mode.value;
    panel.hidden = !kind;
    answers.replaceChildren();
    choices = kind ? answerInputs(answers, kind) : [];
    choices.forEach((x, i) => { x.value = key[i] ?? ""; });
    // Setting an unknown value removes the selection; keep the visible placeholder.
    choices.forEach(x => { if (x.selectedIndex < 0) x.value = ""; });
  }
  mode.addEventListener("change", () => update());
  root.querySelector("#practiceSample").addEventListener("click", () => {
    if ([prompt, ...items, explanation].some(x => x.value.trim())) {
      notice("The example won't overwrite your prompt, items or explanation.", true);
      return;
    }
    const sample = samples[mode.value];
    if (!sample) return;
    prompt.value = sample.prompt;
    items.forEach((x, i) => { x.value = sample.items[i]; });
    explanation.value = sample.explanation;
    update(sample.key);
    notice("Example added. Review and edit it before previewing.");
  });
  return {
    read() {
      return mode.value ? validatePractice({kind: mode.value, prompt: prompt.value,
        items: items.map(x => x.value), key: choices.map(x => x.value), explanation: explanation.value}) : null;
    },
    validate() {
      if (!mode.value || this.read()) return true;
      notice("Complete the practice prompt, three different items, the answer, and an explanation. In a sequence, use each item once.", true);
      mode.focus();
      return false;
    },
    load(saved) {
      const p = validatePractice(saved);
      mode.value = p?.kind ?? "";
      prompt.value = p?.prompt ?? "";
      explanation.value = p?.explanation ?? "";
      items.forEach((x, i) => { x.value = p?.items[i] ?? ""; });
      update(p?.key);
    },
  };
}
export function renderPractice(p) {
  const exercise = validatePractice(p);
  if (!exercise) return null;
  const {kind, prompt, items, explanation} = exercise;
  const section = node("section"), heading = node("h3", "Practice: " + samples[kind].label);
  const list = node("ol");
  list.type = "A";
  for (const item of items) list.append(node("li", item));
  section.append(heading, node("p", prompt), node("p", instruction[kind]));
  const inputs = node("div");
  inputs.className = "practice-response no-print";
  if (kind !== "evidence") section.append(list);
  else {
    list.className = "practice-paper";
    section.append(list);
  }
  const choices = answerInputs(inputs, kind, items);
  const feedback = node("p"), check = node("button", "Check practice");
  feedback.setAttribute("role", "status");
  check.type = "button";
  check.addEventListener("click", () => {
    const result = checkPractice(exercise, choices.map(x => x.value));
    feedback.textContent = result === "correct" ? "Correct. " + explanation
      : result === "retry" ? "Not yet. Review the prompt and try again."
      : kind === "sequence" ? "Choose a different item for each of the three positions."
      : "Make a choice in each field before checking.";
  });
  for (const choice of choices) choice.addEventListener("change", () => { feedback.textContent = ""; });
  inputs.append(check, feedback);
  section.append(inputs);
  return section;
}
