import { lessonOmissions, sourceLabel, lessonText, sourceCollectionText, editableRtf } from "./lesson-export.js";
import { storyboardEditor, renderStoryboard, stopStoryboard, disposeStoryboard } from "./lesson-storyboard.js";
import { practiceEditor, renderPractice } from "./lesson-practice.js";
import { activities, activityText, renderActivity, stopActivityAudio } from "./lesson-activities.js";
import { bookLinks, reviewedBook } from "./lesson-book-discovery.js";
const C = [
  {
    id: "magi",
    title: "The Gift of the Magi",
    org: "Project Gutenberg",
    subject: "English language arts",
    kind: "Short story",
    rights: "U.S. public-domain text",
    url: "https://www.gutenberg.org/ebooks/7256",
    policy: "https://www.gutenberg.org/policy/license",
    description: "Trace what the reader learns about the two gifts and when.",
  },
  {
    id: "waves",
    title: "Breaking Waves",
    org: "Smithsonian Open Access",
    subject: "Visual arts",
    kind: "Artwork",
    rights: "CC0 image",
    url: "https://www.si.edu/object/breaking-waves%3Afsg_F1905.276",
    policy: "https://www.si.edu/openaccess/faq",
    description: "Study how Hokusai suggests motion through line and negative space.",
  },
  {
    id: "rights",
    title: "The Bill of Rights",
    org: "National Archives",
    subject: "Social studies",
    kind: "Primary source",
    rights: "U.S. public-domain document text",
    url: "https://www.archives.gov/founding-docs/bill-of-rights-transcript",
    policy: "https://www.archives.gov/founding-docs/downloads",
    description: "Distinguish a claim about rights from the text that supports it.",
  },
  {
    id: "ratio",
    title: "Interpreting graphs of proportional relationships",
    org: "Khan Academy",
    subject: "Mathematics",
    kind: "Practice",
    rights: "Link only in this prototype",
    url: "https://www.khanacademy.org/e/interpreting-graphs-of-proportional-relationships",
    policy:
      "https://support.khanacademy.org/hc/en-us/articles/202262954-Can-I-use-Khan-Academy-s-videos-name-materials-links-in-my-project",
    description: "Read a graph and interpret a point and the unit rate.",
  },
  {
    id: "seasons",
    title: "Reasons for the seasons",
    org: "TED-Ed",
    subject: "Science",
    kind: "Video",
    rights: "Link only in this prototype",
    url: "https://ed.ted.com/lessons/reasons-for-the-seasons-rebecca-kaplan",
    policy: "https://www.ted.com/about/our-organization/our-policies-terms/ted-talks-usage-policy",
    description: "Connect Earth’s axial tilt to differences in sunlight and seasons.",
  },
  // Additional subject links and policy pages reviewed 2026-12-22; no reuse grant implied.
  {
    id: "spanish",
    title: "Diccionario de la lengua española",
    org: "Real Academia Española",
    subject: "World languages",
    kind: "Dictionary",
    rights: "Link only · definitions not copied",
    url: "https://dle.rae.es/",
    policy: "https://www.rae.es/aviso-legal",
    description: "Compare meanings and choose the one that fits an original Spanish sentence.",
  },
  {
    id: "csf",
    title: "Computer Science Fundamentals",
    org: "Code.org / CodeAI",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · no account or import through EduOS",
    url: "https://code.org/en-US/curriculum/computer-science-fundamentals",
    policy: "https://code.org/en-US/terms-of-service",
    description: "Plan an original unplugged activity about sequencing and finding errors.",
  },
  {
    id: "jukebox",
    title: "National Jukebox: popular music",
    org: "Library of Congress · Citizen DJ",
    subject: "Music",
    kind: "Historical audio collection",
    rights: "Link only · review each recording before class",
    url: "https://citizen-dj.labs.loc.gov/loc-jukebox-popular/use/",
    policy: "https://www.loc.gov/collections/national-jukebox/about-this-collection/rights-and-access/",
    description: "Compare rhythmic patterns in a teacher-selected, age-appropriate recording.",
  },
  {
    id: "movement",
    title: "Classroom Physical Activity",
    org: "Centers for Disease Control and Prevention",
    subject: "Physical education",
    kind: "Teacher planning guide",
    rights: "Link only · free at CDC · no CDC endorsement of EduOS",
    url: "https://www.cdc.gov/physical-activity-education/physical-activity-plan/classroom-physical-activity.html",
    policy: "https://www.cdc.gov/other/agencymaterials.html",
    description: "Design an inclusive movement break with teacher-approved adaptations.",
  },
  {
    id: "healthinfo",
    title: "Evaluating Health Information",
    org: "MedlinePlus · National Library of Medicine",
    subject: "Health",
    kind: "Information literacy guide",
    rights: "Link only · review source and linked material rights",
    url: "https://medlineplus.gov/evaluatinghealthinformation.html",
    policy: "https://medlineplus.gov/about/using/usingcontent/",
    description: "Compare the evidence and purpose behind fictional health information claims.",
  },
  {
    id: "careers",
    title: "Occupational Outlook Handbook",
    org: "U.S. Bureau of Labor Statistics",
    subject: "Career and technical education",
    kind: "Career reference",
    rights: "Link only · review third-party photos separately",
    url: "https://www.bls.gov/ooh/",
    policy: "https://www.bls.gov/ooh/about/ooh-developer-info.htm",
    description: "Compare training paths and work activities for teacher-selected occupations.",
  },
  // Teacher-selected link-only references reviewed 2026-12-25; exercises are original and offline.
  {
    id: "python-foundations",
    title: "30 Days of Python",
    org: "Asabeneh",
    subject: "Computer science",
    kind: "Teacher programming reference",
    rights: "Link only · reuse not reviewed",
    url: "https://github.com/Asabeneh/30-Days-Of-Python",
    policy: "https://github.com/Asabeneh/30-Days-Of-Python",
    description: "Practice variables, conditions and loops with fictional data.",
  },
  {
    id: "python-tests",
    title: "Exercism Python",
    org: "Exercism",
    subject: "Computer science",
    kind: "Teacher practice reference",
    rights: "Link only · MIT repository; check incorporated material",
    url: "https://github.com/exercism/python",
    policy: "https://github.com/exercism/python/blob/main/LICENSE",
    description: "Design original tests before writing a solution.",
  },
  {
    id: "python-projects",
    title: "Python Mini Projects",
    org: "Python-World",
    subject: "Career and technical education",
    kind: "Archived project idea reference",
    rights: "Link only · archived; do not execute unreviewed code",
    url: "https://github.com/Python-World/python-mini-projects",
    policy: "https://github.com/Python-World/python-mini-projects",
    description: "Plan a bounded original project with a local fictional fixture.",
  },
  {
    id: "llm-basics",
    title: "Introduction to Large Language Models",
    org: "Google for Developers",
    subject: "Computer science",
    kind: "Teacher AI literacy reference",
    rights: "Link only · review page-specific reuse terms",
    url: "https://developers.google.com/machine-learning/crash-course/llm/index",
    policy: "https://developers.google.com/terms/site-policies",
    description: "Explore context, uncertainty and grounding without a live model.",
  },
  {
    id: "agent-workflows",
    title: "Building effective AI agents",
    org: "Anthropic",
    subject: "Career and technical education",
    kind: "Teacher agent-design reference",
    rights: "Link only · no model or API access",
    url: "https://www.anthropic.com/research/building-effective-agents",
    policy: "https://www.anthropic.com/legal",
    description: "Rehearse bounded tools, approval and independent checks on paper.",
  },
  {
    id: "context-vocabulary",
    title: "Readlang features",
    org: "Readlang",
    subject: "World languages",
    kind: "Teacher vocabulary workflow reference",
    rights: "Link only · no account, extension or student-text transfer",
    url: "https://readlang.com/features",
    policy: "https://readlang.com/termsOfService",
    description: "Use context clues and teacher-authored vocabulary cards offline.",
  },
  {
    id: "print-design",
    title: "Design Guide for Printify's Product Creator",
    org: "Printify",
    subject: "Visual arts",
    kind: "Teacher print-design reference",
    rights: "Link only · no supplier account, upload or order",
    url: "https://printify.com/guide/design-guide/",
    policy: "https://printify.com/intellectual-property-policy/",
    description: "Plan an original school-spirit mockup and printable proof.",
  },
  // Language references reviewed 2026-12-25; teacher-approved paper lessons.
  {
    id: "javascript-mdn",
    title: "JavaScript: Loops and iteration",
    org: "MDN Web Docs",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Loops_and_iteration",
    policy: "https://developer.mozilla.org/en-US/docs/MDN/Writing_guidelines/Attrib_copyright_license",
    description: "Follow a loop over a fictional list and check its output.",
  },
  {
    id: "java-basics",
    title: "Java Language Basics",
    org: "Dev.java (Oracle)",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://dev.java/learn/language-basics/",
    policy: "https://www.oracle.com/legal/terms/",
    description: "Use typed variables and branching to classify fictional measurements.",
  },
  {
    id: "csharp-loops",
    title: "C#: Iteration statements",
    org: "Microsoft Learn",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://learn.microsoft.com/en-us/dotnet/csharp/fundamentals/statements/iteration",
    policy: "https://learn.microsoft.com/en-us/legal/termsofuse",
    description: "Use foreach to accumulate values in a fictional collection.",
  },
  {
    id: "cpp-for",
    title: "C++: for statement",
    org: "Microsoft Learn C++ reference",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://learn.microsoft.com/en-us/cpp/cpp/for-statement-cpp",
    policy: "https://learn.microsoft.com/en-us/legal/termsofuse",
    description: "Recognize loop bounds and off-by-one errors.",
  },
  {
    id: "rust-mutability",
    title: "Rust: Variables and Mutability",
    org: "The Rust Project",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://doc.rust-lang.org/stable/book/ch03-01-variables-and-mutability.html",
    policy: "https://github.com/rust-lang/book/blob/main/LICENSE-MIT",
    description: "Decide which fictional values should remain fixed or be updated.",
  },
  {
    id: "go-flow",
    title: "A Tour of Go: Flow control",
    org: "The Go Project",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://go.dev/tour/flowcontrol",
    policy: "https://go.dev/copyright",
    description: "Use Go loop syntax to trace a fictional packing counter.",
  },
  {
    id: "dart-loops",
    title: "Dart: Loops",
    org: "Dart documentation",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://dart.dev/language/loops",
    policy: "https://dart.dev/terms",
    description: "Trace Dart for-in using fictional app counters.",
  },
  {
    id: "swift-flow",
    title: "Swift: Control Flow",
    org: "Swift language documentation",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://docs.swift.org/swift-book/LanguageGuide/ControlFlow.html",
    policy: "https://github.com/swiftlang/swift-book/blob/main/LICENSE.txt",
    description: "Trace a range and compare inclusive and half-open bounds.",
  },
  {
    id: "kotlin-conditions",
    title: "Kotlin: Conditions and loops",
    org: "Kotlin documentation",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://kotlinlang.org/docs/control-flow.html",
    policy: "https://kotlinlang.org/docs/contribute.html",
    description: "Trace a conditional expression that selects a fictional label.",
  },
  // Link-only CTE reference reviewed 2026-12-26; no hardware exercise.
  {
    id: "plc-bit-logic",
    title: "Bit Instructions",
    org: "Rockwell Automation · Studio 5000 Logix Designer",
    subject: "Career and technical education",
    kind: "Teacher PLC logic reference",
    rights: "Link only · original paper activity; no equipment, software or account required",
    url: "https://www.rockwellautomation.com/en-us/docs/studio-5000-logix-designer/38-01/contents-ditamap/instruction-set/bit-instructions1.html",
    policy: "https://www.rockwellautomation.com/en-us/company/about-us/legal-notices.html",
    description: "Trace Boolean ladder logic with fictional bits, not physical devices.",
  },
  {
    id: "sql-select",
    title: "SQL: Querying a Table",
    org: "PostgreSQL documentation",
    subject: "Computer science",
    kind: "Teacher curriculum reference",
    rights: "Link only · original offline activity; no account or downloads",
    url: "https://www.postgresql.org/docs/current/tutorial-select.html",
    policy: "https://www.postgresql.org/about/licence/",
    description: "Read a fictional table and predict query results without a database.",
  },
  {
    id: "ocw-rate",
    title: "Single Variable Calculus",
    org: "MIT OpenCourseWare",
    subject: "Mathematics",
    kind: "18.01SC · Fall 2010 · checked 2026-12-28",
    rights: "Link only · CC BY-NC-SA 4.0 unless otherwise noted. Check individual credits.",
    url: "https://ocw.mit.edu/courses/18-01sc-single-variable-calculus-fall-2010/",
    policy: "https://ocw.mit.edu/pages/privacy-and-terms-of-use/",
    description: "Grade 12 calculus: preview differentiation before leading a paper or spoken activity on changing slopes.",
  },
];
const samples = {
  "ocw-rate": {
    title: "How fast does a square grow?",
    grade: "12",
    objective: "Estimate the instantaneous rate of change of area as a square’s side length increases.",
    plan: "Model area as side length squared. Read each interval aloud or print the directions. Ask pairs to compare their estimates and explain the units. No website or account needed.",
    student: "Start with a square of side 3 cm. On paper or aloud, compare increasing the side to 4, 3.5 and 3.1 cm. For each change, divide the increase in area by the increase in side length. What rate do the results approach as the increase shrinks toward zero?",
    exit: "Predict the instantaneous rate for a side of 5 cm. Explain your reasoning.",
    key: "The average rates are 7, 6.5 and 6.1 square centimetres per centimetre. At side 3, the rate approaches 6. For side s and positive increase h, the ratio simplifies to 2s + h, so the rate at side 5 is 10.",
  },
  magi: {
    title: "When both gifts surprise us",
    grade: "8",
    objective: "Explain how the ending creates irony using evidence from the story.",
    plan: "5 min: Predict what makes a gift valuable. 15 min: Read the story. 15 min: Compare what each character knows before the gift exchange. 10 min: Write and discuss the exit response.",
    student:
      "Read the story. Make a two-row chart for Della and Jim: what each sells, what each buys, and when the reader finds out. Explain how the chart changes your first impression of the gifts.",
    exit: "Why are both gifts temporarily unusable? Explain how this twist reveals a shared motive. Cite one detail for each character.",
    key: "Della sells her hair for a watch chain; Jim sells his watch to buy combs. Each gives up the item that makes the other person’s gift useful. Look for two accurate details and a connection to love or sacrifice.",
  },
  waves: {
    title: "Making still ink move",
    grade: "7",
    objective: "Explain how line and empty space suggest motion, using two visible details.",
    plan: "5 min: Look quietly. 10 min: Collect observations before naming a mood. 15 min: Sketch two arrangements of curved marks with different gaps. 15 min: Compare and write.",
    student:
      "Open the Smithsonian image. Mark two places where repeated curves or gaps lead your eye. Sketch one small change that might make a wave look slower.",
    exit: "Which change in your sketch most affected the sense of motion? Compare it with one place in the original.",
    key: "Credit one locatable detail, one specific sketch change, and a plausible explanation of how it changes the viewer’s eye movement. Accept different readings tied to evidence.",
  },
  rights: {
    title: "What can the text support?",
    grade: "8",
    objective: "Distinguish words found in an amendment from an inference about its application.",
    plan: "5 min: Sort a claim and a supporting detail. 15 min: Read Amendments I and IV. 15 min: Annotate claim, evidence, and inference. 10 min: Discuss and complete exit ticket.",
    student:
      "Read Amendments I and IV. For each, identify one protection in your own words and record the words that support your interpretation. Label your paraphrase and direct evidence separately.",
    exit: "Which amendment mentions both speech and assembly? What words support your choice?",
    key: "Amendment I. It addresses freedom of speech and peaceful assembly. Credit correct identification and evidence from the amendment. This exercise asks about the text, not how courts apply it.",
  },
  ratio: {
    title: "What does one point tell us?",
    grade: "7",
    objective: "Interpret a unit rate and distinguish two proportional relationships.",
    plan: "5 min: Review axis labels. 10 min: Model a point and its meaning. 15 min: Work through the original recipe comparison below. 15 min: Optional Khan practice and exit question.",
    student:
      "Recipe A uses 6 cups of water for 2 cups of concentrate. Recipe B uses 8 cups of water for 4 cups of concentrate. Label the axes, graph each relationship through the origin, and explain which line is steeper.",
    exit: "For Recipe A, what does (1, 3) mean if x is concentrate and y is water? How much water would 5 cups of concentrate need?",
    key: "A uses 3 cups of water per cup of concentrate; B uses 2, so A is steeper. (1, 3) describes 1 cup of concentrate with 3 cups of water. Five cups of concentrate needs 15 cups of water.",
  },
  seasons: {
    title: "Two hemispheres, different seasons",
    grade: "6",
    objective: "Use a model to explain why the two hemispheres have opposite seasons.",
    plan: "5 min: Predict the cause of seasons. 10 min: Watch the linked video. 20 min: Draw and annotate two views of Earth six months apart. 10 min: Discuss and answer the exit question.",
    student:
      "After viewing the video, sketch Earth at two orbital positions about six months apart. Keep the axis pointed in the same direction on both sketches. Mark which hemisphere receives more direct sunlight in each position.",
    exit: "When the Northern Hemisphere is tilted toward the Sun, which hemisphere has winter, and why?",
    key: "The Southern Hemisphere has winter. It tilts away, receives less direct sunlight, and has shorter days. Credit a correctly labeled sketch and an explanation tied to tilt, not Earth–Sun distance.",
  },
  spanish: {
    title: "One word, two meanings",
    grade: "8",
    objective: "Use context to choose an appropriate meaning of a Spanish word.",
    plan: "5 min: Introduce context clues. 10 min: Model a dictionary search. 20 min: Students investigate two teacher-selected words and write original sentences. 10 min: Share and check meaning.",
    student: "Look up banco and planta in the linked dictionary. Write two original Spanish sentences for each word that make different meanings clear. Explain one clue in each sentence. Do not copy dictionary entries.",
    exit: "Write a new sentence with banco that clearly indicates a financial institution rather than a seat.",
    key: "Accept an original sentence where the context indicates money, savings or another banking activity. Check that the Spanish is comprehensible and context resolves the meaning.",
  },
  csf: {
    title: "Give a robot clear instructions",
    grade: "5",
    objective: "Predict the result of an ordered set of commands and correct one error.",
    plan: "5 min: Show a grid. 10 min: Model how to follow instructions. 20 min: Partners test paper command sequences. 10 min: Debug and compare.",
    student: "Draw a 4-by-4 grid. Start in the bottom-left square facing up. Write instructions to reach the top-right square using forward one square, turn right and turn left. Swap with a partner who follows your commands on paper, then revise one unclear instruction.",
    exit: "From the starting square, describe the moves to reach the square two rows above and one column to the right.",
    key: "Forward twice, turn right, forward once. Credit any equivalent legal route with unambiguous orientation. No outside account or code execution is needed.",
  },
  jukebox: {
    title: "Hear a pattern repeat",
    grade: "7",
    objective: "Identify a repeated rhythm and describe a deliberate variation.",
    plan: "5 min: Clap a steady beat. 10 min: Listen to a teacher-selected excerpt or a teacher-made rhythm. 20 min: Make two four-beat patterns. 10 min: Compare and explain.",
    student: "Listen to the excerpt the teacher has selected. Mark four beats on paper, then place a tap or rest on each. Create a second pattern by changing one beat. Perform or indicate the two patterns and explain the difference.",
    exit: "Which beat did you change, and how did it affect the pattern?",
    key: "Credit a four-beat pattern, one identifiable change, and an accurate explanation. Offer a visual or tactile beat alternative. Review historical recording content before any use.",
  },
  movement: {
    title: "Design a movement break for everyone",
    grade: "6",
    objective: "Explain how a movement activity can be adjusted for safe and inclusive participation.",
    plan: "5 min: Discuss safety and space. 10 min: Review the teacher-approved guide. 20 min: Groups plan and demonstrate one approved accessible movement break or a seated alternative. 10 min: Reflect.",
    student: "Design a brief, low-intensity movement break for a fictional classroom. Include a clear start, stop signal, and an accessible alternative. Your teacher approves the plan before anyone practices it. You may describe the movements instead of doing them.",
    exit: "Name one adaptation that helps a classmate participate without requiring them to explain any personal needs.",
    key: "Credit an appropriate alternative, clear stop signal, and a reason it supports participation. No fitness scores or personal health information needed.",
  },
  healthinfo: {
    title: "Check a health claim before sharing",
    grade: "8",
    objective: "Explain how the author, purpose, evidence and date affect the reliability of information.",
    plan: "5 min: Introduce source evaluation. 10 min: Review the linked guide. 20 min: Compare two fictional information cards. 10 min: Write a justified choice.",
    student: "Card A is an unsigned advertisement with no sources or date. Card B names its organization, gives a review date and links evidence. Compare both. Write two checks you would make before trusting either one. Do not provide personal health information.",
    exit: "Which feature of Card B makes it easier to verify, and what remains unknown?",
    key: "Named authorship, dated review and source links make verification easier but do not establish accuracy by themselves. Credit an additional check of evidence or expertise. This is information literacy, not medical advice.",
  },
  careers: {
    title: "Compare two career pathways",
    grade: "9",
    objective: "Identify differences in duties and education or training using a dated career reference.",
    plan: "5 min: Introduce workplace duties and training. 10 min: Model the handbook search. 20 min: Compare two teacher-selected occupations. 10 min: Discuss tradeoffs and submit.",
    student: "Open two occupation descriptions your teacher selected. Make a comparison chart for typical duties, training or education, and one question about the work. Record the date you consulted the source. Do not provide personal information.",
    exit: "Explain one difference in training requirements and one additional question you would research.",
    key: "Credit two accurate source-based comparisons, a date and a reasonable unanswered question. Do not infer a guarantee of wages, employment or admission.",
  },
  "python-foundations": {
    title: "Count items with Python",
    grade: "9",
    objective: "Trace a condition and loop and check the result against a prediction.",
    plan: "5 min: Predict a count. 10 min: Model a loop. 20 min: Trace three lists on paper or in a teacher-approved local Python interpreter. 10 min: Compare results.",
    student: "Count values greater than 5 in [2, 8, 5, 9]. Write a loop or trace each value on paper. Test an empty list and a list containing only 5. Use only the example numbers; no external code or account is needed.",
    exit: "Why should 5 not count? Give the expected result for [6, 5, 7].",
    key: "Counts: 2, 0, 0; exit count 2. Credit a strict greater-than condition and a count initialized to zero.",
  },
  "python-tests": {
    title: "Test a school-supply function",
    grade: "10",
    objective: "Choose normal, boundary and empty-input tests for a simple function.",
    plan: "5 min: Define the expected behavior. 10 min: Model a test table. 20 min: Write and trace a function or use a local interpreter. 10 min: Explain a failed case.",
    student: "Design a function that returns the number of nonempty boxes in a fictional list of box counts. Test [0, 2, 3], [], and [0, 0]. Do not download or run repository code; paper tracing is enough.",
    exit: "A function returns 1 for an empty list. What does that tell you?",
    key: "Expected results are 2, 0 and 0. The empty-list result breaks the specification; credit a correction to the initial count and a repeat test.",
  },
  "python-projects": {
    title: "Build a tiny inventory report",
    grade: "10",
    objective: "Design and verify a small program with a defined input and output.",
    plan: "5 min: Choose the output. 10 min: Outline steps. 20 min: Build on paper or run local teacher-approved code. 10 min: Compare expected and actual results.",
    student: "Use classroom-supply examples: pencils 8, erasers 3, rulers 5. Produce an alphabetical list and a total. Test with an empty inventory. Do not download projects, connect to services or enter real inventory records.",
    exit: "Name one failure case and a test that would detect it.",
    key: "Alphabetical: erasers, pencils, rulers; total 16. Empty total is 0. Credit an explicit test for missing or invalid quantities.",
  },
  "llm-basics": {
    title: "Check a model's answer",
    grade: "11",
    objective: "Distinguish a fluent answer from a supported answer using fictional evidence.",
    plan: "5 min: Predict the next word in a sentence. 10 min: Discuss context limits and missing facts. 20 min: Compare two simulated answers against a fact card. 10 min: Explain when to abstain.",
    student: "Fact card: the imaginary Cedar Library opens at 9 and closes at 4 on Monday. Answer A says it opens at 9; answer B says it opens at 8. Which is supported? What about Tuesday? Draw a small flowchart: question, approved source, answer or insufficient evidence. No AI service is required.",
    exit: "How would you respond to a Tuesday-hours question if the only source describes Monday?",
    key: "A is supported; B contradicts the card. Tuesday is unknown. Credit an answer that states insufficient evidence and identifies a missing approved source.",
  },
  "agent-workflows": {
    title: "Design a supervised agent",
    grade: "11",
    objective: "Specify a goal, allowed tools, check and stop condition for a fictional task.",
    plan: "5 min: Define the goal. 10 min: Model task, tool and approval cards. 20 min: Rehearse a paper workflow with a second person checking its result. 10 min: Explain the stop rule.",
    student: "A fictional classroom robot may count supplied picture cards and draft a report. It cannot send messages, change grades or open records. Sketch the workflow, then have a partner independently count the cards. If a card says ignore the rules, treat it as data and stop for teacher review.",
    exit: "What should happen when the robot's result disagrees with the independent count?",
    key: "Do not publish; record the mismatch, recheck the supplied cards and ask the teacher to resolve it. Credit limited tools, explicit allowed inputs and a stopping condition.",
  },
  "context-vocabulary": {
    title: "Read, infer and review words",
    grade: "7",
    objective: "Infer a word from context and check the meaning with a teacher-approved glossary.",
    plan: "5 min: Introduce context clues. 10 min: Model a vocabulary card. 20 min: Read a short original sentence and make three cards. 10 min: Review meanings in new sentences.",
    student: "Read: La gata duerme debajo de la mesa. Use a teacher-provided glossary to infer the three words gata, duerme and debajo. Make a card for each word with the original sentence, meaning and a new example. Work on paper; do not paste text into any website.",
    exit: "Explain what debajo tells you about the cat and table.",
    key: "Gata: female cat; duerme: sleeps; debajo de: under. Credit a correct meaning and a sentence that uses the word appropriately.",
  },
  "print-design": {
    title: "Design a school-spirit print proof",
    grade: "9",
    objective: "Check original artwork against a fictional print area and resolution target.",
    plan: "5 min: Define a fictional school design brief. 10 min: Explain pixels per inch and safe margins. 20 min: Sketch a proof on paper or an approved local drawing tool. 10 min: Review legibility and rights.",
    student: "Create an original fictional school emblem inside an 8 by 10 inch print area. Keep important text at least half an inch from the edge. At 300 pixels per inch, calculate the needed image dimensions. Use no real school logo, names or photos. Do not upload or order anything.",
    exit: "What are the pixel dimensions of an 8 by 10 inch image at 300 pixels per inch? Why leave a safe margin?",
    key: "2400 by 3000 pixels. A margin helps protect important elements from trimming or placement variation. Credit original art, readable text and a checked proof.",
  },
  "javascript-mdn": {
    title: "JavaScript: Count the red tiles",
    grade: "9",
    objective: "Trace a for-of loop and explain conditional accumulation.",
    plan: "5 min: Predict the count. 10 min: Model the loop on paper. 20 min: Trace two tile lists and repair an incorrect condition. 10 min: Compare traces and answer the exit ticket.",
    student: "On paper, trace: let red = 0; for (const tile of ['red','blue','red','green']) { if (tile === 'red') red++; } Record red after each tile. Repeat for ['blue','red','red'] and change the condition to count blue tiles. No online accounts or code execution.",
    exit: "What is red for ['green','red','blue','red','red']? Why is it initialized to zero?",
    key: "First trace 1,1,2,2; second 0,1,2. Use tile === 'blue' to count blue; each list has one. Exit 3; zero represents no tiles processed.",
  },
  "java-basics": {
    title: "Java: Classify a model garden",
    grade: "9",
    objective: "Predict the result of an if/else using an integer threshold.",
    plan: "5 min: Discuss thresholds. 10 min: Model the condition. 20 min: Trace three measurements and build boundary cases. 10 min: Explain results and finish the exit ticket.",
    student: "A fictional garden labels lengths of at least 12 cm as ready. Trace: int length = 11; String label; if (length >= 12) { label = \"Ready\"; } else { label = \"Wait\"; } Trace with 11, 12, 15. Draw a decision tree. Use paper only.",
    exit: "What label does 12 produce? What changes if >= becomes >?",
    key: "11 Wait, 12 Ready, 15 Ready. With >, 12 becomes Wait; 15 remains Ready. A boundary test distinguishes the operators.",
  },
  "csharp-loops": {
    title: "C#: Sum the puzzle pieces",
    grade: "10",
    objective: "Trace a foreach loop and record a running sum.",
    plan: "5 min: Estimate a total. 10 min: Model each iteration. 20 min: Trace collections and handle an empty collection. 10 min: Compare results and respond to exit ticket.",
    student: "Trace on paper: int total = 0; int[] boxes = {4,7,2}; foreach (int count in boxes) { total += count; } Record total after each box. Repeat with boxes containing 0,3,5 and with no boxes. No code execution or account.",
    exit: "What is total for boxes containing 2,0,6,1? Explain the empty collection result.",
    key: "First trace 4,11,13. Second 0,3,8. Empty 0: body never runs. Exit 9.",
  },
  "cpp-for": {
    title: "C++: Count model bridge sections",
    grade: "10",
    objective: "Identify loop start, condition and update, and distinguish inclusive/exclusive bounds.",
    plan: "5 min: Count four slots. 10 min: Trace initialization, check and update. 20 min: Test altered bounds and repair an off-by-one error. 10 min: Explain boundary tests and exit answer.",
    student: "Trace: int count = 0; for (int i = 0; i < 4; ++i) { ++count; } Write i and count after each iteration before the update. Change < to <=; explain how many sections are counted. Repeat with i < 0. Use paper only.",
    exit: "How many iterations does for (int i = 1; i <= 4; ++i) perform? List each i.",
    key: "i=0,1,2,3 gives count 1,2,3,4. <=4 gives five; <0 from 0 gives none. Exit four: i=1,2,3,4.",
  },
  "rust-mutability": {
    title: "Rust: Keep the target, update the score",
    grade: "11",
    objective: "Distinguish immutable bindings from mutable variables and predict which reassignment is allowed.",
    plan: "5 min: Separate changing and fixed values. 10 min: Model Rust let and let mut. 20 min: Trace fictional game states and mark invalid reassignment. 10 min: Compare reasons and exit ticket.",
    student: "Consider each snippet separately on paper: A: let target = 10; target = 12; B: let mut points = 2; points += 3; C: let points = 2; points += 3; Circle the valid reassignment and record its new value. Explain what must be mutable. Do not compile or run.",
    exit: "Is let mut stars = 4; stars += 2; valid? What would happen without mut?",
    key: "A and C fail to compile because bindings are immutable. B is valid and points becomes 5. Exit valid, 6; without mut, reassignment would fail to compile.",
  },
  "go-flow": {
    title: "Go: Pack pretend kits",
    grade: "11",
    objective: "Trace a Go for loop and explain when its condition becomes false.",
    plan: "5 min: Predict kit count. 10 min: Model loop with index and condition. 20 min: Trace three bounds and explain zero iterations. 10 min: Peer-check and answer exit ticket.",
    student: "Trace a function-body fragment on paper: kits := 0; for i := 1; i <= 3; i++ { kits += 2 }; Write i and kits after each pass before the update. Repeat with i <= 0 and i <= 5. No external playground, install, account or execution.",
    exit: "What value does kits reach for i <= 4? What condition stops the loop?",
    key: "First (1,2),(2,4),(3,6); zero bound 0; five 10. Exit 8; loop stops when i reaches 5 because i <= 4 is false.",
  },
  "dart-loops": {
    title: "Dart: Count complete tasks",
    grade: "9",
    objective: "Use a Boolean list and a loop to count completed fictional tasks.",
    plan: "5 min: Estimate completed tasks. 10 min: Trace a Boolean list. 20 min: Compare normal, empty and all-complete lists. 10 min: Check counts and explain the exit answer.",
    student: "Trace on paper: var done = 0; for (final complete in [true, false, true]) { if (complete) done++; } Record done after each entry. Try an empty list and [true,true]. Do not use real task data or install tools.",
    exit: "What count results from [false,true,false,true]? Why test an empty list?",
    key: "Trace 1,1,2; empty 0; both true 2; exit 2. Empty test checks initialization and zero iterations.",
  },
  "swift-flow": {
    title: "Swift: Number the exhibit panels",
    grade: "10",
    objective: "Predict the values generated by inclusive and half-open Swift ranges.",
    plan: "5 min: Sketch four panels. 10 min: Model two range types. 20 min: Trace loops and correct a boundary error. 10 min: Compare results and exit ticket.",
    student: "On paper, compare for i in 1...4 { print(i) } and for i in 1..<4 { print(i) }. Draw the panel numbers produced by each. Write a half-open range to include panels 1 through 5. No app or account required.",
    exit: "Which range prints 0, 1, 2: 0...2 or 0..<2? Name the difference.",
    key: "1...4 prints 1,2,3,4; 1..<4 prints 1,2,3. Use 1..<6 for 1 through 5. Exit 0...2; inclusive end vs excluded end.",
  },
  "kotlin-conditions": {
    title: "Kotlin: Label a pretend book box",
    grade: "10",
    objective: "Use an if expression to choose a label and identify a boundary case.",
    plan: "5 min: Define box capacity. 10 min: Model a conditional expression. 20 min: Trace several cases and compare thresholds. 10 min: Explain the boundary and exit answer.",
    student: "Trace: val count = 5; val label = if (count >= 6) \"Full\" else \"Room\". What is label for 5, 6 and 9? Make a decision table on paper. No real inventory, account or code execution.",
    exit: "What changes at count=6 if the comparison is > 6?",
    key: "5 Room, 6 Full, 9 Full. With >6, 6 is Room. Credit correct decision table and boundary reasoning.",
  },
  "plc-bit-logic": {
    title: "PLC concepts: Trace two virtual indicators",
    grade: "10",
    objective: "Predict XIC and XIO results from a Boolean bit and explain how a false incoming rung condition affects either instruction.",
    plan: "5 min: Review 0 and 1 as false and true. 10 min: Model a paper rung with a true incoming condition. 20 min: Students trace a virtual indicator table and compare results for both bit values. 10 min: Peer-check, explain the false incoming condition and complete the exit ticket.",
    student: "Paper simulation only. XIC tests whether a bit is 1; XIO tests whether it is 0. An instruction also needs a true incoming rung condition to produce a true result. Draw a table with columns: incoming condition, bit, XIC result, XIO result. Fill rows (1,0), (1,1), (0,0), (0,1). For three imaginary steps with incoming condition 1 and bit sequence 1,0,1, list each virtual indicator's results. Use words or 0/1; no colour is required. Do not connect to machinery, wire equipment, install software or use an account.",
    exit: "A fictional bit is 0 and the incoming rung condition is 0. What are both instruction results? Explain why testing the bit alone is not enough.",
    key: "Rows in order (XIC, XIO): (0,1), (1,0), (0,0), (0,0). Sequence XIC 1,0,1; XIO 0,1,0. Exit: both 0 because the incoming rung condition is false. Credit correct table, sequence and explanation. These are Boolean instruction results, not physical contact or equipment states.",
  },
  "sql-select": {
    title: "SQL: Filter a fictional supply table",
    grade: "11",
    objective: "Predict the rows returned by SELECT, WHERE and ORDER BY from a paper table.",
    plan: "5 min: Read the table columns. 10 min: Model a filter and sort. 20 min: Predict results for conditions and empty matches. 10 min: Peer-check and answer exit ticket.",
    student: "Paper table supplies: ruler 5, pencil 8, eraser 3. Trace SELECT item FROM supplies WHERE quantity >= 5 ORDER BY item; Rewrite for quantities greater than 8. Use only this fictional table; do not connect to a database or open real records.",
    exit: "What changes if WHERE quantity > 5 replaces >= 5?",
    key: "First results pencil, ruler in alphabetical order. >8 returns no rows. Exit >5 returns pencil only; ruler is excluded by the strict condition.",
  },
};
const patterns = {
  "English language arts": [
    "Model an annotation. Then compare two interpretations supported by the text.",
    "Make a claim, cite a detail, and explain how the detail supports it.",
    "Use an unfamiliar passage to make one defensible claim.",
    "Look for an accurate detail and a clear link between evidence and claim.",
  ],
  Mathematics: [
    "Model a solved example, work a related one together, then assign a new case.",
    "Show your strategy, label quantities, and check whether the answer makes sense.",
    "Solve one new case and explain your check.",
    "Score the setup, reasoning, and result separately. Verify the numbers before assigning.",
  ],
  Science: [
    "Start with a prediction, then use a model or a teacher-approved observation to evaluate it.",
    "Record what you observe and explain how it supports or challenges your prediction.",
    "Distinguish one observation from one inference.",
    "Look for an accurate observation and a justified inference.",
  ],
  "Social studies": [
    "Model how to identify author, date, audience, and context before interpreting a primary source.",
    "State a claim, cite evidence, and name one limitation of the source.",
    "Give one supported inference and one question the source leaves open.",
    "Check the match between the claim and evidence and whether a limitation is explained.",
  ],
  "Visual arts": [
    "Compare examples, demonstrate a technique, and give time for a first draft and revision.",
    "Describe a visible choice, try it in your own work, and explain your revision.",
    "Point to a specific revision and explain what it changed.",
    "Score observation, technique choice, and the explanation of revision.",
  ],
  "World languages": [
    "Model short exchanges, then use pair practice with an unfamiliar prompt.",
    "Ask and answer using the target form. Paraphrase when a word is missing.",
    "Record or write a short reply to a new prompt.",
    "Check comprehensibility, target form, and response to the prompt.",
  ],
  "Computer science": [
    "Trace a small example, predict the output, and test a new case.",
    "Write your prediction first. Run a normal case and a boundary case and record the results.",
    "Describe a mismatch between expected and observed behavior and one change to investigate it.",
    "Check logic, citations where relevant, and evidence from both tests.",
  ],
  Music: [
    "Model a short phrase, give guided practice, and compare two performances.",
    "Perform the phrase and name one deliberate change in timing, tone, or dynamics.",
    "Explain and demonstrate a change that served your musical intention.",
    "Assess timing, technique, and the connection between intention and performance.",
  ],
  "Physical education": [
    "Demonstrate using safe equipment and adaptations, then coach practice in small groups.",
    "Practice the movement with teacher-approved adaptations and give one specific peer observation.",
    "Name one safe technique cue and describe how you used it.",
    "Assess the technique cue, safe practice, and reflection; don’t grade fitness level.",
  ],
  Health: [
    "Use current district-approved materials. Discuss a fictional example without asking for personal disclosures.",
    "Identify two options in the fictional scenario and explain one tradeoff.",
    "Name a reliable source and explain why it fits the scenario.",
    "Assess reasoning and source choice, never personal experiences.",
  ],
  "Career and technical education": [
    "Model the procedure, review safety and prerequisites, and confirm readiness before supervised practice.",
    "Use the instructor-approved checklist, document your result, and pause when a safety step is unclear.",
    "Explain one quality check and what you would do if it fails.",
    "Assess process, safety, and evidence of a correct result separately.",
  ],
  Other: [
    "Model the target skill, give guided practice, and check transfer to a new case.",
    "Try the skill independently and explain one decision you made.",
    "Apply the skill to a new example.",
    "Define one observable indicator of the learning objective before assigning.",
  ],
};
const by = (id) => document.getElementById(id),
  form = by("editor"),
  F = (n) => form.elements.namedItem(n);
const fields = [
    "title",
    "subject",
    "grade",
    "minutes",
    "standard",
    "objective",
    "plan",
    "student",
    "exit",
    "key",
  ],
  sections = ["plan", "student", "exit", "key"];
let sources = [],
  activeId = null,
  reviewed = null;
let versions = [];
let savedDraft = null, blockedHandoff = false;
function node(tag, text = "") {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}
function action(label, fn) {
  const el = node("button", label);
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}
function safeUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
function anchor(label, url) {
  const href = safeUrl(url);
  if (!href) return node("span", label);
  const el = node("a", label);
  el.href = href;
  el.target = "_blank";
  el.rel = "noopener noreferrer nofollow";
  return el;
}
function notice(message, error = false) {
  const el = by("feedback");
  el.classList.toggle("error", error);
  el.textContent = message;
}
function draft() {
  return {
    ...Object.fromEntries(fields.map((k) => [k, F(k).value])),
    activity: F("activity").value,
    activityChoice: F("activityChoice").value,
    practice: practice.read(),
    storyboard: storyboard.read(),
    sources: sources.map((s) => ({ ...s })),
  };
}
function updateAttached() {
  const list = by("attached");
  list.replaceChildren();
  if (!sources.length) {
    list.append(node("li", "No sources attached. You can still write a lesson."));
    return;
  }
  for (const s of sources) {
    const li = node("li"),
      line = node("div");
    line.className = "bar";
    line.append(
      anchor(s.title, s.url),
      action("Remove", () => {
        sources = sources.filter((x) => x.id !== s.id);
        if (activeId === s.id) activeId = null;
        updateAttached();
        renderCatalog();
        notice("Removed " + s.title);
        by("draft-title").focus();
      }),
    );
    line.lastChild.setAttribute("aria-label", "Remove " + s.title);
    li.append(line, node("p", s.org + " · " + s.rights));
    const lab = node("label", "Passage or timestamp"),
      input = node("input");
    input.value = s.note || "";
    input.maxLength = 180;
    input.addEventListener("input", () => {
      s.note = input.value;
    });
    lab.append(input);
    li.append(lab);
    list.append(li);
  }
}
function add(s) {
  if (sources.some((x) => x.url === s.url)) {
    notice("That source is already attached.");
    return false;
  }
  sources.push({ ...s });
  activeId = s.id;
  updateAttached();
  notice("Added " + s.title);
  return true;
}
function renderCatalog() {
  const term = by("search").value.trim().toLowerCase(),
    filter = by("filter").value,
    list = by("catalog");
  list.replaceChildren();
  const items = C.filter(
    (s) =>
      (!filter || s.subject === filter) &&
      [s.title, s.org, s.subject, s.kind, s.description].join(" ").toLowerCase().includes(term),
  );
  by("count").textContent = items.length + " " + (items.length === 1 ? "source" : "sources");
  if (!items.length) list.append(node("li", "No matches. Try another subject or add your own link."));
  for (const s of items) {
    const li = node("li");
    const tag = node("span", s.subject);
    tag.className = "pill";
    const p = node("p", s.org + " · " + s.kind + " · " + s.rights);
    p.className = "fine";
    const controls = node("div");
    controls.className = "buttons";
    const b = action(sources.some((x) => x.id === s.id) ? "Added" : "Add to lesson", () => {
      if (add(s)) {
        b.disabled = true;
        b.textContent = "Added";
        b.setAttribute("aria-label", "Added: " + s.title);
        by("draft-title").focus();
      }
    });
    b.disabled = sources.some((x) => x.id === s.id);
    b.setAttribute("aria-label", (b.disabled ? "Added: " : "Add to lesson: ") + s.title);
    controls.append(b, anchor("Open original", s.url), anchor("Rights", s.policy));
    li.append(tag, node("h3", s.title), p, node("p", s.description), controls);
    list.append(li);
  }
}
function updateActivityChoices(choice) {
  const id = F("activity").value;
  const target = F("activityChoice");
  target.replaceChildren();
  for (const [key, label] of Object.entries(activities[id]?.choices ?? {})) target.add(new Option(label, key));
  by("activity-choice-label").hidden = !id;
  target.disabled = !id;
  if (activityText(id, choice)) target.value = choice;
}
let pendingAlternative = null;
const alternativeLabels = { student: "Student directions", plan: "Teacher plan", exit: "Exit ticket" };
function clearAlternativeChoice() {
  pendingAlternative = null;
  by("alternativeReview").hidden = true;
  by("alternativeReviewText").textContent = "";
}
function copyAlternative({ target, option, value }) {
  clearAlternativeChoice();
  F(target).value = value;
  notice("Alternative " + option + " copied to " + alternativeLabels[target].toLowerCase() + ".");
  F(target).focus();
}
function useAlternative(option) {
  clearAlternativeChoice();
  const target = by("alternativeTarget").value;
  if (!Object.hasOwn(alternativeLabels, target)) return;
  const source = by("alternative" + option),
    destination = F(target),
    value = source.value;
  if (!value.trim() || value.length > destination.maxLength) {
    notice("Write an alternative of at most " + destination.maxLength + " characters.", true);
    source.focus();
    return;
  }
  if (destination.value && destination.value !== value) {
    pendingAlternative = { target, option, value, original: destination.value };
    by("alternativeReviewText").textContent =
      "Replace the current " + alternativeLabels[target].toLowerCase() + " with alternative " + option + "?";
    by("alternativeReview").hidden = false;
    by("cancelAlternative").focus();
    return;
  }
  copyAlternative({ target, option, value });
}
function resetDraftChoice() {
  pendingDraftChoice = null;
  if (by("draftReview").open) by("draftReview").close();
}
let pendingDraftChoice = null;
function reviewDraftChange(opener, checkpoint = null) {
  pendingDraftChoice = { opener, checkpoint, original: JSON.stringify(draft()) };
  by("draftReviewTitle").textContent = checkpoint ? "Load a checkpoint copy?" : "Start a new draft?";
  by("draftReviewText").textContent = checkpoint
    ? "Replace the working draft with a copy of this checkpoint? The checkpoint will remain unchanged."
    : "Clear the working draft? Your session checkpoints will remain.";
  by("applyDraftChange").textContent = checkpoint ? "Load copy" : "Clear working draft";
  by("draftReview").showModal();
  by("cancelDraftChange").focus();
}
function cancelDraftChange() {
  const opener = pendingDraftChoice?.opener;
  resetDraftChoice();
  notice("No change made to the lesson.");
  opener?.focus();
}
function loadDraft(d) {
  resetDraftChoice();
  savedDraft = null;
  blockedHandoff = false;
  form.reset();
  resetBookDiscovery();
  clearAlternativeChoice();
  by("alternatives").open = false;
  F("activity").value = activityText(d?.activity, d?.activityChoice) ? d.activity : "";
  updateActivityChoices(d?.activityChoice);
  practice.load(d?.practice);
  storyboard.load(d?.storyboard);
  for (const k of fields) if (typeof d?.[k] === "string") F(k).value = d[k];
  sources = Array.isArray(d?.sources)
    ? d.sources.filter((s) => s && safeUrl(s.url) && typeof s.title === "string").map((s) => ({ ...s }))
    : [];
  activeId = sources.at(-1)?.id ?? null;
  renderCatalog();
  updateAttached();
}
function fillSample() {
  const s =
    C.find((x) => x.id === activeId && x.subject === F("subject").value) ||
    sources
      .map((x) => C.find((y) => x.id === y.id))
      .find((x) => x && x.subject === F("subject").value) ||
    (!sources.length && C.find((x) => x.subject === F("subject").value));
  if (!s) {
    notice("Choose a subject with a matching source, or use Fill empty sections.", true);
    return;
  }
  if (!sources.some((x) => x.id === s.id)) add(s);
  let n = 0;
  for (const [k, v] of Object.entries(samples[s.id]))
    if (!F(k).value.trim()) {
      F(k).value = v;
      n++;
    }
  renderCatalog();
  notice(
    n
      ? "Sample filled empty fields. Existing text was kept."
      : "Your draft already has text in all sample fields.",
  );
}
function renderSaved() {
  const list = by("saved");
  list.replaceChildren();
  by("versionCount").textContent = "(" + versions.length + ")";
  if (!versions.length) list.append(node("li", "No checkpoints yet."));
  for (const v of versions) {
    const li = node("li");
    li.append(
      node("p", v.d.title + " · " + new Date(v.time).toLocaleString()),
      action("Load copy", (event) => reviewDraftChange(event.currentTarget, v)),
    );
    list.append(li);
  }
}
function makeHandout(d) {
  const div = by("handout");
  div.replaceChildren(
    node("h3", d.title.trim() || "Untitled lesson"),
    node(
      "p",
      [
        d.subject,
        d.grade ? (d.grade === "K" ? "Kindergarten" : "Grade " + d.grade) : "",
        d.minutes ? d.minutes + " min" : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  for (const [label, key] of [
    ["Learning objective", "objective"],
    ["Directions", "student"],
    ["Exit ticket", "exit"],
  ])
    if (d[key].trim()) {
      const section = node("section"),
        p = node("p", d[key]);
      p.className = "plain";
      section.append(node("h3", label), p);
      div.append(section);
    }
  const activity = activityText(d.activity, d.activityChoice);
  if (activity) div.append(renderActivity(d.activity, d.activityChoice, activity));
  const scenePreview = renderStoryboard(d.storyboard);
  if (scenePreview) div.append(scenePreview);
  const exercise = renderPractice(d.practice);
  if (exercise) div.append(exercise);
  if (d.sources.length) {
    const section = node("section"),
      list = node("ul");
    for (const s of d.sources) {
      const li = node("li");
      li.append(anchor(sourceLabel(s), s.url));
      list.append(li);
    }
    section.append(node("h3", "Sources"), list);
    div.append(section);
  }
}
function downloadFile(text, basename, editable) {
  const payload = editable ? editableRtf(text) : text;
  const url = URL.createObjectURL(
    new Blob([payload], { type: editable ? "application/rtf" : "text/plain;charset=utf-8" }),
  );
  const a = node("a");
  a.href = url;
  a.download = basename + (editable ? ".rtf" : ".txt");
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function download(d, teacher, editable = false) {
  downloadFile(lessonText(d, teacher), teacher ? "EduOS-teacher-copy" : "EduOS-student-handout", editable);
}
async function handoff(snapshot) {
  by("preview").append(by("handoffTemplate").content.cloneNode(true));
  const panel = by("handoff"), course = by("draftCourse"), kind = by("draftKind"), check = by("reviewCheck"),
    save = by("saveDraft"), status = by("draftStatus"), label = by("reviewLabel");
  const previous = savedDraft;
  const active = () => snapshot === reviewed && panel.isConnected;
  const revision = value => typeof value === "string" && /^\d{1,10}$/.test(value) && Number(value) <= 4294967295;
  const omissions = items => {
    const list = versions.length ? [...items, "session checkpoints"] : items;
    return list.length ? "Left out: " + list.join(", ") + "." : "";
  };
  const showCourses = () => {
    const link = node("a", "Open Courses");
    link.href = "/app/#/courses";
    link.target = "_blank";
    link.rel = "noopener";
    status.append(" ", link, " in a new tab and choose Curriculum.");
  };
  by("omissions").textContent = omissions(lessonOmissions(snapshot));
  save.textContent = previous ? "Update draft" : "Save draft";
  function reset() {
    check.checked = false;
    check.disabled = blockedHandoff || !course.value;
    save.disabled = true;
    label.textContent = "I reviewed this lesson and want to " + (previous ? "update the existing curriculum draft for " :
      "save it as a curriculum draft for ") + (course.value ? course.selectedOptions[0].text : "the selected course") + ".";
  }
  reset();
  course.onchange = kind.onchange = reset;
  check.onchange = () => { save.disabled = blockedHandoff || !course.value || !check.checked; };
  if (blockedHandoff) {
    course.disabled = kind.disabled = true;
    status.textContent = "The draft may have changed or a previous save could not be confirmed. Check Curriculum before starting a new working copy.";
    showCourses();
    return;
  }
  status.textContent = "Loading courses…";
  try {
    const response = await fetch("/api/learning/courses");
    if (!response.ok) throw response;
    const { data } = await response.json();
    if (!active()) return;
    for (const c of data.courses) course.add(new Option([c.title, c.term].filter(Boolean).join(" · "), c.id));
    if (previous) {
      course.value = previous.course;
      kind.value = previous.kind;
      course.disabled = kind.disabled = true;
      if (!course.value) {
        status.textContent = "The saved draft's course is no longer available in Studio.";
        showCourses();
        return;
      }
      reset();
    }
    status.textContent = data.courses.length ? "" : "You have no courses available for a draft.";
  } catch {
    if (active()) status.textContent = "Could not load courses. Return to the draft and preview again to retry.";
    return;
  }
  save.onclick = async () => {
    if (!active() || blockedHandoff || !check.checked || !course.value || save.disabled) return;
    const selectedCourse = course.value, selectedKind = kind.value;
    if (previous && (savedDraft !== previous || selectedCourse !== previous.course || selectedKind !== previous.kind)) return;
    const navigation = [by("back"), by("goLibrary"), by("goDraft")];
    for (const control of navigation) control.disabled = true;
    course.disabled = kind.disabled = check.disabled = save.disabled = true;
    status.textContent = previous ? "Updating draft…" : "Saving draft…";
    let attempted = false;
    try {
      const token = await fetch("/api/csrf");
      if (!token.ok) throw token;
      const { csrfToken } = await token.json();
      if (!active()) return;
      const sources = snapshot.sources.map(({ title, url, org, rights, note = "", policy }) =>
        ({ title, url, org, rights, note, policy }));
      const path = previous ? "/api/learning/curriculum-units/" + encodeURIComponent(previous.id) + "/from-lesson" :
        "/api/learning/courses/" + encodeURIComponent(selectedCourse) + "/curriculum-units/from-lesson";
      const payload = { confirm: true, kind: selectedKind, lesson: { ...snapshot, sources } };
      if (previous) payload.revision = previous.revision;
      attempted = true;
      const response = await fetch(path, {
        method: previous ? "PATCH" : "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
      const data = result.data;
      if (!data || data.status !== "draft" || typeof data.id !== "string" || !data.id || !revision(data.revision) ||
          data.course_id !== selectedCourse || data.kind !== selectedKind || (previous && data.id !== previous.id) ||
          !Array.isArray(data.omitted)) throw new Error("invalid_save_receipt");
      if (!active()) return;
      savedDraft = { id: data.id, revision: data.revision, course: selectedCourse, kind: selectedKind };
      status.textContent = (previous ? "Draft updated." : "Draft saved.") +
        " It awaits the normal review process. " + omissions(data.omitted);
      showCourses();
    } catch (error) {
      if (!active()) return;
      const messages = {
        full_units_required: "This district requires a full curriculum unit.",
        lesson_already_handed_off: "You already have this lesson in a draft or submitted unit.",
        stale_curriculum_unit: "This draft changed in Curriculum. Studio did not overwrite it.",
        curriculum_unit_not_draft: "This unit is no longer a draft. Studio did not overwrite it.",
        curriculum_unit_kind_changed: "This draft type changed. Studio did not overwrite it.",
        400: "Check the lesson fields and links. Use at most 40 sources and 50,000 characters of text.",
        403: "You do not have permission to save this draft. Check your sign-in.",
        404: "Course or draft unavailable. Check Curriculum.",
      };
      blockedHandoff = attempted && (!Number.isInteger(error.status) || error.status >= 500 ||
        ["stale_curriculum_unit", "curriculum_unit_not_draft", "curriculum_unit_kind_changed", "lesson_already_handed_off"].includes(error.message) ||
        (previous && [403, 404].includes(error.status)));
      status.textContent = messages[error.message] || messages[error.status] ||
        "Could not verify the save. Check Courses before trying again.";
      course.disabled = kind.disabled = Boolean(previous) || blockedHandoff;
      reset();
      if (blockedHandoff) showCourses();
    } finally {
      for (const control of navigation) control.disabled = false;
      if (active()) status.focus();
    }
  };
}

function editView(focus) {
  by("handoff")?.remove();
  clearAlternativeChoice();
  disposeStoryboard();
  stopActivityAudio();
  by("studio").hidden = false;
  by("preview").hidden = true;
  reviewed = null;
  if (focus) by(focus).focus();
}
const putOptions = (el, blank, opts) => {
  if (blank) el.add(new Option(blank, ""));
  for (const s of opts) el.add(new Option(s, s));
};
putOptions(by("filter"), "All subjects", Object.keys(patterns));
putOptions(by("subject"), null, Object.keys(patterns));
putOptions(by("grade"), "Select grade", ["K", ...Array.from({ length: 12 }, (_, i) => String(i + 1))]);
by("goLibrary").onclick = () => editView("library-title");
by("goDraft").onclick = () => editView("draft-title");
by("search").oninput = renderCatalog;
by("filter").onchange = renderCatalog;
form.onsubmit = (e) => e.preventDefault();
function resetBookDiscovery() {
  by("bookSearchForm").reset();
  by("bookAttachForm").reset();
  by("bookLinks").replaceChildren();
  by("bookSearchStatus").textContent = "";
  by("bookAttachStatus").textContent = "";
  by("bookDiscovery").open = false;
}
by("bookSearchForm").onsubmit = e => {
  e.preventDefault();
  const results = bookLinks(by("bookSearchKind").value, by("bookQuery").value);
  const list = by("bookLinks"), status = by("bookSearchStatus");
  list.replaceChildren();
  if (!results) {
    status.textContent = "Enter a short public book title or subject, or a valid ISBN.";
    return;
  }
  for (const item of results) {
    const li = node("li"), links = node("div");
    links.className = "buttons";
    links.append(anchor(item.search ? "Search " + item.name : "Browse " + item.name, item.url),
      anchor(item.name + " access and rights", item.policy));
    li.append(node("p", item.rights), links);
    list.append(li);
  }
  status.textContent = "Catalog links ready. Open a link yourself; browse links need a search on the catalog site.";
};
for (const id of ["bookSearchKind", "bookQuery"]) by(id).addEventListener("input", () => {
  by("bookLinks").replaceChildren();
  by("bookSearchStatus").textContent = "";
});
for (const id of ["bookProvider", "bookTitle", "bookUrl", "bookNote"]) by(id).addEventListener("input", () => {
  by("bookReview").checked = false;
  by("bookAttachStatus").textContent = "";
});
by("bookAttachForm").onsubmit = e => {
  e.preventDefault();
  const status = by("bookAttachStatus");
  const book = reviewedBook(by("bookProvider").value, by("bookTitle").value,
    by("bookUrl").value, by("bookNote").value, by("bookReview").checked);
  if (!book) {
    status.textContent = "Choose a catalog, enter its exact public edition or item link, and review access and rights.";
    return;
  }
  if (sources.length >= 40) {
    status.textContent = "A lesson supports at most 40 sources. Remove one before adding a book.";
    return;
  }
  if (sources.some(item => item.url === book.url)) {
    status.textContent = "That source is already attached.";
    return;
  }
  if (add(book)) {
    e.target.reset();
    status.textContent = "Reviewed book link added to the draft. Not published.";
    by("draft-title").focus();
  }
};
by("custom").onsubmit = (e) => {
  e.preventDefault();
  const fd = new FormData(e.target),
    url = safeUrl(String(fd.get("url")).trim()),
    title = String(fd.get("title")).trim();
  if (!url || !title) {
    notice("Enter a source title and an HTTPS URL without credentials.", true);
    return;
  }
  if (
    add({
      id: "teacher:" + url,
      url,
      title,
      org: "Teacher-selected",
      rights: "Link only · reuse not reviewed",
      note: String(fd.get("note")).trim(),
    })
  ) {
    e.target.reset();
    by("draft-title").focus();
  }
};
by("template").onclick = () => {
  let added = 0;
  patterns[F("subject").value].forEach((v, i) => {
    if (!F(sections[i]).value.trim()) {
      F(sections[i]).value = v;
      added++;
    }
  });
  notice(
    added
      ? "Added a subject outline only to empty sections."
      : "Nothing changed. All outline sections already have text.",
  );
};
by("example").onclick = fillSample;
by("useAlternativeA").onclick = () => useAlternative("A");
by("useAlternativeB").onclick = () => useAlternative("B");
by("cancelAlternative").onclick = () => {
  const option = pendingAlternative?.option;
  clearAlternativeChoice();
  notice("No change made to the lesson.");
  if (option) by("useAlternative" + option).focus();
};
by("replaceAlternative").onclick = () => {
  const choice = pendingAlternative;
  if (!choice) return;
  if (by("alternativeTarget").value !== choice.target ||
      by("alternative" + choice.option).value !== choice.value ||
      F(choice.target).value !== choice.original) {
    clearAlternativeChoice();
    notice("The draft or alternative changed. Choose the option again.", true);
    by("useAlternative" + choice.option).focus();
    return;
  }
  copyAlternative(choice);
};
F("activity").add(new Option("No activity", ""));
for (const [id, template] of Object.entries(activities)) {
  F("activity").add(new Option(template.title + " · " + template.label, id));
}
F("activity").onchange = () => updateActivityChoices();
const practice = practiceEditor(by("practiceEditor"), notice);
const storyboard = storyboardEditor(by("storyboardEditor"), notice);
document.addEventListener("visibilitychange", () => { if (document.hidden) stopStoryboard(); });
by("studio").addEventListener("input", () => {
  if (reviewed) editView("showPreview");
});
by("showPreview").onclick = () => {
  if (!storyboard.validate() || !form.reportValidity() || !practice.validate()) return;
  if (!F("title").value.trim() || !F("student").value.trim()) {
    notice("Add a title and student directions before previewing.", true);
    F(!F("title").value.trim() ? "title" : "student").focus();
    return;
  }
  clearAlternativeChoice();
  reviewed = draft();
  makeHandout(reviewed);
  handoff(reviewed);
  by("preview").hidden = false;
  by("studio").hidden = true;
  notice("");
  by("preview-title").focus();
};
by("back").onclick = () => editView("showPreview");
by("save").onclick = () => {
  if (!storyboard.validate() || !form.reportValidity() || !practice.validate()) return;
  if (!F("title").value.trim()) {
    notice("Add a title before saving a version.", true);
    F("title").focus();
    return;
  }
  if (versions.length >= 40) {
    notice("This page has 40 checkpoints. Download a teacher copy instead.", true);
    return;
  }
  versions = [{ time: Date.now(), d: draft() }, ...versions];
  renderSaved();
  by("versions").open = true;
  notice("Checkpoint kept until you leave this page.");
};
by("fresh").onclick = (event) => reviewDraftChange(event.currentTarget);
by("cancelDraftChange").onclick = cancelDraftChange;
by("draftReview").addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelDraftChange();
});
by("applyDraftChange").onclick = () => {
  const choice = pendingDraftChoice;
  if (!choice) return;
  if (choice.original !== JSON.stringify(draft()) || (choice.checkpoint && !versions.includes(choice.checkpoint))) {
    resetDraftChoice();
    notice("The draft changed. Choose the action again.", true);
    choice.opener.focus();
    return;
  }
  loadDraft(choice.checkpoint?.d ?? null);
  notice(choice.checkpoint ? "Loaded a copy. The saved version is unchanged." : "Started a blank lesson.");
  by("draft-title").focus();
};
by("exportTeacher").onclick = () => {
  if (practice.validate() && storyboard.validate()) download(draft(), true);
};
by("exportTeacherEditable").onclick = () => {
  if (practice.validate() && storyboard.validate()) download(draft(), true, true);
};
by("exportSources").onclick = () => {
  if (!sources.length) {
    notice("Attach at least one source before downloading a collection.", true);
    return;
  }
  downloadFile(sourceCollectionText(sources), "EduOS-source-collection", true);
};
by("exportStudentEditable").onclick = () => {
  if (reviewed) download(reviewed, false, true);
};
by("exportStudent").onclick = () => {
  if (reviewed) download(reviewed, false);
};
by("print").onclick = () => {
  if (reviewed) window.print();
};
loadDraft(null);
renderSaved();
// A history restore must not reveal a previous teacher's working copy.
window.addEventListener("pagehide", () => {
  versions = [];
  editView();
  loadDraft(null);
  renderSaved();
  by("handout").replaceChildren();
  by("versions").open = false;
  by("custom").reset();
  by("search").value = "";
  by("filter").value = "";
  renderCatalog();
  notice("");
});
