// EduOS district interface (public/index.html). Moved out of an inline <script>
// so the Content Security Policy needs no 'unsafe-inline' for scripts.
const seedSchools=[
["Northstar High School","High School","North","1420","94.1", "On track"],
["Westview High School","High School","West","1288","91.8","Monitor"],
["Pinecrest Middle School","Middle School","North","890","95.2","On track"],
["Riverside Middle School","Middle School","East","812","89.7","Attention"],
["Cedar Grove Elementary","Elementary","Central","564","96.3","On track"],
["Oak Valley Elementary","Elementary","West","521","94.8","On track"],
["Meadowbrook Elementary","Elementary","East","488","92.6","Monitor"],
["Summit Elementary","Elementary","South","472","95.7","On track"],
["Lakeside Elementary","Elementary","North","439","97.1","On track"],
["Innovation Academy","Specialty","Central","376","93.4","On track"],
["Early Learning Center","Early Learning","South","218","96.0","On track"],
["Pathways Learning Center","Alternative","Central","156","88.9","Attention"]
];
const seed={
 schools:seedSchools.map((s,i)=>({id:"SCH-"+String(i+1).padStart(3,"0"),name:s[0],level:s[1],region:s[2],students:+s[3],attendance:+s[4],status:s[5]})),
 alerts:[
 {type:"watch",icon:"◷",title:"Attendance below district threshold",detail:"Riverside Middle School · 89.7% daily attendance",time:"8:42 AM"},
 {type:"warn",icon:"♙",title:"Enrollment review required",detail:"18 pending records across 4 schools",time:"9:10 AM"},
 {type:"watch",icon:"▤",title:"Assessment window approaching",detail:"District benchmark window opens in 6 days",time:"Yesterday"},
 {type:"good",icon:"✓",title:"Monthly reporting package prepared",detail:"Finance and operations summary is ready for review",time:"Yesterday"}
 ],
 agents:[
 {name:"Christie AI",role:"Universal Intelligence Interface",icon:"✧",state:"Ready",desc:"District-wide insights, questions and decision support."},
 {name:"Helios",role:"AI Infrastructure",icon:"☼",state:"Ready",desc:"District systems, capacity and infrastructure signals."},
 {name:"Vulcan",role:"DevOps & Platform Operations",icon:"⚒",state:"Ready",desc:"Service health, workflow and operational coordination."},
 {name:"Aurora",role:"Observability & Monitoring",icon:"◉",state:"Ready",desc:"Metrics, anomalies and district performance visibility."}
 ],
 activity:[["8:42 AM","Attendance signal","Riverside Middle School","Review suggested"],["9:10 AM","Enrollment queue","District office","18 records pending"],["9:24 AM","Agent check","Aurora","All demo services nominal"],["10:05 AM","Report generated","District analytics","Monthly overview"]]
};
const KEY="eduos_district_edition_v1";
let data;try{data=JSON.parse(localStorage.getItem(KEY))||structuredClone(seed)}catch(e){data=JSON.parse(JSON.stringify(seed))}
if(!Array.isArray(data.agentRuns))data.agentRuns=[];

const fmt=n=>Number(n).toLocaleString("en-US");
// Recompute district rollups at render time; never cache values that become stale after edits.
let _distTotal=null,_distAvg=null,_distCapital=null;
function invalidateDistrict(){_distTotal=null;_distAvg=null;_distCapital=null;}
const districtTotal=()=>{if(_distTotal===null)_distTotal=data.schools.reduce((a,s)=>a+(Number(s.students)||0),0);return _distTotal;};
const districtAvg=()=>{if(_distAvg===null){const n=districtTotal();_distAvg=(data.schools.reduce((a,s)=>a+(Number(s.students)||0)*(Number(s.attendance)||0),0)/Math.max(n,1)).toFixed(1);}return _distAvg;};
const save=()=>{invalidateDistrict();try{localStorage.setItem(KEY,JSON.stringify(data));return true}catch(err){console.error("EduOS local save failed",err);toast("Could not save locally. Browser storage may be full or unavailable.");return false}};
const csvCell=v=>{let s=String(v??"");if(/^\s*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const toast=t=>{let el=document.getElementById("toast");el.textContent=t;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2400)};
const pageNames={visionstudio:"EduOS Vision Studio",deviceops:"Device & Edge Operations",campus:"Interactive campus",home:"Home",parentportal:"Parent & Guardian Portal",familymessages:"Family Messages",capabilities:"What I can do",accessrequests:"Access requests",permissions:"Permissions matrix",records:"Record Explorer",student360:"Student 360",mywork:"My Work",staffing:"Staffing & Sections",overview:"Command Center",planner:"District finder & planner",infrastructure:"School infrastructure",costs:"Deployment costs",proposal:"Budget & proposal",map:"District map",schools:"Schools",schooldetail:"Principal view",enrollment:"Enrollment",attendance:"Attendance",arrival:"Arrival & Transportation Handoff",academics:"Academics",learning:"Shared learning workflow",studentcase:"Student profiles & cases",services:"Student Services Command Center",operations:"Operations",departments:"Departments",board:"Superintendent & board",agents:"AI Agents",command:"AI command",reports:"Reports & Data",buildspec:"Building & classroom plans",audit:"Security & Audit Log"};
let current="overview";
function shellHead(kicker,title,sub,actions=""){return `<div class="head"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><div class="sub">${sub}</div></div><div class="actions">${actions}</div></div>`}
function projectArtwork(src,title,description,caption){return `<section class="card project-art"><div class="art-head"><div><h3>${esc(title)}</h3><p>${esc(description)}</p></div><span class="status">Project reference</span></div><figure><img src="/assets/${src}" alt="${esc(caption)}" loading="lazy" decoding="async"><figcaption>${esc(caption)}</figcaption></figure></section>`}
function agentArtwork(i,compact=false){const files=["christie","helios","vulcan","aurora"],labels=["Christie AI coordinator identity","Helios infrastructure identity","Vulcan platform operations identity","Aurora observability identity"];const key=files[i]||files[0];return `<div class="agent-artwork ${compact?"compact":""}"><img src="/assets/eduos-agent-${key}.svg" alt="${labels[i]||labels[0]}" loading="lazy" decoding="async"></div>`}
function personaArtwork(role){return `<section class="card persona-art"><div class="cardhead"><h3>Five connected workspaces</h3><small>${esc(personaConfig[role]?.label||role)} selected</small></div><img src="/assets/eduos-five-persona-workspaces.svg" alt="Five EduOS workspaces: Superintendent, Principal, Teacher, Parent or Guardian, and Pupil, connected to one shared demonstration platform."><p class="art-note">One shared demonstration platform with role-specific workspaces. Switching personas does not authenticate a user or grant server permissions.</p></section>`}
function agentSystemArtwork(){return `<section class="card agent-system-map"><div class="map-wrap"><img src="/assets/eduos-operating-model-agent-map.svg" alt="Conceptual EduOS operating model showing the original state, district, school-edge and role-workspace layers alongside Christie AI, Helios, Vulcan and Aurora responsibilities."></div><div class="map-caption"><span><b>Project-derived visual:</b> architecture layers and named agent responsibilities</span><span>Conceptual relationships · not live integrations</span></div></section>`}
function operatingVisualLayers(){return `<section class="eduos-visual-layers" aria-label="Additional EduOS project visualizations"><article class="eduos-layer-card"><div><span>04 · Learning operations</span><h3>District-to-classroom loop</h3><p>How priorities, school planning, instruction, support and review relate in the operating model.</p></div><img src="/assets/eduos-district-learning-loop.svg" alt="Conceptual EduOS operating loop from district priorities through school planning, classroom learning, student support and review."></article><article class="eduos-layer-card"><div><span>05 · Trust architecture</span><h3>Governance layers</h3><p>Identity, authorization, data boundaries, audit and human review are distinct control layers.</p></div><img src="/assets/eduos-governance-layers.svg" alt="Conceptual governance layers for identity, authorization, data boundaries, audit and human review."></article><article class="eduos-layer-card"><div><span>06 · School environment</span><h3>School-edge stack</h3><p>A conceptual view of district services, campus networking, classroom endpoints and school operations.</p></div><img src="/assets/eduos-school-edge-stack.svg" alt="Conceptual school technology environment connecting district services, campus network, classroom endpoints and school operations."></article></section>`}
function projectVisualGallery(){return `<section class="project-visual-gallery" aria-label="Original EduOS project artwork"><article class="project-visual-tile"><div class="tile-kicker">01 · Architecture</div><h3>District control plane</h3><img src="/assets/eduos-architecture-overview.png" alt="Original EduOS system architecture diagram"><p>State, district, school-edge and user endpoint layers from the project reference.</p></article><article class="project-visual-tile"><div class="tile-kicker">02 · Core services</div><h3>Data &amp; control flow</h3><img src="/assets/eduos-core-services-flow.png" alt="Original EduOS core services flow diagram"><p>Bootstrap, enrollment, health telemetry and policy-driven updates.</p></article><article class="project-visual-tile"><div class="tile-kicker">03 · Deployment</div><h3>Deployment pathways</h3><img src="/assets/eduos-deployment-options.png" alt="Original EduOS deployment options diagram"><p>Bootable media, network boot and offline deployment options.</p></article></section>`}
function kpi(label,value,foot,icon,cls=""){return `<div class="card"><div class="kpi-top"><span>${label}</span><span class="kpi-icon">${icon}</span></div><div class="kpi-value">${value}</div><div class="kpi-foot ${cls}">${foot}</div></div>`}
function kpiGo(label,value,foot,icon,page,cls=""){return `<div class="card kpi-go" data-act="workflow-open" data-page="${page}" role="button" tabindex="0" aria-label="${label}: open ${pageNames[page]||page}"><div class="kpi-top"><span>${label}</span><span class="kpi-icon">${icon}</span></div><div class="kpi-value">${value}</div><div class="kpi-foot ${cls}">${foot} <span class="kpi-arrow">→</span></div></div>`}
function schoolRows(list=data.schools){return list.map(s=>`<div class="schoolrow"><div class="schoolbadge">${s.level==="High School"?"H":s.level==="Middle School"?"M":s.level==="Elementary"?"E":"A"}</div><div class="schoolinfo"><b>${esc(s.name)}</b><small>${esc(s.level)} · ${esc(s.region)} Region · ${fmt(s.students)} students</small></div><span class="status ${s.status==="Attention"?"attn":s.status==="Monitor"?"watch":""}">${esc(s.status)}</span></div>`).join("")}
function scoreTile(label,value,foot,status,page){const dot={good:"var(--green)",watch:"var(--amber)",attn:"var(--red)"}[status]||"var(--muted)";return `<div class="card kpi-go score-tile" data-act="workflow-open" data-page="${page}" role="button" tabindex="0" aria-label="${label}: open ${pageNames[page]||page}"><div class="kpi-top"><span>${label}</span><span class="score-dot" style="background:${dot}"></span></div><div class="kpi-value">${value}</div><div class="kpi-foot">${foot} <span class="kpi-arrow">→</span></div></div>`}
function districtCapitalPlan(){if(_distCapital!==null)return _distCapital;ensureSchoolPlans();let hardware=0,network=0,install=0;data.schools.forEach(sc=>{let q=data.schoolPlans[sc.id];if(!q)return;hardware+=(q.studentDevices*deviceRates.student)+(q.staffDevices*deviceRates.staff);network+=(q.accessPoints*deviceRates.ap)+(q.switches*deviceRates.switch)+(q.gateways*deviceRates.gateway);install+=((q.studentDevices+q.staffDevices)*deviceRates.install)+((q.studentDevices+q.staffDevices)*deviceRates.training)});let core=25000,sub=hardware+network+install+core;_distCapital=Math.round(sub*1.1);return _distCapital;}
function overview(){const ovToday=new Date().toISOString().slice(0,10);const ovOpenCases=(learning.studentCases||[]).filter(c=>c.status!=="Closed").length;const ovOverdue=(learning.studentCases||[]).filter(c=>c.status!=="Closed"&&((c.nextFollowupDate||c.dueDate||c.openedAt||ovToday)<ovToday)).length;const ovAvg=Number(districtAvg());const ovCapital=districtCapitalPlan();const ovDecisions=buildWorkItems("superintendent").filter(i=>i.priority==="Approval"||i.escalation);return shellHead("District overview","Good morning, District Office","A live-style overview of Northstar Unified. All information is synthetic demonstration data.",`<button class="btn" data-on-click="exportData()">↓ Export data</button><button class="btn primary" data-on-click="openAddSchool()">＋ Add school</button>`)
+`<div class="grid kpis">${kpiGo("District enrollment",fmt(districtTotal()),"Across "+data.schools.length+" schools","♙","enrollment")}${kpiGo("Daily attendance",districtAvg()+"%","Weighted district average","◷","attendance",Number(districtAvg())>=93?"good":"warn")}${kpiGo("Schools on track",data.schools.filter(s=>s.status==="On track").length+" / "+data.schools.length,"Based on demo operating indicators","⌂","schools","good")}${kpiGo("Open district alerts",data.alerts.length,"Items requiring review","⚑","operations",data.alerts.length?"warn":"good")}</div>
<section class="card"><div class="cardhead"><h3>District health scorecard</h3><small>Every tile opens its records</small></div><div class="grid sectiongrid">${scoreTile("Attendance",districtAvg()+"%","Weighted daily average",ovAvg>=93?"good":ovAvg>=90?"watch":"attn","attendance")}${scoreTile("Academics","86.4%","On-track course completion","good","academics")}${scoreTile("Student support",ovOpenCases+" open",ovOverdue+" overdue follow-up(s)",ovOverdue?"attn":ovOpenCases?"watch":"good","services")}${scoreTile("Operations","23 open","Facility work orders","watch","operations")}${scoreTile("Technology","99.7%","Service availability","good","infrastructure")}${scoreTile("Finance","$"+fmt(ovCapital),"Capital plan (illustrative)","good","costs")}</div></section>
<section class="card"><div class="cardhead"><h3>Decisions requiring attention</h3><button class="btn" data-act="workflow-open" data-page="mywork">Open My Work →</button></div>${ovDecisions.length?ovDecisions.map(d=>`<div class="notice"><span class="nicon">${d.escalation?"⚑":d.priority==="Approval"?"✔":"▦"}</span><div style="flex:1"><strong>${esc(d.title)}</strong><small>${esc(d.dept)} · ${esc(d.detail)}</small></div><button class="btn" data-act="workflow-open" data-page="${esc(d.target)}">${esc(d.action)}</button></div>`).join(""):'<p class="muted">No decisions pending. The approval and escalation queue is clear.</p>'}</section>
<div class="grid cols"><section class="card"><div class="cardhead"><h3>Attendance by school</h3><small>Daily rate · synthetic</small></div><div class="bars">${[...data.schools].sort((a,b)=>a.attendance-b.attendance).slice(0,8).map(s=>`<div class="barrow"><span class="barname">${esc(s.name)}</span><div class="track"><div class="fill" style="width:${esc(s.attendance)}%"></div></div><span class="barval">${esc(s.attendance)}%</span></div>`).join("")}</div><div class="legend"><span><i class="dot" style="background:#2878bd"></i>Attendance rate</span><span>District average ${districtAvg()}%</span></div></section>
<section class="card"><div class="cardhead"><h3>District alerts</h3><small>${data.alerts.length} active</small></div>${data.alerts.slice(0,4).map(a=>`<div class="notice"><span class="nicon">${a.icon}</span><div><strong>${esc(a.title)}</strong><small>${esc(a.detail)} · ${esc(a.time)}</small></div></div>`).join("")}</section></div>
<div class="grid cols"><section class="card"><div class="cardhead"><h3>School network</h3><button class="btn" data-on-click="go('schools')">View all schools →</button></div><div class="schoollist">${schoolRows(data.schools.slice(0,5))}</div></section>
<section class="card"><div class="cardhead"><h3>AI agent status</h3><small>Local simulation</small></div>${data.agents.map(a=>`<div class="schoolrow"><div class="schoolbadge">${a.icon}</div><div class="schoolinfo"><b>${a.name}</b><small>${a.role}</small></div><span class="status">${a.state}</span></div>`).join("")}</section></div>`+commandCenterArtwork()+projectArtwork("eduos-architecture-overview.png","EduOS system architecture","Original project architecture reference","State education department, district control plane, school and building edge, and user endpoints.")+operatingVisualLayers()+expandedVisualGallery()}
function schools(){return shellHead("District directory","Schools","Manage the district's synthetic school network.",`<button class="btn primary" data-on-click="openAddSchool()">＋ Add school</button>`)+`<div class="toolbar"><input id="schoolSearch" placeholder="Search schools…" data-on-input="filterSchools()"><select id="levelFilter" data-on-change="filterSchools()"><option value="">All school levels</option>${["High School","Middle School","Elementary","Specialty","Early Learning","Alternative"].map(x=>`<option>${x}</option>`).join("")}</select><select id="regionFilter" data-on-change="filterSchools()"><option value="">All regions</option>${[...new Set(data.schools.map(s=>s.region))].map(x=>`<option>${x}</option>`).join("")}</select></div><div class="card"><div class="cardhead"><h3>School directory</h3><small id="schoolCount">${data.schools.length} schools</small></div><div class="tablewrap"><table class="table"><thead><tr><th>School</th><th>Level</th><th>Region</th><th>Enrollment</th><th>Attendance</th><th>District status</th></tr></thead><tbody id="schoolTable">${schoolTable(data.schools)}</tbody></table></div></div>`}
function schoolTable(list){return list.map(s=>`<tr><td><button class="link-btn" data-record-open="school" data-record-id="${esc(s.id)}"><b>${esc(s.name)}</b></button><br><span class="muted">${esc(s.id)}</span></td><td>${esc(s.level)}</td><td>${esc(s.region)}</td><td>${fmt(s.students)}</td><td>${esc(s.attendance)}%</td><td><span class="status ${s.status==="Attention"?"attn":s.status==="Monitor"?"watch":""}">${esc(s.status)}</span></td></tr>`).join("")||`<tr><td colspan="6" class="empty">No schools match your search.</td></tr>`}
function filterSchools(){let q=document.getElementById("schoolSearch").value.toLowerCase(),l=document.getElementById("levelFilter").value,r=document.getElementById("regionFilter").value;let a=data.schools.filter(s=>s.name.toLowerCase().includes(q)&&(!l||s.level===l)&&(!r||s.region===r));document.getElementById("schoolTable").innerHTML=schoolTable(a);document.getElementById("schoolCount").textContent=a.length+" schools"}
function enrollment(){const maxStu=Math.max(...data.schools.map(x=>x.students),1);return shellHead("Student services","Enrollment overview","District enrollment picture, school distribution and review queue.")+`<div class="grid kpis">${kpi("Active enrollment",fmt(districtTotal()),"Current synthetic roster","♙")}${kpi("New enrollments","126","Illustrative current-year activity","＋","good")}${kpi("Transfers","34","Illustrative year-to-date activity","⇄")}${kpi("Pending review","18","Across 4 schools","⚑","warn")}</div><div class="grid cols"><section class="card"><div class="cardhead"><h3>Enrollment by school</h3><small>Student count</small></div><div class="bars">${[...data.schools].sort((a,b)=>b.students-a.students).map(s=>`<div class="barrow"><span class="barname">${esc(s.name)}</span><div class="track"><div class="fill" style="width:${s.students/maxStu*100}%"></div></div><span class="barval">${fmt(s.students)}</span></div>`).join("")}</div></section><section class="card"><div class="cardhead"><h3>Enrollment operations</h3></div><div class="notice"><span class="nicon">♙</span><div><strong>18 records awaiting review</strong><small>Demonstration queue · no real student records</small></div></div><div class="notice"><span class="nicon">⇄</span><div><strong>34 transfer events this year</strong><small>Illustrative district activity</small></div></div><p class="sub">This standalone demo models district enrollment indicators. It does not contain a real student-level SIS.</p><button class="btn primary" data-on-click="toast('Demo enrollment review queue opened')">Open review queue</button></section></div>`}
function attendance(){
 const role=activePersona,student=learningStudent(),events=[...learning.attendanceEvents].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
 const _stuById=new Map(learning.students.map(s=>[s.id,s]));const _evByStu=new Map();events.forEach(e=>{let a=_evByStu.get(e.studentId);if(!a){a=[];_evByStu.set(e.studentId,a);}a.push(e);});
 const studentEvents=events.filter(e=>e.studentId===student.id),absences=studentEvents.filter(e=>e.status==="Absent").length,unexcused=studentEvents.filter(e=>e.status==="Absent"&&e.reason==="Unexcused").length;
 const statusClass=v=>v==="Absent"?"attn":v==="Tardy"?"watch":"";
 const eventRows=(rows,showLearner=false,actions=false)=>rows.map(e=>{let st=_stuById.get(e.studentId)||{};return `<tr><td>${esc(e.date)}</td>${showLearner?`<td><b>${esc(st.name||e.studentId)}</b><br><span class="muted">${esc(st.school||"")}</span></td>`:""}<td><span class="status ${statusClass(e.status)}">${esc(e.status)}</span></td><td>${esc(e.reason||"—")}</td><td>${esc(e.notes||"—")}</td><td>${e.parentAcknowledged?"Acknowledged":"Pending"}</td><td>${esc(e.intervention||"None")}</td>${actions?`<td><button class="btn" data-act="attendance-intervene" data-event="${e.id}">Review / close</button></td>`:""}</tr>`}).join("")||`<tr><td colspan="${showLearner?(actions?8:7):(actions?7:6)}" class="empty">No attendance events recorded.</td></tr>`;
 const table=(rows,showLearner=false,actions=false)=>`<div class="tablewrap"><table class="table"><thead><tr><th>Date</th>${showLearner?"<th>Learner / school</th>":""}<th>Status</th><th>Reason</th><th>Notes</th><th>Family acknowledgment</th><th>Intervention</th>${actions?"<th>Action</th>":""}</tr></thead><tbody>${eventRows(rows,showLearner,actions)}</tbody></table></div>`;
 const intro=`<div class="persona-note"><b>Attendance intervention workflow:</b> entries and acknowledgments update the shared synthetic learner record on this device. This is not an official attendance register or emergency notification service.</div>`;
 if(role==="teacher"){
  return shellHead("Teaching & learning","Class attendance","Record daily attendance and follow up on student absences.")+intro+`<div class="grid cols"><section class="card"><h3>Record attendance event</h3><label>Learner</label><select id="att-student" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${learning.students.map(st=>`<option value="${st.id}">${esc(st.name)} · ${esc(st.grade)}</option>`).join("")}</select><label>Date</label><input id="att-date" type="date" value="${new Date().toISOString().slice(0,10)}" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Status</label><select id="att-status" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><option>Present</option><option>Absent</option><option>Tardy</option><option>Excused early dismissal</option></select><label>Reason</label><select id="att-reason" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><option value="">Not specified</option><option>Illness</option><option>Appointment</option><option>Transportation</option><option>Family reason</option><option>Unexcused</option><option>Other</option></select><label>Notes (avoid sensitive details)</label><textarea id="att-notes" maxlength="300" rows="2" placeholder="Brief operational note" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"></textarea><button class="btn primary" style="margin-top:12px" data-act="attendance-record">Save attendance event</button></section><section class="card"><h3>Recording guidance</h3><p class="sub">Use the district's approved attendance codes and local procedures in a real deployment. Do not record diagnoses or unnecessary personal details in this demo.</p><div class="metric">${events.length}</div><p class="sub">Shared events recorded</p><div class="metric">${events.filter(e=>!e.parentAcknowledged&&e.status!=="Present").length}</div><p class="sub">Non-present events awaiting family acknowledgment</p></section></div><section class="card"><h3>Recent attendance entries</h3>${table(events.slice(0,30),true,false)}</section>`;
 }
 if(role==="parent"){
  let pending=studentEvents.filter(e=>e.status!=="Present"&&!e.parentAcknowledged);
  return shellHead("Family workspace","Attendance & acknowledgments","Review attendance events for the synthetic learner and acknowledge notices.")+intro+`<div class="grid kpis">${kpi("Learner",esc(student.name),student.grade,"♙")}${kpi("Events recorded",studentEvents.length,"Local demonstration history","◷")}${kpi("Absences",absences,"Recorded absence events", "!")}${kpi("Pending acknowledgment",pending.length,"Family review queue", "✉",pending.length?"warn":"good")}</div><section class="card"><h3>Family attendance notices</h3>${pending.map(e=>`<div class="notice"><span class="nicon">◷</span><div style="flex:1"><strong>${esc(e.date)} · ${esc(e.status)}</strong><small>${esc(e.reason||"Reason not specified")} · ${esc(e.notes||"No note provided")}</small></div><button class="btn primary" data-act="attendance-ack" data-event="${e.id}">Acknowledge</button></div>`).join("")||`<p class="muted">No pending attendance notices.</p>`}</section><section class="card" style="margin-top:14px"><h3>Attendance history</h3>${table(studentEvents,false,false)}</section>`;
 }
 if(role==="pupil"){
  return shellHead("Pupil workspace","My attendance","Review the synthetic attendance history associated with this learner profile.")+intro+`<div class="grid kpis">${kpi("Attendance indicator",student.attendance+"%","Seeded synthetic rate","◷")}${kpi("Events",studentEvents.length,"Recorded history","▤")}${kpi("Absences",absences,"Recorded events","!")}${kpi("Tardy",studentEvents.filter(e=>e.status==="Tardy").length,"Recorded events","⌚")}</div><section class="card"><h3>My attendance history</h3>${table(studentEvents,false,false)}</section>`;
 }
 const allAbsent=events.filter(e=>e.status==="Absent"),pending=events.filter(e=>e.status!=="Present"&&!e.parentAcknowledged),needsReview=events.filter(e=>e.status==="Absent"&&(e.intervention==="None"||e.intervention==="Monitor"));
 const studentCounts=learning.students.map(st=>{let rows=_evByStu.get(st.id)||[],a=rows.filter(e=>e.status==="Absent").length,t=rows.filter(e=>e.status==="Tardy").length;return {st,rows,a,t}});
 return shellHead(role==="principal"?"School leadership":"District operations","Attendance intervention center","Review attendance signals, family acknowledgments and intervention follow-up.")+intro+`<div class="grid kpis">${kpi("Attendance rate",districtAvg()+"%","Weighted district indicator","◷")}${kpi("Absence events",allAbsent.length,"In shared event register","!",allAbsent.length?"warn":"good")}${kpi("Family acknowledgments pending",pending.length,"Non-present events","✉",pending.length?"warn":"good")}${kpi("Interventions to review",needsReview.length,"Absent events without closed action","⚑",needsReview.length?"warn":"good")}</div><section class="card"><div class="cardhead"><h3>Student intervention snapshot</h3><small>Synthetic roster</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Learner</th><th>School</th><th>Attendance rate</th><th>Absence events</th><th>Tardy events</th><th>Suggested action</th></tr></thead><tbody>${studentCounts.map(x=>`<tr><td><b>${esc(x.st.name)}</b></td><td>${esc(x.st.school)}</td><td>${x.st.attendance}%</td><td>${x.a}</td><td>${x.t}</td><td>${x.a>=2?"Schedule attendance conference":x.a===1?"Review absence and contact family":"Continue monitoring"}</td></tr>`).join("")}</tbody></table></div></section><section class="card" style="margin-top:14px"><div class="cardhead"><h3>Attendance intervention queue</h3><button class="btn" data-act="attendance-export">Export CSV</button></div>${table(events.filter(e=>e.status!=="Present"),true,true)}</section><section class="card" style="margin-top:14px"><h3>Attendance event register</h3>${table(events,true,false)}</section><p class="sub">Suggested actions are illustrative workflow prompts, not determinations of truancy, legal status, or student risk.</p>`;
}
let selectedCaseStudent="STU-1001";
function ensureStudentProfile(st){
 let p=learning.studentProfiles[st.id];
 if(!p){p={studentId:st.id,preferredName:st.name,grade:st.grade,school:st.school,advisor:"Unassigned",supportSummary:"No additional profile notes recorded.",createdAt:new Date().toISOString().slice(0,10)};learning.studentProfiles[st.id]=p;saveLearning();}
 return p;
}
function studentTimeline(st){
 let items=[];
 learning.attendanceEvents.filter(e=>e.studentId===st.id).forEach(e=>items.push({date:e.date,type:"Attendance",title:e.status+(e.reason?" · "+e.reason:""),detail:e.notes||"Attendance event recorded"}));
 learning.assignments.forEach(a=>{let sub=a.submissions?.[st.id];if(sub){items.push({date:(sub.submittedAt||a.createdAt||"").slice(0,10),type:"Learning",title:"Submitted: "+a.title,detail:sub.score===null||sub.score===undefined?"Awaiting teacher review":"Grade: "+sub.score+"/100 · "+(sub.feedback||"No written feedback")});if(sub.gradedAt)items.push({date:sub.gradedAt.slice(0,10),type:"Learning",title:"Grade returned: "+a.title,detail:"Score: "+sub.score+"/100"});}});
 learning.studentCases.filter(c=>c.studentId===st.id).forEach(c=>{items.push({date:c.openedAt,type:"Case",title:"Case opened: "+c.title,detail:c.status+" · Owner: "+c.owner});(c.followups||[]).forEach(f=>items.push({date:f.date,type:"Follow-up",title:f.kind,detail:f.note}));(c.contacts||[]).forEach(f=>items.push({date:f.date,type:"Family contact",title:f.method+" · "+f.outcome,detail:f.note||"No additional detail"}));if(c.closedAt)items.push({date:c.closedAt,type:"Case",title:"Case closed: "+c.title,detail:c.closureNote||"Closed"});});
 return items.filter(x=>x.date).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,40);
}
function studentCasePage(){
 const role=activePersona,readOnly=role==="parent"||role==="pupil";
 const allowedStudents=readOnly?[learningStudent()]:learning.students;
 if(!allowedStudents.some(x=>x.id===selectedCaseStudent))selectedCaseStudent=allowedStudents[0]?.id||"";
 const st=allowedStudents.find(x=>x.id===selectedCaseStudent)||allowedStudents[0];
 if(!st)return shellHead("Student services","Student profiles","No synthetic learners are available.");
 const profile=ensureStudentProfile(st),cases=learning.studentCases.filter(c=>c.studentId===st.id).sort((a,b)=>b.openedAt.localeCompare(a.openedAt));
 const events=learning.attendanceEvents.filter(e=>e.studentId===st.id),absenceCount=events.filter(e=>e.status==="Absent").length,timeline=studentTimeline(st);
 const intro=`<div class="persona-note"><b>Longitudinal student record:</b> profile, attendance, learning activity, cases, follow-ups and family-contact history are joined from this browser's synthetic shared dataset. ${readOnly?"This simulated view is read-only.":"Case actions are local demonstration workflows."} No live SIS connection exists.</div>`;
 const selector=readOnly?`<div class="card" style="margin-bottom:14px"><b>${esc(st.name)}</b><div class="sub">${esc(st.grade)} · ${esc(st.school)}</div></div>`:`<div class="toolbar"><select id="case-student-select" style="min-width:260px;padding:10px;border:1px solid var(--line);border-radius:8px">${allowedStudents.map(x=>`<option value="${x.id}" ${x.id===st.id?"selected":""}>${esc(x.name)} · ${esc(x.grade)}</option>`).join("")}</select><button class="btn" data-act="case-select-student">Open profile</button><button class="btn" data-act="case-export">Export case register</button></div>`;
 const profileCard=`<section class="card"><div class="cardhead"><div><h3>${esc(profile.preferredName||st.name)}</h3><small>${esc(st.id)} · ${esc(st.grade)} · ${esc(st.school)}</small></div><span class="status">Synthetic profile</span></div><div class="grid cols"><div><div class="eyebrow">Attendance indicator</div><div class="metric">${esc(st.attendance)}%</div><div class="sub">Seeded indicator; event entries do not recalculate this rate.</div></div><div><div class="eyebrow">Recorded absence events</div><div class="metric">${absenceCount}</div><div class="sub">From the local event register.</div></div><div><div class="eyebrow">Open support cases</div><div class="metric">${cases.filter(c=>c.status!=="Closed").length}</div><div class="sub">${cases.length} total case(s) on record.</div></div></div><div class="grid cols" style="margin-top:12px"><div><b>Advisor / case coordinator</b><p class="sub">${esc(profile.advisor||"Unassigned")}</p></div><div><b>Profile summary</b><p class="sub">${esc(profile.supportSummary||"No additional profile notes recorded.")}</p></div></div></section>`;
 const caseForm=readOnly?"":`<section class="card"><h3>Open an intervention case</h3><div class="grid cols"><div><label>Case title</label><input id="case-title" maxlength="100" placeholder="e.g. Attendance support plan" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Category</label><select id="case-category" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><option>Attendance</option><option>Academic support</option><option>Family engagement</option><option>Student services</option><option>Other</option></select><label>Priority</label><select id="case-priority" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><option>Routine</option><option>Elevated</option><option>Urgent review</option></select></div><div><label>Assigned owner</label><input id="case-owner" maxlength="80" placeholder="Staff role or synthetic owner" value="${role==="teacher"?"Teacher":"School support team"}" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Target review date</label><input id="case-due" type="date" value="${new Date(Date.now()+7*86400000).toISOString().slice(0,10)}" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Next follow-up date</label><input id="case-next-followup" type="date" value="${new Date(Date.now()+3*86400000).toISOString().slice(0,10)}" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Initial intervention plan</label><textarea id="case-plan" maxlength="1000" rows="4" placeholder="Describe practical support steps; avoid sensitive details." style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"></textarea></div></div><button class="btn primary" style="margin-top:12px" data-act="case-create">Create case</button></section>`;
 const caseCards=cases.map(c=>`<section class="card" style="margin-bottom:12px"><div class="cardhead"><div><h3>${esc(c.title)}</h3><small>${esc(c.category)} · Opened ${esc(c.openedAt)} · Owner: ${esc(c.owner)}</small></div><span class="status ${c.status==="Closed"?"":"watch"}">${esc(c.status)} · ${esc(c.priority)}</span></div><p class="sub"><b>Intervention plan:</b> ${esc(c.plan)}</p>${c.closureNote?`<p class="sub"><b>Closure note:</b> ${esc(c.closureNote)}</p>`:""}<div class="grid cols"><div><b>Documented follow-ups (${(c.followups||[]).length})</b>${(c.followups||[]).map(f=>`<div class="notice"><div><strong>${esc(f.date)} · ${esc(f.kind)}</strong><small>${esc(f.note)}</small></div></div>`).join("")||`<p class="sub">No follow-ups documented.</p>`}</div><div><b>Family contact history (${(c.contacts||[]).length})</b>${(c.contacts||[]).map(f=>`<div class="notice"><div><strong>${esc(f.date)} · ${esc(f.method)} · ${esc(f.outcome)}</strong><small>${esc(f.note||"No additional detail")}</small></div></div>`).join("")||`<p class="sub">No family contacts documented.</p>`}</div></div>${readOnly?"":`<div class="toolbar" style="margin-top:12px"><input id="followup-note-${c.id}" maxlength="500" placeholder="Follow-up note" style="flex:1;min-width:180px"><select id="followup-kind-${c.id}"><option>Check-in</option><option>Plan review</option><option>Teacher update</option><option>Progress review</option></select><button class="btn" data-act="case-followup" data-case="${c.id}">Add follow-up</button></div><div class="toolbar"><select id="contact-method-${c.id}"><option>Phone</option><option>Email</option><option>Meeting</option><option>Portal message</option></select><select id="contact-outcome-${c.id}"><option>Reached family</option><option>Left message</option><option>Meeting scheduled</option><option>No response</option></select><input id="contact-note-${c.id}" maxlength="300" placeholder="Contact note" style="flex:1;min-width:160px"><button class="btn" data-act="case-contact" data-case="${c.id}">Log family contact</button></div><div class="toolbar"><select id="case-status-${c.id}"><option ${c.status==="Open"?"selected":""}>Open</option><option ${c.status==="Monitoring"?"selected":""}>Monitoring</option><option ${c.status==="Plan active"?"selected":""}>Plan active</option><option ${c.status==="Closed"?"selected":""}>Closed</option></select><input id="case-closure-${c.id}" maxlength="300" placeholder="Closure note (required to close)" value="${esc(c.closureNote||"")}" style="flex:1;min-width:180px"><button class="btn primary" data-act="case-update" data-case="${c.id}">Save case status</button></div>`}</section>`).join("")||`<section class="card"><p class="muted">No intervention cases are recorded for this learner.</p></section>`;
 const timelineHtml=`<section class="card"><div class="cardhead"><h3>Longitudinal activity timeline</h3><small>${timeline.length} recent items</small></div>${timeline.map(t=>`<div class="schoolrow"><div class="schoolbadge">${t.type==="Attendance"?"◷":t.type==="Learning"?"✎":t.type==="Family contact"?"✉":"⚑"}</div><div class="schoolinfo"><b>${esc(t.title)}</b><small>${esc(t.date)} · ${esc(t.type)} · ${esc(t.detail)}</small></div></div>`).join("")||`<p class="muted">No longitudinal activity is available yet.</p>`}</section>`;
 return shellHead("Student services","Student profile & intervention cases","Review a learner's longitudinal record, coordinate support and document follow-through.")+intro+selector+profileCard+caseForm+`<section style="margin-top:15px"><div class="cardhead"><h3>Intervention case register</h3><small>${cases.length} case(s)</small></div>${caseCards}</section>`+timelineHtml;
}
function studentServices(){
 const today=new Date().toISOString().slice(0,10),cases=learning.studentCases||[];
 const rows=cases.map(c=>{
  const st=learning.students.find(x=>x.id===c.studentId)||{},opened=c.openedAt||today;
  const due=c.dueDate||new Date(new Date(opened+"T12:00:00").getTime()+7*86400000).toISOString().slice(0,10);
  const followDue=c.nextFollowupDate||due,closed=c.status==="Closed";
  const overdue=!closed&&due<today,followOverdue=!closed&&followDue<today;
  return {...c,student:st,due,followDue,overdue,followOverdue,school:st.school||"Unassigned school"};
 }).sort((a,b)=>(a.overdue===b.overdue? a.due.localeCompare(b.due):(a.overdue?-1:1)));
 const open=rows.filter(c=>c.status!=="Closed"),overdue= open.filter(c=>c.overdue||c.followOverdue),urgent=open.filter(c=>c.priority==="Urgent review"||c.escalation==="Level 2"||c.escalation==="Level 3"),unassigned=open.filter(c=>!c.owner||/unassigned/i.test(c.owner));
 const ownerCounts={};open.forEach(c=>ownerCounts[c.owner||"Unassigned"]=(ownerCounts[c.owner||"Unassigned"]||0)+1);
 const schoolCounts={};open.forEach(c=>schoolCounts[c.school]=(schoolCounts[c.school]||0)+1);
 const maxOwner=Math.max(1,...Object.values(ownerCounts)),maxSchool=Math.max(1,...Object.values(schoolCounts));
 const monthCounts={};cases.forEach(c=>{let m=(c.openedAt||today).slice(0,7);monthCounts[m]=(monthCounts[m]||0)+1});
 const trend=Object.entries(monthCounts).sort((a,b)=>a[0].localeCompare(b[0])).slice(-6);
 const caseTable=rows.map(c=>`<tr>
  <td><b>${esc(c.title)}</b><br><span class="muted">${esc(c.id)} · ${esc(c.category)}</span></td>
  <td>${esc(c.student.name||c.studentId)}<br><span class="muted">${esc(c.school)}</span></td>
  <td><span class="status ${c.status==="Closed"?"":c.overdue||c.followOverdue?"attn":"watch"}">${esc(c.status)}</span><br><small class="muted">${esc(c.priority)} · ${esc(c.escalation||"Level 0")}</small></td>
  <td>${esc(c.owner||"Unassigned")}</td><td>${esc(c.due)}${c.overdue?'<br><span class="bad">Overdue</span>':""}<br><small class="muted">Next: ${esc(c.followDue)}</small>${c.followOverdue?'<br><span class="bad">Follow-up overdue</span>':""}</td>
  <td>${(c.followups||[]).length} follow-ups<br>${(c.contacts||[]).length} contacts</td>
  <td>${c.status==="Closed"?"—":`<button class="btn" data-act="services-edit" data-case="${esc(c.id)}">Manage</button>`}</td>
 </tr>`).join("")||'<tr><td colspan="7" class="empty">No intervention cases exist yet. Create a case from a student profile.</td></tr>';
 const intro=`<div class="persona-note"><b>District student services coordination:</b> this workspace aggregates the synthetic intervention cases created in student profiles. Overdue indicators use locally entered due dates and the device's current date. They are workflow reminders—not student risk scores, diagnoses, legal determinations, or automated eligibility decisions.</div>`;
 return shellHead("Student services leadership","Student Services Command Center","Coordinate case ownership, workload, overdue follow-ups, escalation and school-level service activity.",`<button class="btn" data-act="services-export">Export case register</button><button class="btn primary" data-act="services-refresh">Refresh dashboard</button>`)+intro+
 `<div class="grid kpis">${kpi("Open cases",open.length,"Across the synthetic district","▣")}${kpi("Overdue actions",overdue.length,"Case or next follow-up date passed","◷",overdue.length?"warn":"good")}${kpi("Urgent / escalated",urgent.length,"Urgent review or escalation level 2–3","⚑",urgent.length?"warn":"good")}${kpi("Unassigned cases",unassigned.length,"Require a named owner","♙",unassigned.length?"warn":"good")}</div>
 <div class="grid cols"><section class="card"><div class="cardhead"><h3>Case ownership & workload</h3><small>Open cases by owner</small></div>${Object.entries(ownerCounts).sort((a,b)=>b[1]-a[1]).map(([n,v])=>`<div class="barrow"><span class="barname">${esc(n)}</span><div class="track"><div class="fill" style="width:${v/maxOwner*100}%"></div></div><span class="barval">${v}</span></div>`).join("")||'<p class="muted">No active case assignments.</p>'}</section>
 <section class="card"><div class="cardhead"><h3>Open cases by school</h3><small>School distribution</small></div>${Object.entries(schoolCounts).sort((a,b)=>b[1]-a[1]).map(([n,v])=>`<div class="barrow"><span class="barname">${esc(n)}</span><div class="track"><div class="fill" style="width:${v/maxSchool*100}%"></div></div><span class="barval">${v}</span></div>`).join("")||'<p class="muted">No active cases by school.</p>'}</section></div>
 <div class="grid cols"><section class="card"><div class="cardhead"><h3>Case openings over time</h3><small>By opened month · all cases</small></div>${trend.map(([m,v])=>`<div class="barrow"><span class="barname">${esc(m)}</span><div class="track"><div class="fill" style="width:${v/Math.max(1,...trend.map(x=>x[1]))*100}%"></div></div><span class="barval">${v}</span></div>`).join("")||'<p class="muted">No case history yet.</p>'}</section>
 <section class="card"><div class="cardhead"><h3>Service coordination checks</h3></div><div class="notice"><span class="nicon">◷</span><div><strong>${overdue.length} overdue case or follow-up dates</strong><small>Review the queue and update next action dates.</small></div></div><div class="notice"><span class="nicon">♙</span><div><strong>${unassigned.length} open cases need ownership</strong><small>Assign a responsible staff role or synthetic owner.</small></div></div><div class="notice"><span class="nicon">⚑</span><div><strong>${urgent.length} urgent or escalated cases</strong><small>Use district policy and professional judgment for escalation.</small></div></div></section></div>
 <section class="card"><div class="cardhead"><h3>District-wide intervention queue</h3><small>${rows.length} total cases · ${open.length} open</small></div><div class="toolbar"><input id="services-search" placeholder="Search learner, school, owner or case…" data-on-input="filterServiceCases()"><select id="services-status" data-on-change="filterServiceCases()"><option value="">All statuses</option><option>Open</option><option>Monitoring</option><option>Plan active</option><option>Closed</option></select><select id="services-school" data-on-change="filterServiceCases()"><option value="">All schools</option>${[...new Set(rows.map(c=>c.school))].map(x=>`<option>${esc(x)}</option>`).join("")}</select></div><div class="tablewrap"><table class="table"><thead><tr><th>Case</th><th>Learner / school</th><th>Status / priority</th><th>Owner</th><th>Due dates</th><th>Activity</th><th>Action</th></tr></thead><tbody id="services-case-table">${caseTable}</tbody></table></div></section>
 <section class="card" style="margin-top:14px"><div class="cardhead"><h3>Student services operating guidance</h3><small>Human-reviewed workflow</small></div><p class="sub">Use documented school and district procedures to determine assignment, urgency, escalation, family contact, access, retention and closure. Do not place sensitive diagnoses, protected characteristics, detailed family circumstances, or unnecessary personally identifiable information in this synthetic demonstration.</p></section>`;
}
function filterServiceCases(){
 const q=(document.getElementById("services-search")?.value||"").toLowerCase(),status=document.getElementById("services-status")?.value||"",school=document.getElementById("services-school")?.value||"";
 const rows=(learning.studentCases||[]).map(c=>{let st=learning.students.find(x=>x.id===c.studentId)||{};return {...c,student:st,school:st.school||"Unassigned school"}}).filter(c=>(!status||c.status===status)&&(!school||c.school===school)&&[c.title,c.id,c.owner,c.student.name,c.school,c.category].join(" ").toLowerCase().includes(q));
 const body=document.getElementById("services-case-table");if(!body)return;
 body.innerHTML=rows.map(c=>`<tr><td><b>${esc(c.title)}</b><br><span class="muted">${esc(c.id)} · ${esc(c.category)}</span></td><td>${esc(c.student.name||c.studentId)}<br><span class="muted">${esc(c.school)}</span></td><td>${esc(c.status)}<br><small>${esc(c.priority)} · ${esc(c.escalation||"Level 0")}</small></td><td>${esc(c.owner||"Unassigned")}</td><td>${esc(c.dueDate||c.openedAt||"—")}<br><small>Next: ${esc(c.nextFollowupDate||"—")}</small></td><td>${(c.followups||[]).length} follow-ups<br>${(c.contacts||[]).length} contacts</td><td>${c.status==="Closed"?"—":`<button class="btn" data-act="services-edit" data-case="${esc(c.id)}">Manage</button>`}</td></tr>`).join("")||'<tr><td colspan="7" class="empty">No cases match these filters.</td></tr>';
}
function academics(){return shellHead("Teaching & learning","Academic performance","District-level academic indicators for demonstration and board presentation.")+`<div class="grid kpis">${kpi("On-track course completion","86.4%","Illustrative district measure","▤","good")}${kpi("Benchmark proficiency","62.8%","Illustrative assessment measure","◎")}${kpi("Schools reporting","12 / 12","Synthetic reporting coverage","✓","good")}${kpi("Intervention flags","47","Illustrative support indicators","⚑","warn")}</div><div class="grid cols"><section class="card"><div class="cardhead"><h3>Academic priorities</h3><small>District planning view</small></div>${[["Literacy growth","72%"],["Mathematics proficiency","61%"],["Course completion","86%"],["Graduation readiness","89%"]].map(([n,v])=>`<div style="margin:17px 0"><div class="cardhead"><b style="font-size:12px">${n}</b><b>${v}</b></div><div class="track"><div class="fill" style="width:${parseFloat(v)}%"></div></div></div>`).join("")}</section><section class="card"><div class="cardhead"><h3>District focus areas</h3></div><div class="notice"><span class="nicon">◎</span><div><strong>Early literacy</strong><small>Strengthen K–3 progress monitoring</small></div></div><div class="notice"><span class="nicon">∑</span><div><strong>Middle grades mathematics</strong><small>Coordinate intervention and enrichment</small></div></div><div class="notice"><span class="nicon">🎓</span><div><strong>Graduation pathways</strong><small>Monitor readiness and course completion</small></div></div></section></div>`}
function operations(){return shellHead("District services","Operations & resources","A district-level view of facilities, staffing and operational readiness.")+`<div class="grid kpis">${kpi("Facilities","12","Schools in operating portfolio","⌂")}${kpi("Staffing coverage","96.2%","Illustrative filled-position rate","♙","good")}${kpi("Open work orders","23","Synthetic facilities queue","⚒","warn")}${kpi("Service availability","99.7%","Simulated platform indicator","◉","good")}</div><div class="grid sectiongrid">${[["Facilities & maintenance","23 open work orders","Track building requests, maintenance priorities and school-level service needs.","⚒"],["Staffing & workforce","96.2% coverage","Review illustrative staffing capacity and workforce indicators.","♙"],["Technology services","99.7% availability","Monitor district technology service status and operational notices.","⌘"]].map(x=>`<div class="card"><div class="agenticon">${x[3]}</div><h3>${x[0]}</h3><div class="metric">${x[1]}</div><p class="sub">${x[2]}</p><button class="btn" data-on-click="toast('${x[0]} demo workspace opened')">Open workspace →</button></div>`).join("")}</div>`}
function agentContract(i){
 const contracts=[
  {scope:"District-wide synthetic school and enrollment summaries",inputs:"School directory, enrollment totals, attendance rollups",output:"Decision-support summary with source indicators",guard:"Cannot make student-level decisions, contact families, or change records."},
  {scope:"Infrastructure planning workspace",inputs:"Synthetic building and capacity planning fields available in this demo",output:"Capacity and planning review checklist",guard:"Cannot inspect live networks, devices, cloud accounts, or facilities systems."},
  {scope:"Application workflow and release operations",inputs:"Local demo workflow state and visible application sections",output:"Operational readiness checklist",guard:"Cannot deploy code, restart services, modify accounts, or run shell commands."},
  {scope:"District indicators and application-visible alerts",inputs:"Synthetic attendance and school-level indicators",output:"Monitoring summary and review flags",guard:"Cannot monitor production telemetry, page staff, or claim live service health."}
 ];
 return contracts[i]||contracts[0];
}
function agentBrief(i){
 const schools=[...data.schools],total=schools.reduce((n,s)=>n+(Number(s.students)||0),0),avg=schools.length?schools.reduce((n,s)=>n+(Number(s.attendance)||0),0)/schools.length:0;
 const low=schools.filter(s=>Number(s.attendance)<92).sort((a,b)=>a.attendance-b.attendance);
 const top=schools.slice().sort((a,b)=>b.students-a.students)[0];
 if(i===0)return {headline:"District snapshot prepared",detail:`${schools.length} synthetic schools · ${fmt(total)} enrollments · ${avg.toFixed(1)}% unweighted school attendance average.`,review:low.length?`${low.length} schools are below the 92% demo review threshold; lowest: ${low[0].name} (${Number(low[0].attendance).toFixed(1)}%).`:"No school is below the 92% demo review threshold.",basis:"Calculated from the current local school directory."};
 if(i===1)return {headline:"Infrastructure planning review",detail:`${schools.length} school records are available for planning. Largest enrollment: ${top?top.name:"Not available"} (${top?fmt(top.students):"—"}).`,review:"Confirm building capacity, utilization, connectivity, and lifecycle data before making a capital decision.",basis:"School directory only; no live infrastructure telemetry is connected."};
 if(i===2)return {headline:"Platform operations checklist",detail:"The local demo interface and its visible workflows are available for manual review.",review:"Verify authentication configuration, database migrations, backups, monitoring, deployment health, and recovery procedures in the target environment.",basis:"This is a checklist, not a live deployment or service-health test."};
 return {headline:"District indicator review",detail:`${low.length} of ${schools.length} synthetic schools fall below the 92% attendance review threshold.`,review:low.slice(0,3).map(s=>`${s.name}: ${Number(s.attendance).toFixed(1)}%`).join(" · ")||"No low-attendance school indicators in the current demo dataset.",basis:"Calculated from synthetic school-level attendance values; not a live alert."};
}
function agents(){return shellHead("Intelligence layer","District AI agents","Four defined operational roles with transparent, rule-based demo outputs. No external AI inference or live system integrations are active.")+agentSystemArtwork()+`<div class="grid agentgrid">${data.agents.map((a,i)=>{const c=agentContract(i);return `<div class="card agent">${agentArtwork(i)}<div class="agenttop"><div class="agenticon">${a.icon}</div><span class="status">Demo only</span></div><h3>${esc(a.name)}</h3><div class="sub">${esc(a.role)}</div><p>${esc(a.desc)}</p><div class="eyebrow">Authorized demo scope</div><p>${esc(c.scope)}</p><div class="eyebrow">Inputs</div><p>${esc(c.inputs)}</p><div class="eyebrow">Output</div><p>${esc(c.output)}</p><div class="eyebrow">Boundary</div><p>${esc(c.guard)}</p><button class="btn primary" data-on-click="runAgent(${i})">Run local analysis</button></div>`}).join("")}</div>${projectVisualGallery()}<div class="card" style="margin-top:16px"><div class="cardhead"><h3>Latest agent result</h3><small>Deterministic local analysis</small></div><div id="agentResult" class="sub">Choose an agent to generate a result from the current synthetic dataset. Results are not AI-generated recommendations.</div></div><div class="card" style="margin-top:16px"><div class="cardhead"><h3>Agent activity</h3><small>Local simulation history</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Time</th><th>Agent / Event</th><th>Scope</th><th>Result</th></tr></thead><tbody>${data.activity.map(a=>`<tr>${a.map((v,i)=>`<td>${i===1?`<b>${esc(v)}</b>`:esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div><div class="card" style="margin-top:16px"><h3>Operating principle</h3><p class="sub">Agents are role labels and deterministic demonstrations in this release. The local coordinator records bounded specialist handoffs, but agents do not call an LLM, access external systems, execute commands, or make decisions. Any future connected agent must use the signed-in user's server-side permissions, minimize student data, log access, and require human approval for consequential actions.</p></div>`+projectArtwork("eduos-core-services-flow.png","Core services and control flow","Original project service-flow illustration","Bootstrap, enrollment, health telemetry and policy-driven update services.")}
function reports(){return shellHead("District intelligence","Reports & data","Review district indicators and export the synthetic demonstration dataset.",`<button class="btn primary" data-on-click="exportData()">↓ Export JSON</button>`)+`<div class="grid sectiongrid">${[["District snapshot",fmt(districtTotal())+" students","Enrollment and school network summary."],["Attendance report",districtAvg()+"% average","School-level attendance performance."],["School directory",data.schools.length+" schools","District school directory and operating signals."]].map((x,i)=>`<div class="card"><div class="eyebrow">Report ${i+1}</div><h3>${x[0]}</h3><div class="metric">${x[1]}</div><p class="sub">${x[2]}</p><button class="btn" data-on-click="exportData()">Export dataset →</button></div>`).join("")}</div><div class="card" style="margin-top:16px"><h3>Demo data governance</h3><p class="sub">All names, counts, indicators, alerts and activity in this application are synthetic. Browser changes are stored in localStorage on this device. No real student information is requested or transmitted. This application is not an SIS, emergency-response system, or production district platform.</p><button class="btn" data-on-click="resetDemo()">Reset synthetic data</button></div>`}

const regionPositions={North:[50,18],West:[18,50],Central:[50,50],East:[82,48],South:[50,82]};
function districtMap(){let pts=data.schools.map((s,i)=>{let base=regionPositions[s.region]||[50,50],jitter=((i%3)-1)*5;return {...s,x:Math.max(9,Math.min(91,base[0]+jitter)),y:Math.max(10,Math.min(90,base[1]+(i%2?4:-4)))}});
return shellHead("District geography","School network map","A schematic district map showing the synthetic school network. Positions are illustrative, not geographic.",`<button class="btn" data-on-click="go('schools')">School directory →</button>`)
+`<div class="grid cols"><section class="card"><div class="cardhead"><h3>Northstar Unified · schematic view</h3><small>${pts.length} school sites</small></div>
<div style="position:relative;min-height:430px;border-radius:12px;overflow:hidden;background:linear-gradient(135deg,#eaf1f7,#f7fafc);border:1px solid #e0e8ef">
<svg viewBox="0 0 600 430" preserveAspectRatio="none" style="position:absolute;width:100%;height:100%;inset:0">
<path d="M0 140 Q150 100 300 155 T600 130 M0 300 Q150 255 300 300 T600 280 M170 0 Q130 200 190 430 M420 0 Q470 180 400 430" fill="none" stroke="#d4e0ea" stroke-width="2" stroke-dasharray="7 7"/>
<path d="M0 215 Q180 185 300 215 T600 205" fill="none" stroke="#c6d6e4" stroke-width="5"/>
<path d="M300 0 Q270 200 300 430" fill="none" stroke="#c6d6e4" stroke-width="5"/>
<circle cx="300" cy="215" r="50" fill="#dcebf6" opacity=".8"/><text x="300" y="219" text-anchor="middle" fill="#5b7690" font-size="12" font-weight="700">DISTRICT</text>
</svg>
${pts.map((q,i)=>`<button title="${esc(q.name)} · ${esc(q.attendance)}% attendance" data-on-click="showSchool('${q.id}')" style="position:absolute;left:${q.x}%;top:${q.y}%;transform:translate(-50%,-50%);width:28px;height:28px;border:2px solid white;border-radius:50%;background:${q.status==="Attention"?"#bd5555":q.status==="Monitor"?"#d69a36":"#2878bd"};color:white;font-size:10px;font-weight:900;box-shadow:0 2px 8px #17324a55">${i+1}</button>`).join("")}
<div style="position:absolute;left:12px;bottom:12px;background:#ffffffed;border:1px solid #dce5ed;border-radius:9px;padding:9px 11px;font-size:10px;color:#52677d">● School site · select a numbered marker</div>
</div><div class="legend"><span><i class="dot" style="background:#2878bd"></i>On track</span><span><i class="dot" style="background:#d69a36"></i>Monitor</span><span><i class="dot" style="background:#bd5555"></i>Attention</span></div></section>
<section class="card"><div class="cardhead"><h3>Regional overview</h3><small>School count & enrollment</small></div>${["North","South","East","West","Central"].map(r=>{let a=data.schools.filter(x=>x.region===r);return `<div style="padding:11px 0;border-bottom:1px solid #edf0f4"><div class="cardhead"><b style="font-size:12px">${r} Region</b><b>${a.length} schools</b></div><div class="sub">${fmt(a.reduce((n,x)=>n+x.students,0))} students · ${a.length?(a.reduce((n,x)=>n+x.attendance,0)/a.length).toFixed(1):"—"}% avg attendance</div></div>`}).join("")}</section></div>`}
function showSchool(id){let x=data.schools.find(s=>s.id===id);if(!x)return;currentSchool=id;go("schooldetail")}
let currentSchool=data.schools[0]?.id;
function schooldetail(){let x=data.schools.find(s=>s.id===currentSchool)||data.schools[0];if(!x)return shellHead("Principal workspace","No school selected","Add a synthetic school to begin.");return shellHead("Principal workspace",esc(x.name),"School-level command center · synthetic records.",`<button class="btn" data-on-click="go('schools')">← All schools</button><button class="btn primary" data-on-click="toast('School report prepared for demo')">Generate school report</button>`)
+`<div class="toolbar"><label style="font-size:11px;font-weight:800;align-self:center">Select school</label><select data-on-change="openSchoolDetail(this.value)">${data.schools.map(q=>`<option value="${q.id}" ${q.id===x.id?"selected":""}>${esc(q.name)}</option>`).join("")}</select></div>
<div class="grid kpis">${kpi("Enrollment",fmt(x.students),"Synthetic school roster","♙")}${kpi("Attendance",esc(x.attendance)+"%","School daily indicator","◷",x.attendance<92?"warn":"good")}${kpi("School status",x.status,"District operating signal","⌂",x.status==="Attention"?"bad":"good")}${kpi("Region",esc(x.region),"District geography","⌖")}</div>
<div class="grid cols"><section class="card"><div class="cardhead"><h3>Principal's daily checklist</h3><small>Illustrative workflow</small></div>${[["Review attendance exceptions","Student services"],["Confirm substitute coverage","Staffing"],["Review facilities requests","Operations"],["Check academic intervention list","Teaching & learning"],["Send weekly family update","Communications"]].map((v,i)=>`<div class="schoolrow"><input type="checkbox" aria-label="${v[0]}" data-on-change="toast('Checklist updated')"><div class="schoolinfo"><b>${v[0]}</b><small>${v[1]}</small></div><span class="status">Open</span></div>`).join("")}</section><section class="card"><div class="cardhead"><h3>School leadership snapshot</h3></div><div class="notice"><span class="nicon">◷</span><div><strong>Attendance signal</strong><small>${x.attendance<92?"Review attendance trend and identify support needs.":"Attendance indicator is within the illustrative target range."}</small></div></div><div class="notice"><span class="nicon">♙</span><div><strong>Enrollment</strong><small>${fmt(x.students)} students in the synthetic school profile.</small></div></div><div class="notice"><span class="nicon">⚑</span><div><strong>District coordination</strong><small>Principal workspace is connected to district-level demo indicators.</small></div></div></section></div>`}
const deptSeed=[
{name:"Human Resources",owner:"District HR",metric:"96.2%",label:"Staffing coverage",tasks:14,icon:"♙",detail:"Position coverage, recruitment pipeline, certification and workforce planning."},
{name:"Finance & Budget",owner:"Chief Financial Office",metric:"$184.6M",label:"Illustrative annual budget",tasks:7,icon:"$",detail:"Budget allocation, school funding, purchasing and expenditure review."},
{name:"Transportation",owner:"Transportation Services",metric:"86",label:"Illustrative active routes",tasks:5,icon:"🚌",detail:"Route planning, fleet readiness, dispatch coordination and service notices."},
{name:"Facilities",owner:"Facilities & Operations",metric:"23",label:"Open work orders",tasks:23,icon:"⚒",detail:"Building maintenance, inspections, capital planning and work-order status."},
{name:"Technology",owner:"Technology Services",metric:"99.7%",label:"Simulated service availability",tasks:3,icon:"⌘",detail:"Devices, network services, identity operations and platform availability."}
];
function departments(){return shellHead("District administration","Department workspaces","A shared operating view for the district's core administrative departments.")+`<div class="grid sectiongrid">${deptSeed.map((d,i)=>`<div class="card"><div class="agenttop"><div class="agenticon">${d.icon}</div><span class="status ${d.tasks>15?"watch":""}">${d.tasks} open items</span></div><h3>${d.name}</h3><div class="metric">${d.metric}</div><div class="sub">${d.label}</div><p class="sub" style="min-height:42px;margin-top:10px">${d.detail}</p><button class="btn" data-on-click="openDepartment(${i})">Open department →</button></div>`).join("")}</div><div class="card" style="margin-top:16px"><div class="cardhead"><h3>Cross-department coordination</h3><small>District-level view</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Department</th><th>Owner</th><th>Work queue</th><th>Priority</th><th>Status</th></tr></thead><tbody>${deptSeed.map(d=>`<tr><td><b>${d.name}</b></td><td>${d.owner}</td><td>${d.tasks} items</td><td>${d.tasks>15?"High":"Normal"}</td><td><span class="status ${d.tasks>15?"watch":""}">${d.tasks>15?"Review":"Active"}</span></td></tr>`).join("")}</tbody></table></div></div>`}
function openDepartment(i){let d=deptSeed[i];document.getElementById("modal").innerHTML=`<h2>${d.name}</h2><p>${d.detail}</p><div class="notice"><span class="nicon">${d.icon}</span><div><strong>${d.metric} · ${d.label}</strong><small>${d.tasks} illustrative open work items · ${d.owner}</small></div></div><p class="sub">This is a standalone department workspace concept. No payroll, banking, fleet, HR or facilities systems are connected.</p><div class="modalfoot"><button class="btn" data-on-click="closeModal()">Close</button><button class="btn primary" data-on-click="closeModal();toast('Department workspace opened')">Open workspace</button></div>`;document.getElementById("modalback").classList.add("show")}
function board(){return shellHead("Executive leadership","Superintendent & board","A concise district performance brief for executive review and board discussion.",`<button class="btn" data-on-click="printPage()">Print board brief</button><button class="btn primary" data-on-click="exportData()">Export source data</button>`)+`<div class="grid kpis">${kpi("District enrollment",fmt(districtTotal()),"12 synthetic schools","♙")}${kpi("Attendance",esc(districtAvg())+"%","Weighted school average","◷")}${kpi("School network",data.schools.length,"Across five regions","⌂")}${kpi("Schools needing review",data.schools.filter(s=>s.status!=="On track").length,"Monitor or attention status","⚑","warn")}</div><div class="grid cols"><section class="card"><div class="eyebrow">Superintendent's briefing</div><h3 style="font-size:18px;margin:8px 0">District operating summary</h3><p class="sub">Northstar Unified's demonstration portfolio includes ${data.schools.length} schools and ${fmt(districtTotal())} students. The weighted attendance indicator is ${districtAvg()}%. ${data.schools.filter(s=>s.status!=="On track").length} schools are flagged for additional review in this illustrative scenario.</p><h3 style="margin-top:20px">Discussion priorities</h3><ol style="padding-left:19px;color:#52647a;font-size:12px;line-height:2"><li>Review attendance improvement plans for schools below 92%.</li><li>Align academic intervention resources to district focus areas.</li><li>Review staffing coverage and facilities work queues.</li><li>Confirm district reporting cadence and school-level accountability.</li></ol></section><section class="card"><div class="cardhead"><h3>Board dashboard indicators</h3><small>Illustrative only</small></div>${[["Student experience","Progress monitoring"],["Academic outcomes","Benchmark proficiency"],["Operational stewardship","Budget and facilities"],["Workforce","Staffing coverage"],["Family engagement","Communication access"]].map((x,i)=>`<div class="schoolrow"><div class="schoolbadge">${i+1}</div><div class="schoolinfo"><b>${x[0]}</b><small>${x[1]}</small></div><span class="status">${i===2?"Review":"Tracking"}</span></div>`).join("")}</section></div><div class="card" style="margin-top:16px"><div class="cardhead"><h3>School-level oversight</h3><small>Executive summary</small></div><div class="tablewrap"><table class="table"><thead><tr><th>School</th><th>Enrollment</th><th>Attendance</th><th>Region</th><th>Signal</th></tr></thead><tbody>${[...data.schools].sort((a,b)=>a.attendance-b.attendance).map(x=>`<tr><td><b>${esc(x.name)}</b></td><td>${fmt(x.students)}</td><td>${esc(x.attendance)}%</td><td>${esc(x.region)}</td><td><span class="status ${x.status==="Attention"?"attn":x.status==="Monitor"?"watch":""}">${x.status}</span></td></tr>`).join("")}</tbody></table></div><p class="sub" style="margin-top:12px">All metrics and school names are synthetic demonstration data, not official district performance measures.</p></div>`}
function command(){
 const runs=Array.isArray(data.agentRuns)?data.agentRuns:[];
 return shellHead("EduOS intelligence","Unified AI command","A governed local orchestration demonstration. Christie coordinates bounded specialist analyses; no external AI services are called.")+
 `<div class="grid cols"><section class="card"><div class="cardhead"><h3>Ask the district command interface</h3><span class="status">Local simulation</span></div><p class="sub">Try: “attendance”, “school enrollment”, “building capacity”, “platform operations”, or “monitoring”. The router uses aggregate synthetic data only.</p><form data-on-submit="askDistrict(event)"><input id="districtPrompt" maxlength="240" placeholder="Ask about district operations…" style="width:100%;padding:13px;border:1px solid var(--line);border-radius:9px;margin:12px 0"><button class="btn primary" type="submit">Coordinate district response →</button></form><div id="commandAnswer" class="notice" style="margin-top:16px"><span class="nicon">✧</span><div><strong>Ready for a district question</strong><small>Each run records the routing sequence and local analysis basis. The original prompt is not retained in the activity log.</small></div></div></section><section class="card"><div class="cardhead"><h3>Agent responsibilities</h3></div>${data.agents.map((a,i)=>`<div class="schoolrow agent-responsibility">${agentArtwork(i,true)}<div class="schoolinfo"><b>${esc(a.name)}</b><small>${esc(a.role)}</small></div><span class="status">Bounded</span></div>`).join("")}<p class="sub" style="margin-top:12px">Christie coordinates and summarizes. Specialists return only their defined, aggregate local analysis.</p></section></div>
 <div class="card" style="margin-top:16px"><div class="cardhead"><h3>Recent orchestration runs</h3><small>${runs.length} locally retained · max 20</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Run</th><th>Category</th><th>Handoff sequence</th><th>Outcome</th><th>Audit</th></tr></thead><tbody>${runs.map(r=>`<tr><td><b>${esc(r.id)}</b><br><span class="muted">${esc(r.time)}</span></td><td>${esc(r.category)}</td><td>${esc((r.route||[]).join(" → "))}</td><td>${esc(r.status)}</td><td>${esc(r.auditStatus||"Local only")}</td></tr>`).join("")||'<tr><td colspan="5" class="empty">No coordinated runs yet.</td></tr>'}</tbody></table></div></div>
 <div class="card" style="margin-top:16px"><div class="cardhead"><h3>Governance boundary</h3></div><p class="sub">This is a local orchestration simulation, not an authenticated agent runtime. It processes only aggregate synthetic school data and does not use persona selection as an authorization control. No student-level records, sensitive case notes, external model inference, live telemetry, shell commands, deployments, or system changes are involved. A connected implementation must enforce the signed-in user's server-side permissions at every handoff and write an immutable server audit record.</p></div>`
}
function classifyDistrictQuestion(q){
 const v=String(q||"").toLowerCase();
 if(/attendance|absen|present|absence/.test(v))return {category:"attendance",specialists:[3]};
 if(/building|capacity|infrastructure|network|device|connectivity|facilit(y|ies)|maintenance/.test(v))return {category:"infrastructure",specialists:[1]};
 if(/platform|deploy|deployment|release|backup|security|service health|operations|monitor/.test(v))return {category:"platform-operations",specialists:[2,3]};
 if(/school|enroll|district|student count/.test(v))return {category:"district-overview",specialists:[]};
 return {category:"general-district-question",specialists:[]};
}
function runDistrictOrchestration(question){
 const route=classifyDistrictQuestion(question),now=new Date(),id="ORCH-"+now.getTime().toString(36).toUpperCase(),steps=[];
 // Christie is the coordinator. Specialists are invoked only for the matching aggregate topic.
 steps.push({agent:"Christie AI",stage:"intake",detail:"Classified the request and selected the permitted aggregate-data workflow."});
 for(const index of route.specialists){
  const a=data.agents[index],brief=agentBrief(index);
  steps.push({agent:a.name,stage:"specialist-analysis",detail:brief.headline+" — "+brief.detail,basis:brief.basis,review:brief.review});
 }
 const chief=agentBrief(0);
 steps.push({agent:"Christie AI",stage:"synthesis",detail:route.category==="attendance"?`District attendance overview: ${districtAvg()}% weighted attendance; ${data.schools.filter(x=>Number(x.attendance)<92).length} schools are below the 92% demo review threshold.`:route.category==="infrastructure"?`Infrastructure planning review covers ${data.schools.length} synthetic school records. ${chief.detail}`:route.category==="platform-operations"?`Platform review combines Vulcan's operational checklist with Aurora's synthetic indicator review. ${chief.detail}`:chief.detail,basis:"Current local synthetic school directory; no live district systems or external AI inference."});
 const run={id,time:now.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}),category:route.category,route:steps.map(x=>x.agent),status:"Completed · local simulation",auditStatus:"Local only",steps};
 data.agentRuns=Array.isArray(data.agentRuns)?data.agentRuns:[];data.agentRuns.unshift(run);data.agentRuns=data.agentRuns.slice(0,20);
 // Store routing events, not the user's raw prompt, to avoid retaining arbitrary or sensitive text.
 for(const step of steps){data.activity.unshift([run.time,`${step.agent} · ${step.stage}`,route.category,step.detail]);}
 data.activity=data.activity.slice(0,40);save();return run;
}
async function askDistrict(e){
 e.preventDefault();const field=document.getElementById("districtPrompt"),q=(field?.value||"").trim();
 if(!q){toast("Enter a district operations question");field?.focus();return}
 if(q.length>240){toast("Keep the question under 240 characters");return}
 const run=runDistrictOrchestration(q),final=run.steps[run.steps.length-1],html=`<div><strong>Christie AI · Coordinated response</strong><small>${esc(final.detail)}</small><div style="margin-top:10px"><b>Handoff trace</b><ol style="margin:6px 0 8px 18px;padding:0">${run.steps.map(x=>`<li><b>${esc(x.agent)}</b> · ${esc(x.stage)} — ${esc(x.detail)}</li>`).join("")}</ol><small>Basis: ${esc(final.basis)}. No external AI inference, live telemetry, or system changes occurred.</small></div></div>`;
 const target=document.getElementById("commandAnswer");if(target){target.className="notice";target.innerHTML=`<span class="nicon">✧</span>${html}`;}
 // Re-render only the recent-run table after completion, preserving the current response panel.
 const actor=window.EduOSApi?.actor;
 if(actor&&["superintendent","principal"].includes(actor.role)){
  try{await window.EduOSApi.logAgentRun(run);run.auditStatus="Server recorded";}
  catch(error){run.auditStatus="Not recorded";toast("Local run completed; server audit recording failed: "+error.message);}
 }else{run.auditStatus="Local only";}
 save();
 const table=document.querySelector("#commandAnswer")?.closest(".grid")?.nextElementSibling?.querySelector("tbody");
 if(table){table.innerHTML=data.agentRuns.map(r=>`<tr><td><b>${esc(r.id)}</b><br><span class="muted">${esc(r.time)}</span></td><td>${esc(r.category)}</td><td>${esc((r.route||[]).join(" → "))}</td><td>${esc(r.status)}</td><td>${esc(r.auditStatus||"Local only")}</td></tr>`).join("");}
 if(run.auditStatus==="Server recorded")toast("District coordination run recorded in server audit");
 else if(run.auditStatus==="Local only")toast("District coordination run recorded locally only");
}


const districtProfiles={
 northstar:{name:"Northstar Unified District",state:"Ohio",schools:12,enrollment:fmt(districtTotal()),students:districtTotal(),grade:"PK–12",deviceRatio:1.0,staffRatio:0.13,deviceMix:"Chromebook-heavy",connectivity:"Fiber / managed WAN",hosting:"Hybrid",existing:"Google Workspace + Microsoft 365",note:"Current synthetic demonstration profile"},
 small:{name:"Small rural district (sample)",state:"Ohio",schools:4,students:1850,grade:"K–12",deviceRatio:0.85,staffRatio:0.14,deviceMix:"Mixed Chromebook / Windows",connectivity:"Broadband + LTE backup",hosting:"Cloud-first",existing:"Google Workspace",note:"Illustrative sample profile"},
 medium:{name:"Mid-size district (sample)",state:"Georgia",schools:18,students:12500,grade:"PK–12",deviceRatio:1.0,staffRatio:0.12,deviceMix:"Chromebook + Windows",connectivity:"Managed fiber WAN",hosting:"Hybrid",existing:"Microsoft 365 + SIS",note:"Illustrative sample profile"},
 large:{name:"Large urban district (sample)",state:"Texas",schools:65,students:52000,grade:"PK–12",deviceRatio:1.05,staffRatio:0.11,deviceMix:"Mixed ChromeOS / Windows / iPad",connectivity:"Redundant fiber WAN",hosting:"Hybrid",existing:"Multiple district platforms",note:"Illustrative sample profile"}
};
let plannerProfile={...districtProfiles.northstar,...(data.selectedPlannerProfile||{})};
function planner(){return shellHead("District intelligence & planning","District information → system blueprint","Select a district profile or enter district details. EduOS uses the selected information to generate an editable device and system structure estimate.",`<button class="btn" data-on-click="resetPlanner()">Reset profile</button><button class="btn primary" data-on-click="exportBlueprint()">↓ Export blueprint</button>`)
 +districtLookupHTML()+`<div class="grid cols"><section class="card"><div class="cardhead"><h3>1 · Select district information</h3><small>Local demo profile</small></div>
<label class="muted" style="display:block;font-size:11px;font-weight:800;margin-bottom:6px">District profile</label>
<select id="districtPreset" data-on-change="loadDistrictPreset(this.value)" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px;margin-bottom:13px">
<option value="northstar">Northstar Unified · current demo</option><option value="small">Small rural district · sample</option><option value="medium">Mid-size district · sample</option><option value="large">Large urban district · sample</option><option value="custom">Custom district profile</option></select>
<div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
<div><label class="muted">District name</label><input id="pName" value="${esc(plannerProfile.name)}" data-on-input="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>
<div><label class="muted">State</label><select id="pState" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${["Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine","Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Oregon","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","Washington","West Virginia","Wisconsin","Wyoming"].map(x=>`<option ${plannerProfile.state===x?"selected":""}>${x}</option>`).join("")}</select></div>
<div style="grid-column:1/-1"><label class="muted">NCES district identifier (optional)</label><input id="pNces" value="${esc(plannerProfile.nces||"")}" placeholder="Enter an official NCES LEA ID if known" data-on-input="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>
<div><label class="muted">Number of schools</label><input id="pSchools" type="number" min="1" max="1000" value="${esc(plannerProfile.schools)}" data-on-input="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>
<div><label class="muted">Student enrollment</label><input id="pStudents" type="number" min="1" max="1000000" value="${esc(plannerProfile.students)}" data-on-input="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>
<div><label class="muted">Grade span</label><select id="pGrade" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${["PK–12","K–12","K–5","6–8","9–12","PK–8","Other"].map(x=>`<option ${plannerProfile.grade===x?"selected":""}>${x}</option>`).join("")}</select></div>
<div><label class="muted">Student device ratio</label><select id="pRatio" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${[[0.7,"0.7 : 1"],[0.85,"0.85 : 1"],[1,"1 : 1"],[1.05,"1.05 : 1"],[1.2,"1.2 : 1"]].map(x=>`<option value="${x[0]}" ${plannerProfile.deviceRatio===x[0]?"selected":""}>${x[1]}</option>`).join("")}</select></div>
<div><label class="muted">Device environment</label><select id="pMix" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${["Chromebook-heavy","Mixed Chromebook / Windows","Windows-heavy","Mixed ChromeOS / Windows / iPad","iPad-heavy","Unknown / assess first"].map(x=>`<option ${plannerProfile.deviceMix===x?"selected":""}>${x}</option>`).join("")}</select></div>
<div><label class="muted">Staff-to-student ratio (planning)</label><select id="pStaff" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${[[.1,"1 staff / 10 students"],[.11,"1 / 9"],[.12,"1 / 8.3"],[.13,"1 / 7.7"],[.14,"1 / 7.1"],[.15,"1 / 6.7"]].map(x=>`<option value="${x[0]}" ${plannerProfile.staffRatio===x[0]?"selected":""}>${x[1]}</option>`).join("")}</select></div>
<div><label class="muted">Connectivity</label><select id="pNetwork" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${["Fiber / managed WAN","Managed fiber WAN","Redundant fiber WAN","Broadband + LTE backup","Mixed / unknown","Assess site-by-site"].map(x=>`<option ${plannerProfile.connectivity===x?"selected":""}>${x}</option>`).join("")}</select></div>
<div><label class="muted">Hosting model</label><select id="pHosting" data-on-change="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${["Cloud-first","Hybrid","On-premises","Assess first"].map(x=>`<option ${plannerProfile.hosting===x?"selected":""}>${x}</option>`).join("")}</select></div>
<div style="grid-column:1/-1"><label class="muted">Existing platforms / notes</label><input id="pExisting" value="${esc(plannerProfile.existing)}" data-on-input="updatePlanner()" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>
</div><p class="sub" style="margin-top:12px">District profile selection currently uses built-in sample profiles or information entered here. It does not query a state agency, NCES, or a live district database.</p></section>
<section class="card"><div class="cardhead"><h3>2 · District profile summary</h3><span class="status">Selected profile</span></div><div id="plannerSummary">${plannerSummaryHTML()}</div></section></div>
<div id="blueprintResults">${blueprintHTML()}</div>`+projectArtwork("eduos-deployment-options.png","Deployment pathways","Original project deployment illustration","USB or USB-C bootable media, PXE or iPXE network boot, and air-gapped offline deployment options.")}
function plannerSummaryHTML(){let p=plannerProfile;return `<div class="eyebrow">${esc(p.state)} · ${esc(p.grade)}</div><h2 style="margin:7px 0">${esc(p.name)}</h2><div class="grid sectiongrid" style="grid-template-columns:1fr 1fr;margin-top:14px"><div><div class="metric">${esc(fmt(p.schools))}</div><div class="sub">Schools</div></div><div><div class="metric">${esc(fmt(p.students))}</div><div class="sub">Students</div></div><div><div class="metric">${esc((p.deviceRatio||1).toFixed(2))} : 1</div><div class="sub">Device ratio</div></div><div><div class="metric">${esc(p.hosting)}</div><div class="sub">Hosting approach</div></div></div><div class="sub" style="margin-top:8px">NCES LEA ID: ${esc(p.nces||"Not supplied / not verified")}</div><div class="notice" style="margin-top:15px"><span class="nicon">ⓘ</span><div><strong>Planning assumptions</strong><small>${esc(p.note||"Custom profile entered by the demo user.")}</small></div></div>`}
function blueprintHTML(){let p=plannerProfile,devices=Math.ceil(p.students*p.deviceRatio),staff=Math.ceil(p.students*p.staffRatio),staffDevices=Math.ceil(staff*1.1),totalEndpoints=devices+staffDevices,ap=Math.ceil(p.schools*18),switches=Math.ceil(p.schools*5),edge=Math.ceil(p.schools*2),perSchool=Math.ceil(devices/Math.max(p.schools,1));let tier=p.schools>40?"Large district":p.schools>12?"Medium district":"Small district";let systems=["District identity & access","Device management (MDM/UEM)","Student information & enrollment","Learning management & classroom tools","Content filtering & student safety","Network monitoring & service desk","Backup, recovery & continuity","Audit, reporting & data governance"];let deployment=p.hosting==="On-premises"?"District data center with school-level edge services":p.hosting==="Cloud-first"?"Cloud-hosted core services with managed school connectivity":"Hybrid core services with district and school edge components";
return `<div class="card" style="margin-top:16px"><div class="cardhead"><div><div class="eyebrow">3 · Generated system structure</div><h3 style="font-size:17px;margin-top:4px">Recommended district build blueprint</h3></div><span class="status">Planning estimate</span></div>
<div class="grid kpis">${kpi("Student devices",fmt(devices),"Calculated from enrollment × device ratio","▣")}${kpi("Staff devices",fmt(staffDevices),"Staff estimate plus 10% buffer","⌘")}${kpi("Total endpoints",fmt(totalEndpoints),"Student + staff devices","▤")}${kpi("District scale",tier,esc(p.schools)+" schools · "+esc(fmt(p.students))+" students","⌂")}</div>
<div class="grid cols"><section class="card" style="box-shadow:none"><div class="cardhead"><h3>Device deployment model</h3><small>Estimated quantities</small></div>
${[["Student devices",devices],["Staff devices",staffDevices],["Total managed endpoints",totalEndpoints],["Wireless access points",ap],["Network switches",switches],["School edge / gateway nodes",edge]].map((x,i)=>`<div style="padding:10px 0;border-bottom:1px solid #edf0f4"><div class="cardhead"><span style="font-size:12px">${x[0]}</span><b>${fmt(x[1])}</b></div><div class="track"><div class="fill" style="width:${Math.min(100,x[1]/Math.max(totalEndpoints,1)*100)}%"></div></div></div>`).join("")}
<p class="sub" style="margin-top:12px">Average student devices per school: ${fmt(perSchool)}. Wireless and switching counts are rough portfolio allowances, not a site survey or engineering design.</p></section>
<section class="card" style="box-shadow:none"><div class="cardhead"><h3>System architecture</h3><small>Logical structure</small></div>
<div style="border:1px solid #dce7f0;border-radius:10px;padding:13px;text-align:center;background:#f5f9fc"><b>District control plane</b><div class="sub">District administration · policy · reporting · operations</div></div>
<div style="text-align:center;color:#9aabba;padding:5px">↓</div>
<div style="border:1px solid #dce7f0;border-radius:10px;padding:13px;text-align:center;background:#f5f9fc"><b>${esc(deployment)}</b><div class="sub">Shared services · identity · management · observability</div></div>
<div style="text-align:center;color:#9aabba;padding:5px">↓</div>
<div class="grid" style="grid-template-columns:repeat(3,1fr);gap:7px">${["School core","Classroom layer","Device fleet"].map((x,i)=>`<div style="border:1px solid #dce7f0;border-radius:9px;padding:10px 5px;text-align:center;background:#fff"><b style="font-size:10px">${x}</b><div class="sub" style="font-size:9px">${i===0?esc(fmt(p.schools))+" sites":i===1?"Teaching & learning":esc(fmt(totalEndpoints))+" endpoints"}</div></div>`).join("")}</div>
<p class="sub" style="margin-top:12px">Device environment: <b>${esc(p.deviceMix)}</b><br>Connectivity: <b>${esc(p.connectivity)}</b><br>Existing platforms: <b>${esc(p.existing)}</b></p></section></div>
<div class="card" style="box-shadow:none;margin-top:14px"><div class="cardhead"><h3>Recommended platform components</h3><small>${systems.length} system domains</small></div><div class="grid sectiongrid">${systems.map((x,i)=>`<div class="schoolrow"><div class="schoolbadge">${i+1}</div><div class="schoolinfo"><b>${x}</b><small>${i===0?"Centralized district identity with school-scoped roles":i===1?"Policy, inventory, enrollment and compliance reporting":i===2?"Student and guardian lifecycle records":i===3?"Classroom, assignment and learning workflows":i===4?"Age-appropriate filtering and incident review":i===5?"Device, network and application health":i===6?"Recovery plans, retention and continuity": "District reporting, traceability and governance"}</small></div><span class="status">Include</span></div>`).join("")}</div></div>
<div class="notice" style="margin-top:14px"><span class="nicon">⚠</span><div><strong>Important planning boundary</strong><small>This is an indicative demo blueprint based only on the profile values selected. It is not a bill of materials, network engineering design, procurement quote, security assessment or official district inventory. Validate actual devices, buildings, room counts, wireless surveys, bandwidth, vendor contracts, state requirements and lifecycle costs before making purchasing or deployment decisions.</small></div></div></div>`}
function updatePlanner(){let get=id=>document.getElementById(id);plannerProfile={name:get("pName").value.trim()||"Unnamed district",state:get("pState").value,schools:Math.max(1,Math.min(1000,Number(get("pSchools").value)||1)),students:Math.max(1,Math.min(1000000,Number(get("pStudents").value)||1)),grade:get("pGrade").value,deviceRatio:Number(get("pRatio").value),deviceMix:get("pMix").value,staffRatio:Number(get("pStaff").value),connectivity:get("pNetwork").value,hosting:get("pHosting").value,existing:get("pExisting").value,nces:get("pNces").value.trim(),note:"User-selected district profile and planning assumptions"};data.selectedPlannerProfile=plannerProfile;save();document.getElementById("plannerSummary").innerHTML=plannerSummaryHTML();document.getElementById("blueprintResults").innerHTML=blueprintHTML()}
function loadDistrictPreset(k){if(k==="custom"){plannerProfile={...plannerProfile,note:"Custom district profile entered by the demo user."}}else plannerProfile={...districtProfiles[k],schools:Number(districtProfiles[k].schools),students:Number(districtProfiles[k].students)};data.selectedPlannerProfile=plannerProfile;save();go("planner")}
function resetPlanner(){plannerProfile={...districtProfiles.northstar};data.selectedPlannerProfile=plannerProfile;save();go("planner")}
function exportBlueprint(){let p=plannerProfile,devices=Math.ceil(p.students*p.deviceRatio),staff=Math.ceil(p.students*p.staffRatio),staffDevices=Math.ceil(staff*1.1);let payload={generatedAt:new Date().toISOString(),synthetic:true,district:p,estimates:{studentDevices:devices,estimatedStaff:staff,staffDevices,totalManagedEndpoints:devices+staffDevices,wirelessAccessPoints:Math.ceil(p.schools*18),networkSwitches:Math.ceil(p.schools*5),schoolEdgeNodes:Math.ceil(p.schools*2)},systemDomains:["District identity and access","Device management","Student information and enrollment","Learning management","Content filtering","Network monitoring","Backup and recovery","Audit and reporting"],disclaimer:"Planning estimate only; validate against actual site surveys and district inventory."};let blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-district-system-blueprint.json";a.click();URL.revokeObjectURL(url);toast("District blueprint exported")}


// Phase 12: local district lookup, per-school infrastructure, lifecycle and deployment planning.
const deviceRates={student:320,staff:850,ap:650,switch:1250,gateway:2200,install:45,training:120};
function ensureSchoolPlans(){
 if(!data.schoolPlans)data.schoolPlans={};
 data.schools.forEach((sc,i)=>{if(!data.schoolPlans[sc.id]){
  let stu=Math.ceil(sc.students*1.0),staff=Math.ceil(sc.students*.13*1.1);
  data.schoolPlans[sc.id]={studentDevices:stu,chromebooks:stu,windows:0,ipads:0,staffDevices:staff,accessPoints:18,switches:5,gateways:2,avgDeviceAge:3.2+(i%3)*.4,replacementCycle:5,connectivity:"Managed district network",hosting:"Hybrid",mdm:"To be assessed",filtering:"To be assessed",identity:"District-managed identity",backup:"Central backup + school edge",notes:"Synthetic planning baseline"};
 }});
}
function districtLookupHTML(){return `<div class="card" style="margin-bottom:15px"><div class="cardhead"><h3>District information lookup</h3><small>Offline profile directory</small></div><div class="toolbar" style="margin:0"><input id="districtFind" placeholder="Search district name or state…" data-on-input="filterDistrictProfiles()"><input id="districtNcesFind" placeholder="NCES LEA ID (optional)" data-on-input="filterDistrictProfiles()"><button class="btn" data-on-click="clearDistrictLookup()">Clear</button></div><div id="districtFindResults" class="sub" style="margin-top:10px">Search the included sample profiles or enter your own district details below. No live NCES query is performed.</div></div>`}
function filterDistrictProfiles(){let q=(document.getElementById("districtFind")?.value||"").toLowerCase(),id=(document.getElementById("districtNcesFind")?.value||"").trim();let list=Object.entries(districtProfiles).filter(([k,v])=>(!q||(v.name+" "+v.state).toLowerCase().includes(q))&&(!id||String(v.nces||"").includes(id)));document.getElementById("districtFindResults").innerHTML=list.length?list.map(([k,v])=>`<div class="schoolrow"><div class="schoolbadge">D</div><div class="schoolinfo"><b>${esc(v.name)}</b><small>${esc(v.state)} · ${fmt(v.schools)} schools · ${fmt(v.students)} students · sample profile</small></div><button class="btn" data-on-click="loadDistrictPreset('${k}')">Select</button></div>`).join(""):`No matching local sample profile. Choose Custom district profile and enter verified information manually.`}
function clearDistrictLookup(){document.getElementById("districtFind").value="";document.getElementById("districtNcesFind").value="";filterDistrictProfiles()}
function infrastructure(){ensureSchoolPlans();let selected=window.selectedInfraSchool||data.schools[0]?.id;window.selectedInfraSchool=selected;let sc=data.schools.find(x=>x.id===selected)||data.schools[0],pl=data.schoolPlans[sc.id];return shellHead("School infrastructure","Infrastructure & lifecycle planner","Assess device fleets, network components, system structure and replacement needs for each school.",`<button class="btn" data-on-click="exportInfrastructure()">↓ Export assessment</button><button class="btn primary" data-on-click="go('costs')">District deployment costs →</button>`)
+districtLookupHTML()
+`<div class="toolbar"><label style="align-self:center;font-weight:800;font-size:11px">School assessment</label><select id="infraSchoolSelect" data-on-change="selectInfraSchool(this.value)">${data.schools.map(x=>`<option value="${x.id}" ${x.id===sc.id?"selected":""}>${esc(x.name)}</option>`).join("")}</select><span class="pill">${esc(sc.region)} Region · ${fmt(sc.students)} students</span></div>
<div class="grid kpis">${kpi("Student devices",fmt(pl.studentDevices),"Current planning inventory","▣")}${kpi("Staff devices",fmt(pl.staffDevices),"Planning inventory","⌘")}${kpi("Network access points",fmt(pl.accessPoints),"Estimated school quantity","◉")}${kpi("Refresh candidates",fmt(replacementDue(pl)),"Illustrative 12-month planning estimate","↻",replacementDue(pl)>0?"warn":"good")}</div>
<div class="grid cols"><section class="card"><div class="cardhead"><h3>1 · Device inventory & lifecycle</h3><small>Editable synthetic assessment</small></div><div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${infraInput("Student devices","studentDevices",pl.studentDevices)}${infraInput("Chromebooks","chromebooks",pl.chromebooks)}${infraInput("Windows devices","windows",pl.windows)}${infraInput("iPads / tablets","ipads",pl.ipads)}${infraInput("Staff devices","staffDevices",pl.staffDevices)}${infraInput("Average device age (years)","avgDeviceAge",pl.avgDeviceAge,"number","0.1")}${infraInput("Replacement cycle (years)","replacementCycle",pl.replacementCycle,"number","0.5")}</div><div class="sub" style="margin-top:12px">Fleet mix total: ${fmt(pl.chromebooks+pl.windows+pl.ipads)} student devices · ${pl.studentDevices} student device target.</div><button class="btn primary" style="margin-top:12px" data-on-click="saveInfraInputs()">Save school inventory</button></section>
<section class="card"><div class="cardhead"><h3>2 · Network & systems</h3><small>School technology profile</small></div><div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${infraInput("Wireless access points","accessPoints",pl.accessPoints)}${infraInput("Network switches","switches",pl.switches)}${infraInput("Edge / gateway devices","gateways",pl.gateways)}<div><label class="muted">Connectivity</label><select id="iConnectivity" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"><option ${pl.connectivity==="Managed district network"?"selected":""}>Managed district network</option><option>Fiber WAN</option><option>Broadband + LTE backup</option><option>Mixed / unknown</option><option>Requires assessment</option></select></div><div><label class="muted">Hosting</label><select id="iHosting" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"><option>Hybrid</option><option ${pl.hosting==="Cloud-first"?"selected":""}>Cloud-first</option><option ${pl.hosting==="On-premises"?"selected":""}>On-premises</option><option>Requires assessment</option></select></div></div>
${["mdm","filtering","identity","backup"].map((k)=>`<label class="muted" style="display:block;margin-top:10px">${({mdm:"Device management",filtering:"Content filtering",identity:"Identity & access",backup:"Backup & recovery"})[k]}</label><input id="i_${k}" value="${esc(pl[k])}" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">`).join("")}
<label class="muted" style="display:block;margin-top:10px">Assessment notes</label><input id="i_notes" value="${esc(pl.notes)}" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"><button class="btn primary" style="margin-top:12px" data-on-click="saveInfraInputs()">Save infrastructure assessment</button></section></div>
<div class="card" style="margin-top:15px"><div class="cardhead"><h3>3 · School-level architecture</h3><small>Generated from saved assessment</small></div>${schoolArchitectureHTML(sc,pl)}</div>`}

function commandCenterArtwork(){return `<section class="eduos-command-art" aria-label="EduOS district command center illustration"><img src="/assets/eduos-command-center-orbit.svg" alt="EduOS district command center connecting leadership priorities, school network, learning services and platform services."><div class="eduos-command-caption"><b>Connected district operating model</b><span>Shared view · role-specific workspaces · governed service boundaries</span></div></section>`}

function classroomPlanningSuite(){return `<section class="eduos-classroom-planner" aria-labelledby="eduos-classroom-title"><div class="ecp-head"><div><span class="eyebrow">TEACHER-LED CLASSROOM PLANNING</span><h2 id="eduos-classroom-title">My classroom &amp; school floor plan</h2><p class="sub">Choose your preferred teaching setup, identify your room and review school-approved emergency information.</p></div><span class="ecp-tag">Teacher preference</span></div><div class="ecp-controls"><label>Teacher / room name<input id="ecp-teacher" maxlength="80" placeholder="Enter your name or room label"></label><label>Building floor<select id="ecp-floor" data-on-change="ecpFloorChanged()"><option value="1">Floor 1</option><option value="2">Floor 2</option><option value="3">Floor 3</option></select></label><label>Classroom<select id="ecp-room" data-on-change="ecpRoomChanged()"><option>Room 101</option><option>Room 102</option><option>Room 103</option><option>Room 104</option></select></label><label>Desk preference<select id="ecp-desk" data-on-change="ecpRender()"><option value="front-left">Front · left</option><option value="front-center" selected>Front · center</option><option value="front-right">Front · right</option><option value="side-left">Side · left</option><option value="side-right">Side · right</option><option value="back-center">Back · center</option></select></label></div><div class="ecp-main"><div class="ecp-card"><div class="ecp-cardhead"><div><b>Classroom arrangement</b><small id="ecp-room-caption">Floor 1 · Room 101</small></div><div class="ecp-actions"><button class="btn" type="button" data-on-click="ecpSave()">Save my preference</button><button class="btn" type="button" data-on-click="ecpExport()">Export layout</button><button class="btn" type="button" data-on-click="ecpOpenImport()">Import layout</button><input id="ecp-import-file" type="file" accept="application/json,.json" hidden data-on-change="ecpImport(event)"></div></div><div class="ecp-layouts" role="group" aria-label="Choose classroom arrangement"><button type="button" class="ecp-layout active" aria-pressed="true" data-layout="rows" data-on-click="ecpSetLayout('rows',this)">Rows</button><button type="button" class="ecp-layout" aria-pressed="false" data-layout="pods" data-on-click="ecpSetLayout('pods',this)">Pods</button><button type="button" class="ecp-layout" aria-pressed="false" data-layout="u" data-on-click="ecpSetLayout('u',this)">U-shape</button><button type="button" class="ecp-layout" aria-pressed="false" data-layout="groups" data-on-click="ecpSetLayout('groups',this)">Groups</button></div><div class="ecp-roomplan" id="ecp-roomplan" data-layout="rows"><div class="ecp-front"><span>TEACHING WALL / BOARD</span></div><div class="ecp-teacher-desk" id="ecp-teacher-desk">TEACHER DESK</div><div class="ecp-seats rows" id="ecp-seats" aria-label="Illustrative student desk arrangement"><div class="ecp-student-seat" aria-label="Unassigned student desk 1"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 2"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 3"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 4"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 5"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 6"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 7"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 8"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 9"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 10"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 11"><span>DESK</span></div><div class="ecp-student-seat" aria-label="Unassigned student desk 12"><span>DESK</span></div></div><div class="ecp-room-bottom"><span>DOOR · verify actual location</span><span>WINDOWS · verify actual location</span></div></div><p class="ecp-footnote">Illustrative arrangement only. Desk and seat positions are teacher preferences, not a measured room plan or an official student roster.</p></div><aside class="ecp-card ecp-school"><div class="ecp-cardhead"><div><b>School floor plan</b><small id="ecp-floor-caption">Illustrative floor 1 room index</small></div></div><div class="ecp-building" id="ecp-building" aria-label="Illustrative school floor plan"><button type="button" class="ecp-room active" data-on-click="ecpChooseRoom('Room 101',this)">101</button><button type="button" class="ecp-room" data-on-click="ecpChooseRoom('Room 102',this)">102</button><button type="button" class="ecp-room" data-on-click="ecpChooseRoom('Room 103',this)">103</button><button type="button" class="ecp-room" data-on-click="ecpChooseRoom('Room 104',this)">104</button><span class="ecp-hall">MAIN HALLWAY</span><span class="ecp-common">STAIRS / COMMON AREA</span><span class="ecp-exit">EXIT · verify onsite</span></div><p class="ecp-footnote">Room positions, hallways and exits shown here are placeholders for layout interaction. Replace with verified building drawings before operational use.</p></aside></div><section class="ecp-visuals" aria-label="Classroom visual planning guides"><div class="ecp-visuals-head"><b>Classroom visual guides</b><span>Illustrative planning graphics</span></div><div class="ecp-visual-grid"><article class="ecp-visual-card"><img src="/assets/eduos-classroom-zones.svg" alt="Conceptual top-down classroom zones for teaching, teacher workstation, student desks, collaboration and storage."/><div><b>Room zones &amp; circulation</b><span>Plan the teaching wall, flexible desk area, collaboration corner and clear circulation.</span></div></article><article class="ecp-visual-card"><img src="/assets/eduos-teacher-workstation.svg" alt="Illustration of a teacher workstation with display, documents and supplies."/><div><b>Teacher workstation</b><span>Arrange the teacher's preferred work surface and supplies.</span></div></article><article class="ecp-visual-card"><img src="/assets/eduos-classroom-accessibility.svg" alt="Four classroom readiness concepts: clear paths, accessible setup, visible information and approved safety plan."/><div><b>Accessibility &amp; readiness</b><span>Consider clear paths, accessible setup, visible information and approved safety documents.</span></div></article></div><p class="ecp-visual-note">These graphics are conceptual guides, not measured architectural plans, accessibility certifications or evacuation instructions. Confirm all room features and safety procedures onsite with authorized school staff.</p></section><div class="ecp-emergency"><div><span class="ecp-alert-icon">!</span></div><div><b>Emergency information</b><p>Official evacuation routes, shelter locations, accessible egress and assembly areas must come from the school's approved emergency plan. This demo does not calculate or certify a safe route.</p><div class="ecp-emergency-status" id="ecp-emergency-status">Emergency plan status: not configured / not verified</div></div><button type="button" class="btn" data-on-click="ecpEmergencyInfo()">View safety checklist</button></div><div class="ecp-checklist" id="ecp-checklist" hidden><b>Before publishing a classroom plan</b><ul><li>Confirm room number and actual door / window locations.</li><li>Attach the current school-approved evacuation and shelter instructions.</li><li>Verify accessible routes and emergency equipment with school safety staff.</li><li>Restrict student-identifiable seating details to authorized staff.</li><li>Record who approved the plan and when it was last reviewed.</li></ul></div><p class="ecp-disclaimer">Local demonstration only: preferences are stored in this browser when saved. This interface is not connected to a school roster, official building drawings, emergency dispatch or live safety systems.</p></section>`}
function ecpSetLayout(layout,button){const plan=document.getElementById('ecp-roomplan');if(!plan)return;plan.dataset.layout=layout;document.querySelectorAll('.ecp-layout').forEach(b=>{const active=b.dataset.layout===layout;b.classList.toggle('active',active);b.setAttribute('aria-pressed',active?'true':'false')});ecpRender()}
function ecpRender(){const plan=document.getElementById('ecp-roomplan');if(!plan)return;const desk=document.getElementById('ecp-teacher-desk');const seats=document.getElementById('ecp-seats');const pref=document.getElementById('ecp-desk')?.value||'front-center';desk.dataset.position=pref;const layout=plan.dataset.layout||'rows';seats.className='ecp-seats '+layout;seats.innerHTML=Array.from({length:12},(_,i)=>`<div class="ecp-student-seat" aria-label="Unassigned student desk ${i+1}"><span>DESK</span></div>`).join('')}
function ecpFloorChanged(){const f=document.getElementById('ecp-floor')?.value||'1';const caption=document.getElementById('ecp-floor-caption');if(caption)caption.textContent=`Illustrative floor ${f} room index`;const rooms=document.getElementById('ecp-building');if(rooms){rooms.querySelectorAll('.ecp-room').forEach((b,i)=>{b.textContent=String(Number(f)*100+i+1);b.setAttribute('data-on-click',`ecpChooseRoom('Room ${Number(f)*100+i+1}',this)`)});const sel=document.getElementById('ecp-room');if(sel){sel.innerHTML=Array.from({length:4},(_,i)=>`<option>Room ${Number(f)*100+i+1}</option>`).join('')}}ecpRoomChanged()}
function ecpRoomChanged(){const room=document.getElementById('ecp-room')?.value||'Room 101';const floor=document.getElementById('ecp-floor')?.value||'1';const cap=document.getElementById('ecp-room-caption');if(cap)cap.textContent=`Floor ${floor} · ${room}`;document.querySelectorAll('.ecp-room').forEach(b=>b.classList.toggle('active',b.textContent.trim()===room.replace('Room ','')))}
function ecpChooseRoom(room,button){const sel=document.getElementById('ecp-room');if(sel){const match=[...sel.options].find(o=>o.text===room);if(match)sel.value=room}document.querySelectorAll('.ecp-room').forEach(b=>b.classList.toggle('active',b===button));ecpRoomChanged()}
const ECP_STORAGE_KEY='eduos-classroom-preference-v329';
const ECP_LAYOUTS=new Set(['rows','pods','u','groups']);
const ECP_DESKS=new Set(['front-left','front-center','front-right','side-left','side-right','back-center']);
function ecpReadForm(){return {schemaVersion:1,teacher:(document.getElementById('ecp-teacher')?.value||'').trim().slice(0,80),floor:document.getElementById('ecp-floor')?.value||'1',room:document.getElementById('ecp-room')?.value||'Room 101',desk:document.getElementById('ecp-desk')?.value||'front-center',layout:document.getElementById('ecp-roomplan')?.dataset.layout||'rows',savedAt:new Date().toISOString()}}
function ecpValidate(data){return !!data&&typeof data==='object'&&!Array.isArray(data)&&['1','2','3'].includes(String(data.floor))&&/^Room 10[1-4]$|^Room 20[1-4]$|^Room 30[1-4]$/.test(String(data.room))&&ECP_DESKS.has(data.desk)&&ECP_LAYOUTS.has(data.layout)&&typeof data.teacher==='string'&&data.teacher.length<=80}
function ecpApply(data){if(!ecpValidate(data))throw new Error('Invalid classroom layout file');const set=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v};set('ecp-teacher',data.teacher);set('ecp-floor',String(data.floor));ecpFloorChanged();set('ecp-room',data.room);set('ecp-desk',data.desk);const btn=document.querySelector('.ecp-layout[data-layout="'+data.layout+'"]');if(btn)ecpSetLayout(data.layout,btn);ecpRoomChanged();ecpRender()}
function ecpRestore(){try{let raw=localStorage.getItem(ECP_STORAGE_KEY);if(!raw)raw=localStorage.getItem('eduos-classroom-preference-v326');if(!raw)return;const data=JSON.parse(raw);if(ecpValidate(data))ecpApply(data)}catch(e){console.warn('Saved classroom preference could not be restored:',e.message)}}
async function ecpSave(){const data=ecpReadForm();if(!data.teacher){toast('Enter a teacher or room label before saving');document.getElementById('ecp-teacher')?.focus();return}
 if(window.EduOSApi?.actor?.role==="teacher"||window.EduOSApi?.actor?.role==="principal"){
  try{const actor=window.EduOSApi.actor;if(!actor.schoolId)throw new Error("Your account is not assigned to a school.");await window.EduOSApi.saveClassroomPreference({schoolId:actor.schoolId,roomLabel:data.room||data.teacher,floorNumber:Number(data.floor||1),layout:data.layout||"rows",seatPosition:data.desk||"front-center",preference:data});toast("Classroom preference saved to your authenticated account and school.");return}
  catch(e){toast(e.message||"Server save failed; preference was not saved.");return}
 }
 try{localStorage.setItem(ECP_STORAGE_KEY,JSON.stringify(data));toast('Classroom preference saved in this browser (demonstration mode)')}catch(e){toast('Browser storage unavailable; preference not saved')}}

function ecpExport(){const data=ecpReadForm();const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='eduos-classroom-layout.json';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);toast('Classroom layout exported')}
async function ecpImport(event){const file=event?.target?.files?.[0];if(!file)return;if(file.size>32768){toast('Layout file is too large');event.target.value='';return}try{const data=JSON.parse(await file.text());ecpApply(data);localStorage.setItem(ECP_STORAGE_KEY,JSON.stringify({...data,savedAt:new Date().toISOString()}));toast('Classroom layout imported and saved')}catch(e){toast('Import rejected: check the JSON layout file')}finally{event.target.value=''}}
async function ecpLoadServerPreference(){
 const api=window.EduOSApi;if(!api||!["teacher","principal"].includes(api.actor?.role))return;
 if(!document.getElementById("ecp-roomplan"))return;
 try{const result=await api.loadClassroomPreferences(),rows=result.data||[];if(!rows.length)return;
  const saved=rows[0].preference;
  if(saved&&ecpValidate(saved)){ecpApply(saved);toast("Your classroom preference was restored from your account.");}
 }catch(e){console.warn("Account classroom preferences unavailable:",e.message)}
}
function ecpEmergencyInfo(){const panel=document.getElementById('ecp-checklist');if(panel)panel.hidden=!panel.hidden}

function eduosLayeredArtSuite(){return `<section class="eduos-layered-art-suite" aria-label="EduOS expanded visual systems"><div class="eduos-layered-art-heading"><span>EDUOS VISUAL SYSTEM · EXPANDED LAYERS</span><h2>From platform architecture to everyday learning</h2><p>Project-derived visual language extended across campus systems, learning signals and platform responsibilities.</p></div><div class="eduos-layered-art-grid"><article class="eduos-layered-art-card eduos-campus-layer"><img src="/assets/eduos-campus-systems-cutaway.svg" alt="Conceptual isometric school campus cutaway showing learning wing, student services and campus operations."><div><b>Campus systems cutaway</b><span>Building · learning spaces · student services · infrastructure</span></div></article><article class="eduos-layered-art-card"><img src="/assets/eduos-learning-evidence-flow.svg" alt="Conceptual learning signal flow from teacher planning to pupil learning, evidence, student support and family connection."><div><b>Learning evidence flow</b><span>Plan · learn · evidence · support · connect</span></div></article><article class="eduos-layered-art-card"><img src="/assets/eduos-platform-layer-stack.svg" alt="Conceptual EduOS platform stack showing experience, education services, shared records and governance, infrastructure and observability."><div><b>Platform layer stack</b><span>Experience · services · governance · infrastructure</span></div></article></div><div class="eduos-environment-explorer"><div class="eduos-environment-heading"><div><span>EXPLORE THE ENVIRONMENT</span><h3>District → school → learning space</h3></div><div class="eduos-environment-controls" role="group" aria-label="Choose an environment"><button type="button" class="eduos-env-btn active" aria-pressed="true" data-on-click="eduosSelectEnvironment('district',this)">District</button><button type="button" class="eduos-env-btn" aria-pressed="false" data-on-click="eduosSelectEnvironment('school',this)">School</button><button type="button" class="eduos-env-btn" aria-pressed="false" data-on-click="eduosSelectEnvironment('spaces',this)">Specialist spaces</button></div></div><div class="eduos-environment-stage"><img id="eduos-environment-image" src="/assets/eduos-district-campus-atlas.svg" alt="Illustrative district campus map with three school buildings and shared services."><div class="eduos-environment-info" id="eduos-environment-info" aria-live="polite"><b>District campus atlas</b><span>Explore the conceptual relationship between school sites, shared services, athletics and learning environments.</span></div></div></div><div class="eduos-specialist-art"><img src="/assets/eduos-school-floorplan-explorer.svg" alt="Conceptual school floor plan with classrooms, library, administration, student services, cafeteria, commons and technology."/><img src="/assets/eduos-specialist-school-environments.svg" alt="Illustrations of library, cafeteria, gymnasium and student support spaces."/></div><p class="eduos-art-disclaimer">These are explanatory project visualizations. They do not represent live telemetry, surveyed building plans, actual school locations, automated decisions or verified deployed integrations.</p></section>`}
function eduosSelectEnvironment(kind,button){const data={district:{src:"/assets/eduos-district-campus-atlas.svg",alt:"Illustrative district campus map with school buildings and shared services.",title:"District campus atlas",desc:"Explore the conceptual relationship between school sites, shared services, athletics and learning environments."},school:{src:"/assets/eduos-school-floorplan-explorer.svg",alt:"Conceptual school floor plan with learning and support spaces.",title:"School floor plan",desc:"Move from the district view into classrooms, library, administration, student services, cafeteria, commons and technology."},spaces:{src:"/assets/eduos-specialist-school-environments.svg",alt:"Illustrations of library, cafeteria, gymnasium and student support spaces.",title:"Specialist learning environments",desc:"Compare the different roles of the library, cafeteria, gymnasium and student support spaces."}};const item=data[kind];if(!item)return;const image=document.getElementById("eduos-environment-image"),info=document.getElementById("eduos-environment-info");if(image){image.src=item.src;image.alt=item.alt;linkArtwork(image.closest(".art-link")?.parentElement)}if(info)info.innerHTML="<b>"+item.title+"</b><span>"+item.desc+"</span>";document.querySelectorAll(".eduos-env-btn").forEach(b=>{const active=b===button;b.classList.toggle("active",active);b.setAttribute("aria-pressed",active?"true":"false")})}
function expandedVisualGallery(){return `<section class="eduos-expanded-gallery" aria-label="EduOS expanded project artwork"><div class="eduos-gallery-heading"><div><span class="eyebrow">THE EDUOS VISUAL SYSTEM</span><h2>From district command to classroom experience</h2><p class="sub">Original project diagrams remain the source foundation; new illustrations extend the same architecture into the spaces people operate.</p></div><span class="pill">Conceptual artwork</span></div><div class="eduos-gallery-grid"><article class="eduos-gallery-card wide"><div class="gallery-copy"><span>07 · Command center</span><h3>District operating constellation</h3><p>Leadership, school network, learning services and platform operations in one coherent visual model.</p></div><img src="/assets/eduos-command-center-orbit.svg" alt="District operating constellation linking the four operating layers."></article><article class="eduos-gallery-card"><div class="gallery-copy"><span>08 · School environment</span><h3>Building &amp; service cutaway</h3><p>Classrooms, library, student services, administration and campus technology.</p></div><img src="/assets/eduos-school-building-cutaway.svg" alt="Illustrated school building cross-section with learning, support and administrative spaces."></article><article class="eduos-gallery-card"><div class="gallery-copy"><span>09 · Learning experience</span><h3>Classroom ecosystem</h3><p>Teacher planning, pupil learning, family communication and student support.</p></div><img src="/assets/eduos-classroom-learning-scene.svg" alt="Classroom ecosystem connecting teacher, pupil, family and student support workspaces."></article></div></section>`}
function infraInput(label,id,val,type="number",step="1"){return `<div><label class="muted">${label}</label><input id="i_${id}" type="${type}" min="0" step="${step}" value="${val}" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>`}
function replacementDue(pl){return pl.avgDeviceAge>=pl.replacementCycle-1?Math.ceil(pl.studentDevices*.2):0}
function selectInfraSchool(id){window.selectedInfraSchool=id;go("infrastructure")}
function saveInfraInputs(){let sc=data.schools.find(x=>x.id===window.selectedInfraSchool);if(!sc)return;let pl=data.schoolPlans[sc.id],ids=["studentDevices","chromebooks","windows","ipads","staffDevices","accessPoints","switches","gateways"];for(let id of ids){let v=Number(document.getElementById("i_"+id).value);if(!Number.isFinite(v)||v<0||v>100000){toast("Check inventory quantities");return}pl[id]=Math.floor(v)}pl.avgDeviceAge=Number(document.getElementById("i_avgDeviceAge").value)||0;pl.replacementCycle=Number(document.getElementById("i_replacementCycle").value)||5;if(pl.avgDeviceAge>20||pl.replacementCycle>15){toast("Review lifecycle values");return}pl.connectivity=document.getElementById("iConnectivity").value;pl.hosting=document.getElementById("iHosting").value;["mdm","filtering","identity","backup","notes"].forEach(k=>pl[k]=document.getElementById("i_"+k).value);save();go("infrastructure");toast("School infrastructure assessment saved")}
function schoolArchitectureHTML(sc,pl){return `<div style="border:1px solid #dce7f0;border-radius:11px;padding:15px;background:#f7fafc;text-align:center"><b>District shared services</b><div class="sub">Identity · policy · reporting · device management · security monitoring</div><div style="padding:8px;color:#8ca1b5">↓ district-managed connectivity ↓</div><div style="border:1px solid #dce7f0;border-radius:10px;padding:13px;background:white"><b>${esc(sc.name)} · school edge</b><div class="sub">${esc(pl.connectivity)} · ${esc(pl.hosting)}</div><div class="grid" style="grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px">${[[pl.accessPoints,"Wireless APs"],[pl.switches,"Switches"],[pl.gateways,"Gateways"],[pl.studentDevices+pl.staffDevices,"Managed devices"]].map(x=>`<div style="background:#edf4fa;border-radius:8px;padding:9px"><b>${fmt(x[0])}</b><div class="sub">${x[1]}</div></div>`).join("")}</div></div><div class="sub" style="margin-top:10px">Classroom endpoints · ${esc(pl.mdm)} · ${esc(pl.filtering)} · ${esc(pl.identity)} · ${esc(pl.backup)}</div></div>`}
function costs(){ensureSchoolPlans();let totalDevices=0,hardware=0,network=0,install=0;data.schools.forEach(sc=>{let q=data.schoolPlans[sc.id];totalDevices+=q.studentDevices+q.staffDevices;hardware+=(q.studentDevices*deviceRates.student)+(q.staffDevices*deviceRates.staff);network+=(q.accessPoints*deviceRates.ap)+(q.switches*deviceRates.switch)+(q.gateways*deviceRates.gateway);install+=((q.studentDevices+q.staffDevices)*deviceRates.install)+((q.studentDevices+q.staffDevices)*deviceRates.training)});let districtCore=25000,subtotal=hardware+network+install+districtCore,contingency=subtotal*.1,grand=subtotal+contingency;return shellHead("District deployment planning","District-wide cost & rollout","Editable planning assumptions across all school infrastructure assessments. All prices are illustrative, not vendor quotes.",`<button class="btn" data-on-click="go('infrastructure')">← School assessments</button><button class="btn primary" data-on-click="exportCostPlan()">↓ Export cost plan</button>`)
+`<div class="grid kpis">${kpi("Managed endpoints",fmt(totalDevices),"Across "+data.schools.length+" schools","▣")}${kpi("Hardware estimate","$"+fmt(Math.round(hardware+network)),"Student, staff and network devices","$")}${kpi("Deployment & training","$"+fmt(Math.round(install)),"Install and training allowances","⚒")}${kpi("Planning total","$"+fmt(Math.round(grand)),"Includes 10% contingency","▤","warn")}</div>
<div class="grid cols"><section class="card"><div class="cardhead"><h3>1 · Editable unit-cost assumptions</h3><small>USD · demonstration values</small></div><div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${costInput("Student device", "student",deviceRates.student)}${costInput("Staff device","staff",deviceRates.staff)}${costInput("Wireless access point","ap",deviceRates.ap)}${costInput("Network switch","switch",deviceRates.switch)}${costInput("School gateway","gateway",deviceRates.gateway)}${costInput("Installation per endpoint","install",deviceRates.install)}${costInput("Training per endpoint","training",deviceRates.training)}${costInput("District core setup","core",25000)}</div><label class="muted" style="display:block;margin-top:12px">Contingency percentage</label><input id="costContingency" type="number" value="10" min="0" max="50" step="1" style="padding:9px;border:1px solid var(--line);border-radius:8px;width:100%"><button class="btn primary" style="margin-top:12px" data-on-click="recalculateCosts()">Recalculate estimates</button></section>
<section class="card"><div class="cardhead"><h3>2 · Cost summary</h3><small>Current assumptions</small></div><div id="costSummary">${costSummaryHTML(hardware,network,install,districtCore,contingency,grand)}</div></section></div>
<div class="card" style="margin-top:15px"><div class="cardhead"><h3>3 · Implementation roadmap</h3><small>Illustrative 18-week rollout</small></div>${[["Weeks 1–2","District discovery & inventory validation","Confirm school sites, device counts, network and existing contracts."],["Weeks 3–4","Architecture & procurement planning","Approve school designs, standards, budget and deployment sequence."],["Weeks 5–8","Pilot school deployment","Validate device configuration, management, connectivity and support."],["Weeks 9–16","School deployment waves","Deploy by region or school readiness; track issues and acceptance."],["Weeks 17–18","Stabilization & handoff","Close punch lists, train administrators and finalize district documentation."]].map((a,i)=>`<div class="schoolrow"><div class="schoolbadge">${i+1}</div><div class="schoolinfo"><b>${a[0]} · ${a[1]}</b><small>${a[2]}</small></div><span class="status">${i===0?"Start":"Planned"}</span></div>`).join("")}</div>
<div class="card" style="margin-top:15px"><div class="cardhead"><h3>4 · School-by-school estimate</h3><small>Calculated from saved inventories</small></div><div class="tablewrap"><table class="table"><thead><tr><th>School</th><th>Student devices</th><th>Staff devices</th><th>Network</th><th>Estimated total</th></tr></thead><tbody>${data.schools.map(sc=>{let q=data.schoolPlans[sc.id],v=q.studentDevices*deviceRates.student+q.staffDevices*deviceRates.staff+q.accessPoints*deviceRates.ap+q.switches*deviceRates.switch+q.gateways*deviceRates.gateway+(q.studentDevices+q.staffDevices)*(deviceRates.install+deviceRates.training);return `<tr><td><b>${esc(sc.name)}</b></td><td>${fmt(q.studentDevices)}</td><td>${fmt(q.staffDevices)}</td><td>${q.accessPoints} AP · ${q.switches} switches · ${q.gateways} gateways</td><td>$${fmt(Math.round(v))}</td></tr>`}).join("")}</tbody></table></div></div>
<div class="notice" style="margin-top:14px"><span class="nicon">⚠</span><div><strong>Cost model disclaimer</strong><small>All unit prices, quantities and rollout durations are illustrative assumptions. Excludes taxes, shipping, warranties, licensing, construction, cabling, electrical work, professional services beyond modeled allowances, refresh financing and existing contract offsets. Validate with district procurement and qualified technical teams.</small></div></div>`}
function costInput(label,id,val){return `<div><label class="muted">${label} · $</label><input id="c_${id}" type="number" min="0" step="1" value="${val}" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>`}
function costSummaryHTML(h,n,i,core,cont,total){return [["Student & staff devices",h],["Network hardware",n],["Installation & training",i],["District core setup",core],["Contingency",cont],["Estimated program total",total]].map((x,j)=>`<div class="cardhead" style="padding:10px 0;border-bottom:1px solid #edf0f4"><span style="font-size:${j===5?14:12}px;font-weight:${j===5?850:600}">${x[0]}</span><b style="font-size:${j===5?18:13}px">$${fmt(Math.round(x[1]))}</b></div>`).join("")}
function recalculateCosts(){for(let k of Object.keys(deviceRates)){let v=Number(document.getElementById("c_"+k).value);if(!Number.isFinite(v)||v<0||v>1000000){toast("Check unit cost assumptions");return}deviceRates[k]=v}let core=Number(document.getElementById("c_core").value),pct=Math.max(0,Math.min(50,Number(document.getElementById("costContingency").value)||0))/100;let h=0,n=0,i=0;data.schools.forEach(sc=>{let q=data.schoolPlans[sc.id];h+=q.studentDevices*deviceRates.student+q.staffDevices*deviceRates.staff;n+=q.accessPoints*deviceRates.ap+q.switches*deviceRates.switch+q.gateways*deviceRates.gateway;i+=(q.studentDevices+q.staffDevices)*(deviceRates.install+deviceRates.training)});let sub=h+n+i+core,cont=sub*pct,total=sub+cont;document.getElementById("costSummary").innerHTML=costSummaryHTML(h,n,i,core,cont,total);let k=document.querySelectorAll("#content .kpi-value");if(k.length>=4){k[1].textContent="$"+fmt(Math.round(h+n));k[2].textContent="$"+fmt(Math.round(i));k[3].textContent="$"+fmt(Math.round(total))}window.currentCostPlan={h,n,i,core,pct,cont,total};toast("Cost estimate recalculated")}
function exportInfrastructure(){ensureSchoolPlans();let payload={exportedAt:new Date().toISOString(),synthetic:true,district:plannerProfile,schools:data.schools.map(sc=>({school:sc,assessment:data.schoolPlans[sc.id],architecture:"District shared services → managed school edge → classroom and device fleet"})),disclaimer:"Synthetic planning data only; validate before procurement or deployment."};downloadJSON(payload,"eduos-school-infrastructure-assessments.json")}
function exportCostPlan(){recalculateCosts();let plan=window.currentCostPlan||{};downloadJSON({exportedAt:new Date().toISOString(),synthetic:true,district:plannerProfile,unitCosts:deviceRates,schoolPlans:data.schoolPlans,estimate:plan,roadmap:["Discovery","Architecture","Pilot","Deployment waves","Stabilization"],disclaimer:"Illustrative estimates, not quotes or approved budgets."},"eduos-district-deployment-cost-plan.json")}
function downloadJSON(payload,name){let blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);toast("Export prepared")}


// PHASE 13 — room-level planning, grade-band device guidance, and official-data import.
function buildspec(){
 const sc=data.schools.find(x=>x.id===window.selectedInfraSchool)||data.schools[0];
 const store=JSON.parse(localStorage.getItem("eduos_phase13_buildings")||"{}");
 const rec=store[sc.id]||{rooms:[],notes:""};
 const totalRooms=rec.rooms.length;
 const grades=(sc.level||sc.type||"").toLowerCase().includes("high")?"9–12":(sc.level||sc.type||"").toLowerCase().includes("middle")?"6–8":"K–5";
 const band=grades==="9–12"?{ratio:1,shared:0,apps:"Career pathways, assessment, productivity, accessibility"}:grades==="6–8"?{ratio:1,shared:0,apps:"Learning management, creation tools, assessment, accessibility"}:{ratio:.8,shared:1,apps:"Foundational literacy, numeracy, creation, accessibility"};
 return `<div class="head"><div><div class="eyebrow">PHASE 13 · FACILITY-LEVEL PLANNING</div><h1>Building & classroom plans</h1><p class="muted">Extend school estimates into room-level inventories and grade-band recommendations.</p></div><div class="actions"><button class="btn" data-on-click="exportBuildSpec('${esc(sc.id)}')">Export building plan</button></div></div>
 <div class="card"><div class="cardhead"><h3>Selected school</h3><span class="pill">Local planning data</span></div><div class="grid" style="grid-template-columns:2fr 1fr;gap:12px"><div><label class="muted">School</label><select id="bsSchool" data-on-change="selectBuildSpecSchool(this.value)" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${data.schools.map(x=>`<option value="${x.id}" ${x.id===sc.id?"selected":""}>${esc(x.name)}</option>`).join("")}</select></div><div><label class="muted">School type / grade band</label><div style="padding:10px;background:#f4f7fa;border-radius:8px">${esc(sc.level||sc.type||"School")} · ${grades}</div></div></div></div>
 <div class="grid" style="grid-template-columns:repeat(3,1fr);gap:12px;margin:14px 0"><div class="kpi"><div class="kpi-label">Rooms entered</div><div class="kpi-value">${totalRooms}</div></div><div class="kpi"><div class="kpi-label">Suggested student device ratio</div><div class="kpi-value">${band.ratio===1?"1:1":"4:5"}</div></div><div class="kpi"><div class="kpi-label">Grade-band</div><div class="kpi-value">${grades}</div></div></div>
 <div class="grid cols" style="grid-template-columns:1fr 1fr;gap:14px"><section class="card"><div class="cardhead"><h3>Add classroom or space</h3></div><div class="grid" style="grid-template-columns:1fr 1fr;gap:10px"><div><label class="muted">Room name / number</label><input id="bsRoom" placeholder="e.g. Room 204" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div><div><label class="muted">Space type</label><select id="bsType" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"><option>General classroom</option><option>Science lab</option><option>Library / media center</option><option>Computer lab</option><option>Special education</option><option>Office</option><option>Gym / cafeteria</option></select></div><div><label class="muted">Student capacity</label><input id="bsCapacity" type="number" min="0" value="25" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div><div><label class="muted">Existing student devices</label><input id="bsDevices" type="number" min="0" value="25" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div><div><label class="muted">Wireless APs</label><input id="bsAps" type="number" min="0" value="1" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div><div><label class="muted">Wired ports</label><input id="bsPorts" type="number" min="0" value="2" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div></div><button class="btn primary" style="margin-top:12px" data-on-click="addBuildRoom('${esc(sc.id)}')">Save room</button><p class="sub">Room counts and network allowances are user-entered; no site survey is performed.</p></section>
 <section class="card"><div class="cardhead"><h3>Grade-band technology guidance</h3></div><p><b>${grades}</b> · ${esc(sc.type||"")}</p><p>Planning ratio: <b>${band.ratio===1?"one device per student":"four devices per five students"}</b>. This is a configurable starting assumption, not a mandate.</p><p>Suggested software categories: ${band.apps}.</p><p class="sub">Validate accessibility, instructional model, state requirements, shared-device scheduling and actual inventory before budgeting.</p><label class="muted">Building planning notes</label><textarea id="bsNotes" rows="4" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px">${esc(rec.notes||"")}</textarea><button class="btn" style="margin-top:8px" data-on-click="saveBuildNotes('${esc(sc.id)}')">Save notes</button></section></div>
 <div class="card" style="margin-top:14px"><div class="cardhead"><h3>Room inventory</h3><span class="sub">${totalRooms} entries</span></div>${totalRooms?`<div style="overflow:auto"><table class="table"><thead><tr><th>Room</th><th>Space</th><th>Capacity</th><th>Devices</th><th>APs</th><th>Ports</th><th></th></tr></thead><tbody>${rec.rooms.map((r,i)=>`<tr><td>${esc(r.name)}</td><td>${esc(r.type)}</td><td>${esc(r.capacity)}</td><td>${esc(r.devices)}</td><td>${esc(r.aps)}</td><td>${esc(r.ports)}</td><td><button class="btn small" data-on-click="removeBuildRoom('${esc(sc.id)}',${i})">Remove</button></td></tr>`).join("")}</tbody></table></div>`:`<p class="muted">No rooms entered yet. Add a classroom or facility space to begin.</p>`}</div>
 <div class="card" style="margin-top:14px"><div class="cardhead"><h3>Official NCES directory import</h3><span class="pill">Import only · no fabricated records</span></div><p class="muted">Load an official NCES district/school CSV or JSON snapshot you have obtained. Imported records are stored locally as a separate source dataset; this demo does not contact NCES or validate IDs.</p><input type="file" id="ncesFile" accept=".csv,.json,text/csv,application/json"><button class="btn" style="margin-left:8px" data-on-click="importNcesSnapshot()">Import official-data file</button><div id="ncesStatus" class="sub" style="margin-top:9px">${ncesImportSummary()}</div><button class="btn" style="margin-top:8px" data-on-click="exportNcesSnapshot()">Export imported directory</button></div>`;
}
function phase13Store(){return JSON.parse(localStorage.getItem("eduos_phase13_buildings")||"{}")}
function savePhase13Store(o){localStorage.setItem("eduos_phase13_buildings",JSON.stringify(o))}
function addBuildRoom(id){let v=k=>Number(document.getElementById(k).value);let name=document.getElementById("bsRoom").value.trim();let nums=["bsCapacity","bsDevices","bsAps","bsPorts"].map(v);if(!name||nums.some(x=>!Number.isInteger(x)||x<0||x>10000)){toast("Enter a room name and valid non-negative counts");return}let o=phase13Store();o[id]??={rooms:[],notes:""};o[id].rooms.push({name,type:document.getElementById("bsType").value,capacity:nums[0],devices:nums[1],aps:nums[2],ports:nums[3]});savePhase13Store(o);go("buildspec");toast("Room inventory saved")}
function removeBuildRoom(id,i){let o=phase13Store();if(o[id])o[id].rooms.splice(i,1);savePhase13Store(o);go("buildspec")}
function saveBuildNotes(id){let o=phase13Store();o[id]??={rooms:[],notes:""};o[id].notes=document.getElementById("bsNotes").value;savePhase13Store(o);toast("Building notes saved")}
function exportBuildSpec(id){let o=phase13Store();let sc=data.schools.find(x=>x.id===id);downloadJSON({exportedAt:new Date().toISOString(),synthetic:true,school:sc,rooms:o[id]?.rooms||[],notes:o[id]?.notes||"",gradeBandGuidance:"Illustrative assumptions only; validate with district staff and site survey."},"eduos-building-classroom-plan.json")}
function ncesImportSummary(){let a=JSON.parse(localStorage.getItem("eduos_nces_import")||"null");return a?`${a.records.length} imported records · ${esc(a.fileName)} · imported ${esc(a.importedAt)}`:"No official directory snapshot imported."}
async function importNcesSnapshot(){let f=document.getElementById("ncesFile").files[0];if(!f){toast("Choose a CSV or JSON file first");return}try{let raw=await f.text(),rows;if(f.name.toLowerCase().endsWith(".json")){let j=JSON.parse(raw);rows=Array.isArray(j)?j:(j.schools||j.districts||j.data);if(!Array.isArray(rows))throw Error("JSON must contain an array or schools/districts/data array")}else{let lines=raw.replace(/^\uFEFF/,"").split(/\r?\n/).filter(x=>x.trim());let parse=line=>{let out=[],v="",q=false;for(let i=0;i<line.length;i++){let c=line[i];if(c==='"'&&line[i+1]==='"'){v+='"';i++}else if(c==='"')q=!q;else if(c===","&&!q){out.push(v);v=""}else v+=c}out.push(v);return out};let h=parse(lines.shift()).map(x=>x.trim());rows=lines.map(l=>Object.fromEntries(parse(l).map((v,i)=>[h[i]||`column_${i+1}`,v])))}if(!rows.length)throw Error("No data rows found");localStorage.setItem("eduos_nces_import",JSON.stringify({fileName:f.name,importedAt:new Date().toISOString(),records:rows}));document.getElementById("ncesStatus").textContent=ncesImportSummary();toast(`Imported ${rows.length} directory records`)}catch(e){toast("Import failed: "+e.message)}}
function exportNcesSnapshot(){let a=JSON.parse(localStorage.getItem("eduos_nces_import")||"null");if(!a){toast("No imported directory to export");return}downloadJSON(a,"eduos-imported-official-directory.json")}


// PHASE 14 — annual software/licensing model, editable budget assumptions and superintendent proposal.
const phase14Defaults={studentLicense:48,staffLicense:96,coreLicenses:18000,security:12000,backup:8000,annualSupport:0,termYears:3};
function phase14Rates(){try{return {...phase14Defaults,...JSON.parse(localStorage.getItem("eduos_phase14_rates")||"{}")}}catch(e){return {...phase14Defaults}}}
function phase14SaveRates(r){localStorage.setItem("eduos_phase14_rates",JSON.stringify(r))}
function proposal(){
 ensureSchoolPlans();
 let r=phase14Rates(),students=data.schools.reduce((a,x)=>a+x.students,0),staff=Math.ceil(students*.13*1.1);
 let hardware=0,network=0,install=0,schoolRows=[];
 data.schools.forEach(sc=>{let q=data.schoolPlans[sc.id],h=q.studentDevices*rDevice("student")+q.staffDevices*rDevice("staff"),n=q.accessPoints*rDevice("ap")+q.switches*rDevice("switch")+q.gateways*rDevice("gateway"),i=(q.studentDevices+q.staffDevices)*(rDevice("install")+rDevice("training"));hardware+=h;network+=n;install+=i;schoolRows.push({name:sc.name,students:sc.students,studentDevices:q.studentDevices,staffDevices:q.staffDevices,hardware:h,network:n,install:i})});
 let annualSoftware=students*r.studentLicense+staff*r.staffLicense+r.coreLicenses+r.security+r.backup+r.annualSupport;
 let oneTime=hardware+network+install+25000,contingency=oneTime*.1,initial=oneTime+contingency,three=initial+annualSoftware*r.termYears;
 window.phase14Summary={students,staff,hardware,network,install,annualSoftware,oneTime,contingency,initial,three,schoolRows,years:r.termYears};
 return `<div class="head"><div><div class="eyebrow">PHASE 14 · FINANCIAL PLANNING</div><h1>District budget & superintendent proposal</h1><p class="muted">Translate school infrastructure assumptions into one-time deployment and recurring operating costs.</p></div><div class="actions"><button class="btn" data-on-click="exportPhase14Budget()">↓ Export budget JSON</button><button class="btn primary" data-on-click="downloadProposal()">Generate proposal</button></div></div>
 <div class="card"><div class="cardhead"><h3>Planning basis</h3><span class="pill">Illustrative · USD</span></div><p class="muted">Uses the district's current local school roster and Phase 12 per-school inventory assumptions. Software seats are estimated from enrollment and a staff-to-student planning factor. Replace all unit costs with validated quotes before approval.</p><div class="grid" style="grid-template-columns:repeat(3,1fr);gap:10px"><div><div class="sub">Schools</div><b>${data.schools.length}</b></div><div><div class="sub">Enrollment</div><b>${fmt(students)}</b></div><div><div class="sub">Estimated staff seats</div><b>${fmt(staff)}</b></div></div></div>
 <div class="grid kpis" style="margin-top:14px">${kpi("Initial deployment","$"+fmt(Math.round(initial)),"Includes 10% contingency","$")}${kpi("Annual software & services","$"+fmt(Math.round(annualSoftware)),"Recurring estimate","↻")}${kpi("3-year planning TCO","$"+fmt(Math.round(three)),"Initial + recurring","▤")}${kpi("Per enrolled student","$"+fmt(Math.round(three/Math.max(students,1))),"3-year TCO / enrollment","♙")}</div>
 <div class="grid cols" style="margin-top:14px"><section class="card"><div class="cardhead"><h3>One-time deployment estimate</h3></div>${budgetLine("Endpoint hardware",hardware)}${budgetLine("Network hardware",network)}${budgetLine("Installation & training",install)}${budgetLine("District core setup",25000)}${budgetLine("Contingency (10%)",contingency)}<hr>${budgetLine("Initial deployment total",initial,true)}</section>
 <section class="card"><div class="cardhead"><h3>Editable recurring costs</h3><small>Annual USD assumptions</small></div><div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${budgetInput("Student software / license seat","studentLicense",r.studentLicense)}${budgetInput("Staff software / license seat","staffLicense",r.staffLicense)}${budgetInput("Core platform licensing","coreLicenses",r.coreLicenses)}${budgetInput("Security services","security",r.security)}${budgetInput("Backup & recovery","backup",r.backup)}${budgetInput("Support & maintenance","annualSupport",r.annualSupport)}${budgetInput("TCO term (years)","termYears",r.termYears)}</div><button class="btn primary" style="margin-top:12px" data-on-click="savePhase14Budget()">Save assumptions & recalculate</button><p class="sub">Software categories are cost allowances, not selected vendors or confirmed license entitlements.</p></section></div>
 <section class="card" style="margin-top:14px"><div class="cardhead"><h3>School-by-school budget allocation</h3><button class="btn" data-on-click="exportPhase14Budget()">Export detail</button></div><div style="overflow:auto"><table class="table"><thead><tr><th>School</th><th>Enrollment</th><th>Student devices</th><th>Staff devices</th><th>Hardware</th><th>Network</th><th>Install/training</th><th>Subtotal</th></tr></thead><tbody>${schoolRows.map(x=>`<tr><td>${esc(x.name)}</td><td>${fmt(x.students)}</td><td>${fmt(x.studentDevices)}</td><td>${fmt(x.staffDevices)}</td><td>$${fmt(Math.round(x.hardware))}</td><td>$${fmt(Math.round(x.network))}</td><td>$${fmt(Math.round(x.install))}</td><td>$${fmt(Math.round(x.hardware+x.network+x.install))}</td></tr>`).join("")}</tbody></table></div></section>
 <section class="card" style="margin-top:14px"><div class="cardhead"><h3>Deployment roadmap</h3><span class="pill">Proposed sequence</span></div><div class="grid" style="grid-template-columns:repeat(5,1fr);gap:9px">${["Discovery & validation","Architecture & procurement","Pilot school","Deployment waves","Stabilization & handoff"].map((x,i)=>`<div style="background:#f3f7fb;padding:12px;border-radius:9px"><b>${i+1}. ${x}</b><div class="sub" style="margin-top:5px">${["Confirm inventory, security, accessibility and requirements","Finalize designs, quotes, licenses and approvals","Test operations, support and instructional workflows","Deploy by readiness and agreed school sequence","Measure service levels, train staff and transition ownership"][i]}</div></div>`).join("")}</div></section>
 <p class="sub" style="margin-top:12px">Proposal output is a planning draft. No approval, procurement, vendor selection, implementation schedule commitment, legal compliance or funding source is implied.</p>`;
}
function rDevice(k){return Number(deviceRates[k]||0)}
function budgetLine(label,value,bold=false){return `<div style="display:flex;justify-content:space-between;padding:8px 0;${bold?"font-weight:800;border-top:1px solid var(--line)":""}"><span>${label}</span><span>$${fmt(Math.round(value))}</span></div>`}
function budgetInput(label,id,value){return `<div><label class="muted">${label}</label><input id="b_${id}" type="number" min="0" max="100000000" step="1" value="${esc(value)}" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>`}
function savePhase14Budget(){let r=phase14Rates();for(let k of Object.keys(phase14Defaults)){let v=Number(document.getElementById("b_"+k).value);if(!Number.isFinite(v)||v<0||v>100000000||(k==="termYears"&&(!Number.isInteger(v)||v<1||v>10))){toast("Check budget assumptions");return}r[k]=v}phase14SaveRates(r);go("proposal");toast("Budget assumptions saved")}
function exportPhase14Budget(){let x=window.phase14Summary;if(!x){go("proposal");x=window.phase14Summary}downloadJSON({createdAt:new Date().toISOString(),district:plannerProfile,syntheticOrUserEntered:true,assumptions:phase14Rates(),unitCosts:deviceRates,summary:x,disclaimer:"Illustrative planning model, not a quote, approved budget or procurement commitment."},"eduos-district-budget-phase14.json")}
function downloadProposal(){let x=window.phase14Summary;if(!x){go("proposal");x=window.phase14Summary}let r=phase14Rates(),district=esc(plannerProfile.name||"District"),state=esc(plannerProfile.state||"");let rows=x.schoolRows.map(a=>`<tr><td>${esc(a.name)}</td><td>${fmt(a.students)}</td><td>$${fmt(Math.round(a.hardware+a.network+a.install))}</td></tr>`).join("");let html=`<!doctype html><html><head><meta charset="utf-8"><title>${district} | EduOS Deployment Proposal</title><style>body{font:14px/1.5 Arial,sans-serif;color:#18283d;max-width:950px;margin:40px auto;padding:0 24px}h1,h2{color:#16395b}table{width:100%;border-collapse:collapse}td,th{padding:9px;border-bottom:1px solid #ddd;text-align:left}.total{font-size:24px;font-weight:bold}.note{background:#f2f6fa;padding:14px;border-radius:8px}.actions{position:sticky;top:0;background:white;padding:10px 0}@media print{.actions{display:none}body{margin:0}}
.eduos-layered-art-suite{margin:22px 0;padding:22px;border:1px solid var(--line);border-radius:18px;background:linear-gradient(145deg,rgba(20,54,79,.97),rgba(34,83,108,.96));color:#f5f8fa;overflow:hidden}.eduos-layered-art-heading>span{font-size:11px;letter-spacing:.16em;font-weight:800;color:#f1b15b}.eduos-layered-art-heading h2{margin:8px 0 6px;font-size:clamp(21px,2.4vw,30px);color:#fff}.eduos-layered-art-heading p{max-width:780px;color:#c5d8e3;margin:0 0 18px}.eduos-layered-art-grid{display:grid;grid-template-columns:1.25fr 1fr 1fr;gap:14px}.eduos-layered-art-card{min-width:0;border:1px solid rgba(210,232,241,.24);border-radius:14px;background:rgba(7,26,43,.32);overflow:hidden;display:flex;flex-direction:column}.eduos-layered-art-card img{display:block;width:100%;height:auto;aspect-ratio:1200/500;object-fit:cover}.eduos-layered-art-card.eduos-campus-layer img{aspect-ratio:1200/620}.eduos-layered-art-card>div{padding:12px 14px;display:grid;gap:5px}.eduos-layered-art-card b{color:#fff;font-size:15px}.eduos-layered-art-card span{font-size:12px;line-height:1.5;color:#c5d8e3}.eduos-art-disclaimer{margin:14px 0 0;color:#aec6d3;font-size:11px;line-height:1.5}@media(max-width:900px){.eduos-layered-art-grid{grid-template-columns:1fr 1fr}.eduos-campus-layer{grid-column:1/-1}}@media(max-width:560px){.eduos-layered-art-suite{padding:14px}.eduos-layered-art-grid{grid-template-columns:1fr}.eduos-campus-layer{grid-column:auto}.eduos-layered-art-card img{aspect-ratio:16/9}}

.eduos-environment-explorer{margin-top:18px;padding:16px;border-radius:15px;background:rgba(5,24,40,.34);border:1px solid rgba(214,235,244,.22)}.eduos-environment-heading{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}.eduos-environment-heading span{font-size:10px;letter-spacing:.16em;color:#f1b15b;font-weight:800}.eduos-environment-heading h3{margin:5px 0 0;color:#fff;font-size:19px}.eduos-environment-controls{display:flex;gap:7px;flex-wrap:wrap}.eduos-env-btn{border:1px solid rgba(220,238,245,.4);background:transparent;color:#e7f1f5;padding:8px 13px;border-radius:999px;font-size:12px}.eduos-env-btn.active,.eduos-env-btn[aria-pressed=true]{background:#e8a64e;border-color:#e8a64e;color:#19364e;font-weight:800}.eduos-environment-stage{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(190px,.75fr);gap:14px;margin-top:14px;align-items:stretch}.eduos-environment-stage>img{width:100%;height:auto;display:block;border-radius:12px;min-width:0}.eduos-environment-info{border-radius:12px;background:rgba(231,242,246,.1);border:1px solid rgba(214,235,244,.2);padding:18px;display:flex;flex-direction:column;justify-content:center;gap:9px}.eduos-environment-info b{font-size:17px;color:#fff}.eduos-environment-info span{font-size:13px;line-height:1.6;color:#c4d8e3}.eduos-specialist-art{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}.eduos-specialist-art img{width:100%;height:auto;display:block;border-radius:12px;min-width:0}.eduos-layered-art-grid{grid-template-columns:repeat(3,minmax(0,1fr))}@media(max-width:760px){.eduos-environment-stage{grid-template-columns:1fr}.eduos-specialist-art{grid-template-columns:1fr}.eduos-environment-info{min-height:110px}}
.ecp-actions{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end}.ecp-actions .btn{white-space:nowrap}@media(max-width:680px){.ecp-actions{justify-content:flex-start}.ecp-actions .btn{flex:1 1 auto}}

/* 32.0.33 product-wide visual consistency */
.parent-hero{overflow:hidden;background:linear-gradient(135deg,#112c45,#235a77);padding:14px}
.parent-hero img{display:block;width:100%;max-height:300px;object-fit:contain;border-radius:12px}
.parent-hero .art-note{color:#d5e5ef;margin:8px 4px 2px}
.parent-server-summary h3{margin:18px 0 8px;color:var(--ink)}
.parent-server-summary .tablewrap{overflow:auto}
@media(max-width:700px){.parent-hero{padding:8px}.parent-hero img{max-height:210px}}

.device-banner{display:flex;align-items:center;justify-content:space-between;gap:20px;background:linear-gradient(120deg,#0a1e3a,#16466b);color:white;padding:26px;margin-bottom:18px}.device-banner h2{font:800 25px Manrope;margin:10px 0}.device-banner p{max-width:760px;color:#c4d5e5;line-height:1.6}.device-banner .eyebrow{color:#61d1d0}.device-banner-mark{width:95px;height:95px;border:1px solid #5bcbd0;border-radius:24px;display:grid;place-items:center;font:800 48px Manrope;color:#67d1d0;flex-shrink:0}.device-banner-mark span{font:700 9px Manrope;letter-spacing:2px}.device-tabs{display:flex;gap:7px;flex-wrap:wrap;margin:18px 0}.device-tabs button{border:1px solid var(--line);background:white;border-radius:8px;padding:11px 14px;cursor:pointer;color:var(--ink);font-weight:700}.device-tabs button.active{background:#102b50;color:white;border-color:#102b50}.device-panel{display:none}.device-panel.active{display:block}.device-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:14px}.device-kpis .card{padding:18px}.device-kpis small{display:block;font-size:9px;letter-spacing:1px;color:var(--muted);font-weight:800}.device-kpis b{display:block;font:800 27px Manrope;margin:9px 0;color:var(--navy)}.device-kpis span{font-size:10px;color:var(--muted)}.device-columns{display:grid;grid-template-columns:1fr 1fr;gap:14px}.device-columns>.card,.device-panel>.card{padding:22px}.device-filter{display:flex;justify-content:space-between;align-items:end;gap:10px;flex-wrap:wrap;margin:15px 0}.device-filter label{font-size:11px;color:var(--muted)}.device-filter select{display:block;margin-top:5px;padding:9px;border:1px solid var(--line);border-radius:7px}.fleet-row{display:flex;justify-content:space-between;gap:10px;border-top:1px solid var(--line);padding:13px 0}.fleet-row b,.fleet-row small{display:block}.fleet-row small{font-size:10px;color:var(--muted);margin-top:4px}.fleet-health{text-align:right}.fleet-health b{color:var(--teal)}.service-map{display:grid;justify-items:center;gap:5px;margin:20px 0}.service-map div{width:min(100%,300px);padding:13px;border:1px solid var(--line);border-radius:9px;text-align:center;background:#f7fafc}.service-map b,.service-map small{display:block}.service-map small{font-size:10px;color:var(--muted);margin-top:5px}.service-map i{color:var(--teal);font-style:normal}.device-role-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:14px}.device-role-grid .card{padding:18px}.device-role-icon{width:38px;height:38px;border-radius:10px;background:#e4f3f3;color:#168d88;display:grid;place-items:center;font-size:22px}.device-role-grid h3{margin:12px 0 6px}.device-role-grid p,.device-panel p,.device-panel li{font-size:12px;line-height:1.65;color:var(--muted)}.device-role-grid code,.device-code{display:inline-block;background:#0b2039;color:#bde5e4;border-radius:6px;padding:8px 10px;font-size:10px}.notice{background:#fff5e4;border-left:3px solid #e4a53a;padding:12px;color:#72511d;font-size:11px;line-height:1.6;border-radius:4px}.status.warning{background:#fff0d8;color:#8a5b0c}.mode-choice{display:flex;gap:15px;flex-wrap:wrap;margin:16px 0}.mode-choice label,.readiness-list label{font-size:12px;color:var(--ink);display:flex;gap:8px;align-items:flex-start}.step-list{display:grid;gap:10px;margin-top:18px}.step-list div{border-left:3px solid #168d88;padding:5px 12px}.step-list b,.step-list span{display:block}.step-list span{font-size:11px;color:var(--muted);margin-top:4px}.readiness-list{display:grid;gap:13px;margin:20px 0}.readiness-list input{accent-color:#168d88}.readiness-footer{display:flex;align-items:center;justify-content:space-between;border-top:1px solid var(--line);padding-top:15px}.readiness-footer b{font-size:12px;color:var(--teal)}.device-panel h3{margin-top:0}.device-panel h4{margin-bottom:7px}.device-panel .muted{font-size:10px;color:var(--muted)}@media(max-width:850px){.device-kpis{grid-template-columns:repeat(2,1fr)}.device-columns{grid-template-columns:1fr}.device-role-grid{grid-template-columns:repeat(2,1fr)}}@media(max-width:520px){.device-banner{align-items:flex-start}.device-banner-mark{width:62px;height:62px;font-size:30px}.device-kpis{grid-template-columns:1fr 1fr}.device-role-grid{grid-template-columns:1fr}.device-tabs button{flex:1}}
.edge-reference-links{margin-top:14px;padding:20px}.edge-doc-links{display:flex;gap:9px;flex-wrap:wrap}.edge-doc-links a{display:inline-block;padding:9px 12px;background:#edf4f8;border-radius:7px;color:#176b87;text-decoration:none;font-size:11px;font-weight:700}.edge-doc-links a:hover{text-decoration:underline}</style></head><body><div class="actions"><button data-on-click="printPage()">Print / Save as PDF</button></div><h1>EduOS District Technology Deployment Proposal</h1><p>${district}${state?", "+state:""} · Prepared ${new Date().toLocaleDateString()}</p><div class="note">Planning draft based on local district roster and editable assumptions. Validate every inventory quantity, price, license and schedule before board or procurement use.</div><h2>Executive summary</h2><p>Proposed district-wide modernization planning scope for ${data.schools.length} schools and ${fmt(x.students)} enrolled students. The estimate separates one-time deployment from recurring software and service costs.</p><p class="total">Initial deployment: $${fmt(Math.round(x.initial))}</p><p class="total">Annual recurring estimate: $${fmt(Math.round(x.annualSoftware))}</p><p class="total">${esc(x.years)}-year total cost of ownership: $${fmt(Math.round(x.three))}</p><h2>Budget assumptions</h2><ul><li>Student license seat: $${fmt(r.studentLicense)} annually</li><li>Staff license seat: $${fmt(r.staffLicense)} annually</li><li>Core platform: $${fmt(r.coreLicenses)} annually</li><li>Security: $${fmt(r.security)} annually</li><li>Backup: $${fmt(r.backup)} annually</li><li>Support: $${fmt(r.annualSupport)} annually</li><li>Contingency: 10% of one-time deployment costs</li></ul><h2>School allocation</h2><table><thead><tr><th>School</th><th>Enrollment</th><th>Hardware, network & rollout subtotal</th></tr></thead><tbody>${rows}</tbody></table><h2>Recommended decision gates</h2><ol><li>Validate official school directory, enrollment, device inventory and building/room counts.</li><li>Complete site surveys, network capacity and cybersecurity architecture review.</li><li>Obtain competitive hardware, software, installation and support quotes.</li><li>Approve pilot scope, accessibility requirements, data governance and support model.</li><li>Authorize phased deployment only after pilot acceptance.</li></ol><h2>Proposed rollout sequence</h2><p>Discovery and validation → architecture and procurement → pilot school → readiness-based deployment waves → stabilization and handoff.</p><h2>Limitations</h2><p>This is not a vendor quote, procurement specification, approved budget, funding commitment, legal opinion, compliance certification, network engineering design or guarantee of implementation dates. District data in the demo may be synthetic. Software costs are planning allowances; no vendor has been selected.</p><p>Prepared by EduOS District Edition · Demonstration planning artifact</p></body></html>`;let blob=new Blob([html],{type:"text/html"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-superintendent-deployment-proposal.html";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);toast("Proposal file generated; open it and use Print / Save as PDF")}


// Phase 16: one shared synthetic learning record across all simulated personas.
const learningSeed={
 students:[
  {id:"STU-1001",name:"Jordan Lee",grade:"Grade 7",school:"Northstar Middle School",attendance:96.2},
  {id:"STU-1002",name:"Avery Brooks",grade:"Grade 5",school:"Westview Elementary",attendance:94.8},
  {id:"STU-1003",name:"Morgan Patel",grade:"Grade 10",school:"Northstar High School",attendance:92.7}
 ],
 assignments:[
  {id:"ASG-2001",title:"Evidence-Based Reading Response",course:"English Language Arts",due:"2026-11-13",instructions:"Write a short response that states a claim and supports it with two details from the reading.",createdAt:"2026-11-05",submissions:{"STU-1001":{text:"My claim is supported by two details from the passage.",status:"Submitted",score:null,feedback:""}}},
  {id:"ASG-2002",title:"Fractions in Everyday Life",course:"Mathematics",due:"2026-11-16",instructions:"Show one real-world example of fractions and explain your steps.",createdAt:"2026-11-06",submissions:{}}
 ],
 messages:[{id:"MSG-1",studentId:"STU-1001",text:"A new reading assignment is available.",kind:"Assignment",createdAt:"2026-11-05"}],
 attendanceEvents:[
  {id:"ATT-3001",studentId:"STU-1001",date:"2026-11-06",status:"Present",reason:"",notes:"Checked in during homeroom.",recordedBy:"Teacher",createdAt:"2026-11-06T08:05:00Z",parentAcknowledged:false,intervention:"None"},
  {id:"ATT-3002",studentId:"STU-1001",date:"2026-11-04",status:"Absent",reason:"Illness",notes:"Family reported illness.",recordedBy:"Teacher",createdAt:"2026-11-04T09:00:00Z",parentAcknowledged:true,intervention:"Monitor"},
  {id:"ATT-3003",studentId:"STU-1002",date:"2026-11-05",status:"Tardy",reason:"Transportation",notes:"Arrived after first period.",recordedBy:"Office",createdAt:"2026-11-05T08:35:00Z",parentAcknowledged:false,intervention:"None"}
 ],
 nextAssignment:2003,nextAttendance:3004
};
function loadLearning(){try{let x=JSON.parse(localStorage.getItem("eduos_phase16_learning")||"null");if(x&&Array.isArray(x.students)&&Array.isArray(x.assignments)&&Array.isArray(x.messages))return x}catch(e){}return JSON.parse(JSON.stringify(learningSeed))}
let learning=loadLearning();
if(!Array.isArray(learning.attendanceEvents))learning.attendanceEvents=[];
if(!Number.isInteger(learning.nextAttendance))learning.nextAttendance=3001;
if(!Array.isArray(learning.studentCases))learning.studentCases=[];
if(!Number.isInteger(learning.nextCase))learning.nextCase=4001;
if(!learning.studentProfiles||typeof learning.studentProfiles!=="object")learning.studentProfiles={};

function saveLearning(){
 try{localStorage.setItem("eduos_phase16_learning",JSON.stringify(learning))}
 catch(e){toast("Could not save changes in this browser");throw e}
 if(pendingAuditAction){auditWrite({...pendingAuditAction,outcome:"saved",detail:"Local demo record saved"})}
}
function learningStudent(){return learning.students.find(s=>s.id==="STU-1001")||learning.students[0]}
function learningNotice(text,studentId="STU-1001"){learning.messages.unshift({id:"MSG-"+Date.now(),studentId,text,kind:"Learning update",createdAt:new Date().toISOString().slice(0,10)});learning.messages=learning.messages.slice(0,100)}
function learningPage(){
 const role=activePersona,student=learningStudent(),submitted=learning.assignments.filter(a=>a.submissions&&a.submissions[student.id]),graded=submitted.filter(a=>a.submissions[student.id].score!==null&&a.submissions[student.id].score!==undefined);
 let intro=`<div class="persona-note"><b>Shared synthetic record:</b> updates made here are saved in this browser and reflected in the other simulated personas. This is a demonstration workflow, not a live student information system.</div>`;
 if(role==="teacher"){
  let cards=learning.assignments.map(a=>{let entries=learning.students.map(st=>({st,sub:a.submissions?.[st.id]})).filter(x=>x.sub);return `<section class="card" style="margin-bottom:12px"><div class="cardhead"><div><h3>${esc(a.title)}</h3><small>${esc(a.course)} · Due ${esc(a.due)}</small></div><span class="status">${entries.length} submission(s)</span><button class="btn" data-record-open="assignment" data-record-id="${esc(a.id)}">Open record</button></div><p class="sub">${esc(a.instructions)}</p>${entries.length?entries.map(({st,sub})=>`<div style="border-top:1px solid var(--line);padding:12px 0"><b>${esc(st.name)} · ${esc(st.grade)}</b><p>${esc(sub.text)}</p><div class="toolbar"><input id="score-${esc(a.id)}-${esc(st.id)}" type="number" min="0" max="100" placeholder="Score 0–100" value="${sub.score??""}" style="min-width:110px;width:130px"><input id="feedback-${esc(a.id)}-${esc(st.id)}" placeholder="Feedback" value="${esc(sub.feedback||"")}" style="flex:1"><button class="btn primary" data-act="learning-grade" data-assignment="${esc(a.id)}" data-student="${esc(st.id)}">${sub.score===null||sub.score===undefined?"Save grade":"Update grade"}</button></div></div>`).join(""):`<p class="muted">No pupil submissions yet.</p>`}</section>`}).join("");
  return shellHead("Teaching & learning","Teacher assignment desk","Create assignments, review pupil submissions, and return grades and feedback.")+intro+`<div class="grid cols"><section class="card"><h3>Create an assignment</h3><label>Assignment title</label><input id="learning-title" placeholder="e.g. Research paragraph" maxlength="100" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Course</label><input id="learning-course" placeholder="e.g. English Language Arts" maxlength="80" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Due date</label><input id="learning-due" type="date" value="2026-11-20" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Instructions</label><textarea id="learning-instructions" rows="3" maxlength="1000" placeholder="Explain what pupils should submit" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"></textarea><button class="btn primary" style="margin-top:12px" data-act="learning-create">Publish assignment</button></section><section class="card"><h3>Workflow status</h3><div class="metric">${learning.assignments.length}</div><p class="sub">Assignments shared with the pupil view</p><div class="metric">${learning.assignments.reduce((n,a)=>n+Object.keys(a.submissions||{}).length,0)}</div><p class="sub">Submissions received</p><div class="metric">${learning.assignments.reduce((n,a)=>n+Object.values(a.submissions||{}).filter(s=>s.score!==null&&s.score!==undefined).length,0)}</div><p class="sub">Graded submissions</p></section></div><h3 style="margin:20px 0 12px">Assignment review</h3>${cards}`;
 }
 if(role==="pupil"){
  let cards=learning.assignments.map(a=>{let sub=a.submissions?.[student.id];return `<section class="card" style="margin-bottom:12px"><div class="cardhead"><div><h3>${esc(a.title)}</h3><small>${esc(a.course)} · Due ${esc(a.due)}</small></div><span class="status ${sub?.score!==null&&sub?.score!==undefined?"":"watch"}">${sub?.score!==null&&sub?.score!==undefined?"Graded":sub?"Submitted":"Not submitted"}</span></div><p>${esc(a.instructions)}</p>${sub?`<div class="notice"><div><strong>Your submission</strong><small>${esc(sub.text)}</small>${sub.score!==null&&sub.score!==undefined?`<p><b>Score: ${sub.score}/100</b> · ${esc(sub.feedback||"No written feedback")}</p>`:"<p class='muted'>Waiting for teacher review.</p>"}</div></div>`:`<textarea id="submission-${esc(a.id)}" rows="3" maxlength="2000" placeholder="Write your response here" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"></textarea><button class="btn primary" style="margin-top:9px" data-act="learning-submit" data-assignment="${esc(a.id)}">Submit assignment</button>`}</section>`}).join("");
  return shellHead("Pupil workspace","My assignments","Review work, submit responses, and see returned teacher feedback.")+intro+`<div class="card" style="margin-bottom:14px"><b>${esc(student.name)}</b><div class="sub">${esc(student.grade)} · ${esc(student.school)}</div></div>${cards||'<div class="card empty">No assignments have been published.</div>'}`;
 }
 if(role==="parent"){
  let grades=learning.assignments.filter(a=>a.submissions?.[student.id]).map(a=>{let s=a.submissions[student.id];return `<tr><td><b>${esc(a.title)}</b></td><td>${esc(a.course)}</td><td>${s.score===null||s.score===undefined?"Awaiting review":s.score+" / 100"}</td><td>${esc(s.feedback||"—")}</td></tr>`}).join("");
  let msgs=learning.messages.filter(m=>m.studentId===student.id).map(m=>`<div class="notice"><span class="nicon">✉</span><div><strong>${esc(m.kind)}</strong><small>${esc(m.text)} · ${esc(m.createdAt)}</small></div></div>`).join("");
  return shellHead("Family workspace","Student progress","A read-only family view of the shared synthetic learner record.")+intro+`<div class="grid kpis">${kpi("Learner",esc(student.name),student.grade,"♙")}${kpi("Attendance",esc(student.attendance)+"%","Synthetic attendance indicator","◷")}${kpi("Assignments",learning.assignments.length,"Published to learner","▤")}${kpi("Graded",graded.length,"Returned work","✓")}</div><section class="card"><div class="cardhead"><h3>Assignment progress</h3><small>${esc(student.school)}</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Assignment</th><th>Course</th><th>Grade</th><th>Teacher feedback</th></tr></thead><tbody>${grades||'<tr><td colspan="4">No submitted work yet.</td></tr>'}</tbody></table></div></section><section class="card" style="margin-top:14px"><h3>Family notifications</h3>${msgs||'<p class="muted">No notifications yet.</p>'}</section>`;
 }
 // Principal and superintendent views summarize the same learning records.
 let totalSubs=learning.assignments.reduce((n,a)=>n+Object.keys(a.submissions||{}).length,0),totalGraded=learning.assignments.reduce((n,a)=>n+Object.values(a.submissions||{}).filter(s=>s.score!==null&&s.score!==undefined).length,0);
 let rows=learning.students.map(st=>{let count=learning.assignments.filter(a=>a.submissions?.[st.id]).length,gradedCount=learning.assignments.filter(a=>a.submissions?.[st.id]&&a.submissions[st.id].score!==null&&a.submissions[st.id].score!==undefined).length;return `<tr><td><b>${esc(st.name)}</b></td><td>${esc(st.grade)}</td><td>${esc(st.school)}</td><td>${count}</td><td>${gradedCount}</td><td>${esc(st.attendance)}%</td></tr>`}).join("");
 return shellHead("School leadership","Learning progress oversight","Review assignment publication, submission and grading activity from the same shared records.")+intro+`<div class="grid kpis">${kpi("Published assignments",learning.assignments.length,"Shared learning record","▤")}${kpi("Submissions",totalSubs,"Across synthetic learners","✎")}${kpi("Graded",totalGraded,"Teacher-reviewed work","✓")}${kpi("Learners",learning.students.length,"Synthetic demo roster","♙")}</div><section class="card"><div class="cardhead"><h3>Student learning snapshot</h3><small>Shared demo data</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Learner</th><th>Grade</th><th>School</th><th>Submitted</th><th>Graded</th><th>Attendance</th></tr></thead><tbody>${rows}</tbody></table></div></section><section class="card" style="margin-top:14px"><h3>Assignment register</h3>${learning.assignments.map(a=>`<div style="padding:10px 0;border-bottom:1px solid var(--line)"><b>${esc(a.title)}</b><div class="sub">${esc(a.course)} · Due ${esc(a.due)} · ${Object.keys(a.submissions||{}).length} submission(s)</div></div>`).join("")}</section>`;
}
function handleLearningAction(action,el){
 if(action==="learning-create"){
  let title=document.getElementById("learning-title").value.trim(),course=document.getElementById("learning-course").value.trim(),due=document.getElementById("learning-due").value,instructions=document.getElementById("learning-instructions").value.trim();
  if(!title||!course||!due||!instructions){toast("Complete all assignment fields");return}let id="ASG-"+(learning.nextAssignment++);learning.assignments.unshift({id,title,course,due,instructions,createdAt:new Date().toISOString().slice(0,10),submissions:{}});learningNotice("A new assignment is available: "+title);saveLearning();go("learning");toast("Assignment published to the pupil workspace");
 }else if(action==="learning-submit"){
  let a=learning.assignments.find(x=>x.id===el.dataset.assignment),text=document.getElementById("submission-"+el.dataset.assignment)?.value.trim(),st=learningStudent();if(!a||!text){toast("Enter a response before submitting");return}a.submissions=a.submissions||{};a.submissions[st.id]={text,status:"Submitted",score:null,feedback:"",submittedAt:new Date().toISOString()};learningNotice(st.name+" submitted: "+a.title);saveLearning();go("learning");toast("Submission saved; teacher can now review it");
 }else if(action==="learning-grade"){
  let a=learning.assignments.find(x=>x.id===el.dataset.assignment),st=learning.students.find(x=>x.id===el.dataset.student),scoreEl=document.getElementById("score-"+el.dataset.assignment+"-"+el.dataset.student),fbEl=document.getElementById("feedback-"+el.dataset.assignment+"-"+el.dataset.student),score=Number(scoreEl?.value),sub=a?.submissions?.[st?.id];if(!sub||!Number.isInteger(score)||score<0||score>100){toast("Enter a whole-number score from 0 to 100");return}sub.score=score;sub.feedback=fbEl?.value.trim()||"";sub.status="Graded";learningNotice("Teacher returned a grade for "+a.title+": "+score+"/100");saveLearning();go("learning");toast("Grade saved and family notification created");
 }else if(action==="attendance-record"){
  let studentId=document.getElementById("att-student")?.value,date=document.getElementById("att-date")?.value,status=document.getElementById("att-status")?.value,reason=document.getElementById("att-reason")?.value,notes=document.getElementById("att-notes")?.value.trim();
  if(!learning.students.some(st=>st.id===studentId)||!date||!status||notes.length>300){toast("Check the learner, date and attendance status");return}
  let duplicate=learning.attendanceEvents.find(e=>e.studentId===studentId&&e.date===date);if(duplicate){toast("An attendance event already exists for this learner and date");return}
  let ev={id:"ATT-"+(learning.nextAttendance++),studentId,date,status,reason,notes,recordedBy:"Teacher",createdAt:new Date().toISOString(),parentAcknowledged:status==="Present",intervention:status==="Absent"?"Monitor":"None"};learning.attendanceEvents.unshift(ev);if(status!=="Present")learningNotice("Attendance notice: "+status+" recorded for "+learning.students.find(st=>st.id===studentId).name+" on "+date,studentId);saveLearning();go("attendance");toast("Attendance event saved to shared learner record");
 }else if(action==="attendance-ack"){
  let ev=learning.attendanceEvents.find(e=>e.id===el.dataset.event&&e.studentId===learningStudent().id);if(!ev){toast("Attendance notice not found");return}ev.parentAcknowledged=true;ev.acknowledgedAt=new Date().toISOString();saveLearning();go("attendance");toast("Family acknowledgment saved");
 }else if(action==="attendance-export"){
  let rows=[["event_id","student_id","date","status","reason","notes","parent_acknowledged","intervention"],...learning.attendanceEvents.map(e=>[e.id,e.studentId,e.date,e.status,e.reason||"",e.notes||"",e.parentAcknowledged,e.intervention||"None"])];let csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n");let blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-attendance-demo.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);auditWrite({action:"attendance-export",recordType:"attendance",outcome:"exported",detail:"Attendance CSV downloaded"});toast("Synthetic attendance CSV exported");
 }else if(action==="attendance-intervene"){
  let ev=learning.attendanceEvents.find(e=>e.id===el.dataset.event);if(!ev){toast("Attendance event not found");return}let choice=prompt("Enter intervention status: Monitor, Contact family, Conference scheduled, or Closed",ev.intervention||"Monitor");if(choice===null)return;let allowed=["Monitor","Contact family","Conference scheduled","Closed"];if(!allowed.includes(choice.trim())){toast("Choose one of the listed intervention statuses");return}ev.intervention=choice.trim();ev.reviewedAt=new Date().toISOString();saveLearning();go("attendance");toast("Intervention status updated");
 }else if(action==="case-select-student"){
  let id=document.getElementById("case-student-select")?.value;if(!learning.students.some(st=>st.id===id)){toast("Select a valid learner");return}selectedCaseStudent=id;go("studentcase");
 }else if(action==="case-create"){
  let st=learning.students.find(x=>x.id===selectedCaseStudent),title=document.getElementById("case-title")?.value.trim(),category=document.getElementById("case-category")?.value,priority=document.getElementById("case-priority")?.value,owner=document.getElementById("case-owner")?.value.trim(),plan=document.getElementById("case-plan")?.value.trim(),dueDate=document.getElementById("case-due")?.value,nextFollowupDate=document.getElementById("case-next-followup")?.value;
  if(!st||!title||!owner||!plan||!dueDate||!nextFollowupDate||nextFollowupDate>dueDate){toast("Complete the case details and use valid follow-up dates no later than the target review date");return}let c={id:"CASE-"+(learning.nextCase++),studentId:st.id,title,category,priority,owner,plan,status:"Open",openedAt:new Date().toISOString().slice(0,10),dueDate,nextFollowupDate,escalation:priority==="Urgent review"?"Level 2":"Level 0",followups:[],contacts:[],closureNote:""};learning.studentCases.unshift(c);learningNotice("A student support case was opened: "+title,st.id);saveLearning();go("studentcase");toast("Intervention case created");
 }else if(action==="case-followup"){
  let c=learning.studentCases.find(x=>x.id===el.dataset.case),note=document.getElementById("followup-note-"+el.dataset.case)?.value.trim(),kind=document.getElementById("followup-kind-"+el.dataset.case)?.value;if(!c||!note){toast("Enter a follow-up note");return}c.followups=c.followups||[];c.followups.unshift({date:new Date().toISOString().slice(0,10),kind,note});saveLearning();go("studentcase");toast("Follow-up documented");
 }else if(action==="case-contact"){
  let c=learning.studentCases.find(x=>x.id===el.dataset.case),method=document.getElementById("contact-method-"+el.dataset.case)?.value,outcome=document.getElementById("contact-outcome-"+el.dataset.case)?.value,note=document.getElementById("contact-note-"+el.dataset.case)?.value.trim();if(!c){toast("Case not found");return}c.contacts=c.contacts||[];c.contacts.unshift({date:new Date().toISOString().slice(0,10),method,outcome,note});saveLearning();go("studentcase");toast("Family contact history updated");
 }else if(action==="case-update"){
  let c=learning.studentCases.find(x=>x.id===el.dataset.case),status=document.getElementById("case-status-"+el.dataset.case)?.value,closure=document.getElementById("case-closure-"+el.dataset.case)?.value.trim();if(!c){toast("Case not found");return}if(status==="Closed"&&!closure){toast("Add a closure note before closing the case");return}c.status=status;c.closureNote=closure;if(status==="Closed")c.closedAt=new Date().toISOString().slice(0,10);else delete c.closedAt; c.updatedAt=new Date().toISOString();saveLearning();go("studentcase");toast("Case status saved");
 }else if(action==="services-edit"){
  let c=learning.studentCases.find(x=>x.id===el.dataset.case);if(!c){toast("Case not found");return}
  let owner=prompt("Assigned owner / staff role:",c.owner||"");if(owner===null)return;
  let due=prompt("Target review date (YYYY-MM-DD):",c.dueDate||c.openedAt||new Date().toISOString().slice(0,10));if(due===null)return;
  let next=prompt("Next follow-up date (YYYY-MM-DD):",c.nextFollowupDate||due);if(next===null)return;
  let escalation=prompt("Escalation level: Level 0, Level 1, Level 2, or Level 3",c.escalation||"Level 0");if(escalation===null)return;
  const validDate=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+"T12:00:00");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v};
  if(!owner.trim()||!validDate(due)||!validDate(next)||!["Level 0","Level 1","Level 2","Level 3"].includes(escalation.trim())){toast("Enter an owner, two valid calendar dates, and a supported escalation level");return}
  c.owner=owner.trim();c.dueDate=due;c.nextFollowupDate=next;c.escalation=escalation.trim();c.updatedAt=new Date().toISOString();saveLearning();go("services");toast("Case ownership and service dates updated");
 }else if(action==="services-export"){
  let rows=[["case_id","student_id","student_name","school","title","category","priority","status","owner","opened_at","target_review_date","next_followup_date","escalation","followups_count","family_contacts_count","closure_note"],...(learning.studentCases||[]).map(c=>{let st=learning.students.find(x=>x.id===c.studentId)||{};return [c.id,c.studentId,st.name||"",st.school||"",c.title,c.category,c.priority,c.status,c.owner,c.openedAt,c.dueDate||"",c.nextFollowupDate||"",c.escalation||"Level 0",(c.followups||[]).length,(c.contacts||[]).length,c.closureNote||""]})];
  let csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n"),blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-student-services-command-register.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);auditWrite({action:"services-export",recordType:"case",outcome:"exported",detail:"Case register downloaded"});toast("Student services case register exported");
 }else if(action==="services-refresh"){go("services");toast("Student services dashboard refreshed");
 }else if(action==="case-export"){
  let rows=[["case_id","student_id","title","category","priority","owner","status","opened_at","plan","followups_count","family_contacts_count","closure_note"],...learning.studentCases.map(c=>[c.id,c.studentId,c.title,c.category,c.priority,c.owner,c.status,c.openedAt,c.plan,(c.followups||[]).length,(c.contacts||[]).length,c.closureNote||""])];let csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n"),blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-student-case-register-demo.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);auditWrite({action:"case-export",recordType:"case",outcome:"exported",detail:"Case register downloaded"});toast("Synthetic case register exported");
 }
}




function recordIndex(){
 const role=activePersona,own=learningStudent()?.id;
 const students=(learning.students||[]).filter(s=>!["parent","pupil"].includes(role)||s.id===own);
 const assignments=(learning.assignments||[]).filter(a=>!["parent","pupil"].includes(role)||!!a.submissions?.[own]||role==="pupil");
 const cases=(learning.studentCases||[]).filter(c=>!["parent","pupil"].includes(role)||c.studentId===own);
 const schools=(data.schools||[]);
 return [
  ...students.map(x=>({type:"student",id:x.id,title:x.name,subtitle:x.grade+" · "+x.school,updated:"Student profile"})),
  ...schools.map(x=>({type:"school",id:x.id,title:x.name,subtitle:x.level+" · "+x.region+" Region",updated:"School directory"})),
  ...assignments.map(x=>({type:"assignment",id:x.id,title:x.title,subtitle:x.course+" · Due "+x.due,updated:Object.keys(x.submissions||{}).length+" submission(s)"})),
  ...cases.map(x=>({type:"case",id:x.id,title:x.title||"Student support case",subtitle:(learning.students.find(s=>s.id===x.studentId)?.name||x.studentId)+" · "+(x.status||"Open"),updated:"Intervention record"}))
 ];
}
function recordExplorerPage(){
 const records=recordIndex();
 const counts=["student","school","assignment","case"].map(t=>({t,n:records.filter(r=>r.type===t).length}));
 return shellHead("Unified data layer","Record Explorer","Open a consistent record view for students, schools, assignments and intervention cases. Records are joined from the existing local demonstration dataset.")
 +`<div class="persona-note"><b>One record, multiple workspaces:</b> this explorer provides a common read view and links back to the workspace that owns each workflow. Editing remains in the owning workspace. Parent and pupil demonstrations are scoped to the selected synthetic learner in this interface; this is not a real security boundary.</div>
 <div class="grid kpis">${counts.map(x=>kpi(x.t[0].toUpperCase()+x.t.slice(1)+" records",x.n,"Available in this role's demo view","▣")).join("")}</div>
 <section class="card"><div class="toolbar"><input id="recordSearch" placeholder="Search name, ID, school, course or case…" style="flex:1;min-width:220px"><select id="recordType"><option value="">All record types</option><option value="student">Students</option><option value="school">Schools</option><option value="assignment">Assignments</option><option value="case">Intervention cases</option></select><span class="muted" id="recordCount">${records.length} records</span></div><div id="recordList" class="record-list">${recordRows(records)}</div></section>`;
}
function recordRows(records){
 if(!records.length)return `<div class="empty">No records match this search.</div>`;
 return records.map(r=>`<button class="record-row" type="button" data-record-open="${esc(r.type)}" data-record-id="${esc(r.id)}"><span class="record-type">${esc(r.type)}</span><span class="record-main"><b>${esc(r.title)}</b><small>${esc(r.subtitle)}</small></span><span class="record-updated">${esc(r.updated)}</span><span class="record-chevron">›</span></button>`).join("");
}
function filterRecordExplorer(){
 const q=(document.getElementById("recordSearch")?.value||"").toLowerCase(),type=document.getElementById("recordType")?.value||"";
 const rows=recordIndex().filter(r=>(!type||r.type===type)&&[r.id,r.title,r.subtitle,r.updated].join(" ").toLowerCase().includes(q));
 const list=document.getElementById("recordList"),count=document.getElementById("recordCount");
 if(list)list.innerHTML=recordRows(rows);if(count)count.textContent=rows.length+" records";
}
function openUnifiedRecord(type,id){
 const own=learningStudent()?.id,role=activePersona;
 let title="",subtitle="",body="",actions="";
 const action=(label,page)=>`<button class="btn" data-act="record-go" data-page="${page}">${label}</button>`;
 if(type==="student"){
  const st=learning.students.find(x=>x.id===id);
  if(!st||(["parent","pupil"].includes(role)&&st.id!==own)){toast("Record is not available in this simulated view");return}
  const attendance=learning.attendanceEvents.filter(e=>e.studentId===id);
  const assignments=learning.assignments.filter(a=>a.submissions?.[id]);
  const cases=learning.studentCases.filter(c=>c.studentId===id);
  const profile=ensureStudentProfile(st);
  title=st.name;subtitle=`${st.id} · ${st.grade} · ${st.school}`;
  const timeline=studentTimeline(st);
  body=`<div class="grid kpis">${kpi("Attendance",esc(st.attendance)+"%","Seed profile indicator","◷")}${kpi("Attendance events",attendance.length,"Recorded events","◷")}${kpi("Submitted assignments",assignments.length,"Shared learning record","▤")}${kpi("Support cases",cases.length,"Intervention records","⚑")}</div><section class="card"><h3>Student information</h3><div class="record-fields"><div><small>Student ID</small><b>${esc(st.id)}</b></div><div><small>Grade</small><b>${esc(st.grade)}</b></div><div><small>School</small><b>${esc(st.school)}</b></div><div><small>Profile notes</small><b>${esc(profile.notes||"No additional notes")}</b></div></div></section><section class="card"><h3>Connected record summary</h3><p>${attendance.length} attendance events · ${assignments.length} assignments with submissions · ${cases.length} intervention cases</p><div class="actions">${action("Open student profile","studentcase")}${action("Open attendance","attendance")}${action("Open learning","learning")}</div></section><section class="card"><h3>Recent timeline</h3>${timeline||"<p class='muted'>No timeline events recorded.</p>"}</section>`;
  actions=action("Open full profile","studentcase");
 }else if(type==="school"){
  const s=data.schools.find(x=>x.id===id);if(!s){toast("School record not found");return}
  title=s.name;subtitle=`${s.id} · ${s.level} · ${s.region} Region`;
  const cases=learning.studentCases.filter(c=>learning.students.some(st=>st.id===c.studentId&&st.school===s.name));
  body=`<div class="record-fields"><div><small>Enrollment</small><b>${fmt(s.students)}</b></div><div><small>Attendance</small><b>${esc(s.attendance)}%</b></div><div><small>Operating status</small><b>${esc(s.status)}</b></div><div><small>Region</small><b>${esc(s.region)}</b></div></div><section class="card"><h3>Related student support</h3><p>${cases.length} linked synthetic intervention cases</p><div class="actions">${action("Open school directory","schools")}${action("Open school workspace","schooldetail")}${action("Open student services","services")}</div></section>`;
  actions=action("Open school workspace","schooldetail");
 }else if(type==="assignment"){
  const a=learning.assignments.find(x=>x.id===id);if(!a){toast("Assignment record not found");return}
  const submissions=Object.entries(a.submissions||{}).map(([sid,sub])=>({st:learning.students.find(s=>s.id===sid),sub})).filter(x=>x.st);
  if(["parent","pupil"].includes(role)&&!a.submissions?.[own]&&role==="parent"){toast("Assignment is not available in this simulated family view");return}
  title=a.title;subtitle=`${a.id} · ${a.course} · Due ${a.due}`;
  body=`<section class="card"><h3>Instructions</h3><p>${esc(a.instructions)}</p><div class="record-fields"><div><small>Created</small><b>${esc(a.createdAt||"—")}</b></div><div><small>Submissions</small><b>${submissions.length}</b></div></div></section><section class="card"><h3>Submission status</h3>${submissions.map(x=>`<div class="record-row-static"><b>${esc(x.st.name)}</b><span>${esc(x.sub.status||"Submitted")}</span><span>${x.sub.score==null?"Awaiting grade":x.sub.score+"/100"}</span></div>`).join("")||"<p class='muted'>No submissions yet.</p>"}</section>`;
  actions=action("Open learning workspace","learning");
 }else if(type==="case"){
  const c=learning.studentCases.find(x=>x.id===id);if(!c){toast("Intervention record not found");return}
  if(["parent","pupil"].includes(role)&&c.studentId!==own){toast("Record is not available in this simulated view");return}
  const st=learning.students.find(x=>x.id===c.studentId);
  title=c.title||"Student support case";subtitle=`${c.id} · ${st?.name||c.studentId} · ${c.status||"Open"}`;
  body=`<div class="record-fields"><div><small>Category</small><b>${esc(c.category||"—")}</b></div><div><small>Priority</small><b>${esc(c.priority||"—")}</b></div><div><small>Owner</small><b>${esc(c.owner||"Unassigned")}</b></div><div><small>Opened</small><b>${esc(c.openedAt||"—")}</b></div><div><small>Next follow-up</small><b>${esc(c.nextFollowupDate||"—")}</b></div><div><small>Escalation</small><b>${esc(c.escalation||"—")}</b></div></div><section class="card"><h3>Case summary</h3><p>${esc(c.description||c.notes||"No case summary recorded.")}</p></section>`;
  actions=action("Open intervention case","studentcase")+action("Open services queue","services");
 }else{toast("Unknown record type");return}
 const modal=document.getElementById("modal"),back=document.getElementById("modalback");
 modal.innerHTML=`<div class="record-modal-head"><div><div class="eyebrow">${esc(type)} record</div><h2>${esc(title)}</h2><p class="sub">${esc(subtitle)}</p></div><button class="btn" data-act="record-close" aria-label="Close record">×</button></div><div class="record-modal-body">${body}</div><div class="modalfoot">${actions}<button class="btn primary" data-act="record-close">Close</button></div>`;
 back.classList.add("show");
}

function roleHomePage(){
 const role=activePersona,student=learningStudent();
 const roleInfo={
  superintendent:{kicker:"District executive workspace",title:"District at a glance",intro:"Lead district priorities, review performance, and move from executive signals into the responsible operating teams.",tiles:[["District overview","overview","District performance and alerts"],["Board & governance","board","Board materials and decisions"],["District planner","planner","District profile and deployment planning"],["Budget & proposal","proposal","Investment assumptions and proposal"],["Student services","services","District intervention coordination"],["Operations","operations","District operations and departments"]]},
  principal:{kicker:"School leadership workspace",title:"Lead your school",intro:"Start with school-level oversight, then move into attendance, teaching, student support, and campus operations.",tiles:[["School profile","schooldetail","School information and context"],["Attendance","attendance","Daily attendance and follow-up"],["Learning","learning","Assignments, submissions, and grades"],["Student support","studentcase","Student profiles and intervention cases"],["Services queue","services","Case ownership and follow-up"],["School operations","operations","Facilities and operating workflows"]]},
  teacher:{kicker:"Classroom workspace",title:"Your classroom",intro:"Plan learning, review student work, record attendance, and coordinate support for learners.",tiles:[["Learning desk","learning","Assignments, submissions, and grading"],["Attendance","attendance","Class attendance workflow"],["Student profiles","studentcase","Learner timelines and support cases"],["My Work","mywork","Tasks requiring your attention"],["Academic overview","academics","Academic performance and context"]]},
  parent:{kicker:"Family workspace",title:"Your learner's school experience",intro:"Review learning progress, attendance notices, and student information in one family-facing workspace.",tiles:[["Learning progress","learning","Assignments, grades, and feedback"],["Attendance","attendance","Attendance events and acknowledgments"],["Student profile","studentcase","Student information and timeline"],["School information","schooldetail","School context and information"],["My Work","mywork","Family actions requiring attention"]]},
  pupil:{kicker:"Student workspace",title:"Your learning space",intro:"See what needs to be done, open your learning work, and review attendance and feedback.",tiles:[["My assignments","learning","Open work and teacher feedback"],["My Work","mywork","Assignments and pending actions"],["Attendance","attendance","Review attendance information"],["My student profile","studentcase","Review your synthetic student record"]]}
 }[role];
 roleInfo.tiles.unshift(["Record Explorer","records","Search and open connected district records"]);
 const tiles=roleInfo.tiles.map(([label,page,desc])=>`<button class="card quick-card" type="button" data-page="${page}" style="text-align:left;cursor:pointer"><div class="eyebrow">${esc(label)}</div><h3 style="margin:7px 0">${esc(desc)}</h3><span class="link">Open workspace →</span></button>`).join("");
 let metrics="";
 if(role==="superintendent"){
  metrics=`${kpi("Schools",data.schools.length,"In the synthetic district","⌂")}${kpi("Enrollment",fmt(districtTotal()),"Across all schools","♙")}${kpi("Attendance",esc(districtAvg())+"%","Weighted district average","◷")}${kpi("District alerts",data.alerts.length,"Items for leadership review","⚑",data.alerts.length?"warn":"good")}`;
 }else if(role==="principal"){
  const school=data.schools[0]||{name:"No school selected",students:0,attendance:0,status:"—"};
  const open=(learning.studentCases||[]).filter(c=>c.status!=="Closed").length;
  metrics=`${kpi("School",esc(school.name),"Illustrative default school","⌂")}${kpi("Enrollment",fmt(school.students),"Synthetic school profile","♙")}${kpi("Attendance",esc(school.attendance)+"%","Illustrative daily rate","◷")}${kpi("Open cases",open,"Across synthetic district records","⚑",open?"warn":"good")}`;
 }else if(role==="teacher"){
  const pending=(learning.assignments||[]).reduce((n,a)=>n+Object.values(a.submissions||{}).filter(s=>s&&(s.score===null||s.score===undefined)).length,0);
  metrics=`${kpi("Assignments",(learning.assignments||[]).length,"Shared learning records","▤")}${kpi("Awaiting grading",pending,"Submissions without a score","✎",pending?"warn":"good")}${kpi("Learners",(learning.students||[]).length,"Synthetic roster","♙")}${kpi("Attendance events",(learning.attendanceEvents||[]).length,"Recorded synthetic events","◷")}`;
 }else if(role==="parent"){
  const notices=(learning.attendanceEvents||[]).filter(e=>e.studentId===student.id&&e.status!=="Present"&&!e.parentAcknowledged).length;
  const assignments=(learning.assignments||[]).filter(a=>a.submissions?.[student.id]).length;
  metrics=`${kpi("Learner",esc(student.name),"Synthetic family profile","♙")}${kpi("Assignments submitted",assignments,"Shared learning record","▤")}${kpi("Attendance notices",notices,"Awaiting acknowledgment","◷",notices?"warn":"good")}${kpi("School",esc(data.schools[0]?.name||"—"),"Illustrative school association","⌂")}`;
 }else{
  const submitted=(learning.assignments||[]).filter(a=>a.submissions?.[student.id]).length;
  const pending=(learning.assignments||[]).filter(a=>!a.submissions?.[student.id]).length;
  metrics=`${kpi("My name",esc(student.name),"Synthetic student profile","♙")}${kpi("Assignments",learning.assignments.length,"Available learning activities","▤")}${kpi("Submitted",submitted,"Work turned in","✓","good")}${kpi("To do",pending,"Assignments without a submission","✎",pending?"warn":"good")}`;
 }
 const groups=roleMenus[role].groups.map(g=>`<section class="card"><div class="cardhead"><h3>${esc(g.label)}</h3><small>${g.pages.filter(x=>x!=="home").length} workspaces</small></div><div class="actions">${g.pages.filter(x=>x!=="home").map(x=>`<button class="btn" type="button" data-page="${x}">${esc(pageNames[x]||x)}</button>`).join("")}</div></section>`).join("");
 const workRank={Overdue:0,Approval:1,"Action needed":1,"Needs review":2,Unassigned:2,Review:3,"To do":3,Scheduled:4,Waiting:5,Information:6};
 const workItems=buildWorkItems(role).sort((a,b)=>(workRank[a.priority]??6)-(workRank[b.priority]??6));
 const openItems=workItems.filter(x=>!x.info),urgentItems=openItems.filter(x=>x.escalation);
 const priorityCards=workItems.slice(0,4).map(item=>`<article class="dashboard-task ${item.escalation?"is-urgent":item.info?"is-info":""}"><div class="dashboard-task-copy"><span class="dashboard-priority">${esc(item.priority)}</span><h3>${esc(item.title)}</h3><p>${esc(item.detail)}</p><small>${esc(item.dept)}</small></div><button class="btn ${item.info?"":"primary"}" type="button" data-page="${esc(item.target)}">${esc(item.action)}</button></article>`).join("");
 const priorityPanel=`<section class="dashboard-priorities card" aria-labelledby="dashboardPrioritiesTitle"><div class="dashboard-section-heading"><div><div class="eyebrow">YOUR NEXT ACTIONS</div><h2 id="dashboardPrioritiesTitle">Priority work</h2><p>Items surfaced from this role's current demonstration records.</p></div><button class="btn" type="button" data-page="mywork">Open My Work</button></div><div class="dashboard-work-summary"><span><b>${openItems.length}</b> actionable</span><span><b>${urgentItems.length}</b> overdue or escalated</span><span><b>${workItems.filter(x=>x.info).length}</b> updates</span></div>${priorityCards?'<div class="dashboard-task-list">'+priorityCards+'</div>':'<div class="dashboard-empty"><b>You’re clear for now.</b><span>No priority items are currently generated for this demo role.</span></div>'}</section>`;
 return shellHead(roleInfo.kicker,roleInfo.title,roleInfo.intro,`<button class="btn" data-act="workflow-open" data-page="mywork">Open My Work</button>`)
 +`<div class="grid kpis">${metrics}</div>`+priorityPanel+`<details class="dashboard-extras"><summary>Explore classroom planning and visual guides</summary>`+classroomPlanningSuite()+personaArtwork(role)+commandCenterArtwork()+eduosLayeredArtSuite()+operatingVisualLayers()+expandedVisualGallery()+`</details><div class="section-head"><h2>Quick access</h2><span class="sub">Choose a workspace to continue</span></div><div class="grid home-tiles">${tiles}</div><div class="section-head"><h2>Your workspace tree</h2><span class="sub">Same structure as the left navigation</span></div><div class="grid cols">${groups}</div><p class="muted small">Demonstration data only. Role selection changes the interface and is not authentication, authorization, or a student-data security boundary.</p>`;
}

function buildWorkItems(role){
 const student=learningStudent(),today=new Date().toISOString().slice(0,10);
 const items=[];
 const _stuIdx=new Map(learning.students.map(s=>[s.id,s]));const nameOf=id=>{const s=_stuIdx.get(id);return s?s.name:id};
 const push=o=>items.push({priority:o.priority,title:o.title,detail:o.detail,dept:o.dept,target:o.target,action:o.action,meta:o.meta||"",escalation:!!o.escalation,info:!!o.info});
 // Approvals (leadership): pending access requests -> Governance & Security
 if(role==="superintendent"||role==="principal"){
  (accessRequests||[]).filter(r=>r.status==="pending").forEach(r=>push({priority:"Approval",title:"Decide access request",detail:(personaConfig[r.requester]?personaConfig[r.requester].label:r.requester)+" · "+((actionPolicy[r.action]||{}).verb||"")+" "+r.action,dept:"Governance & Security",target:"accessrequests",action:"Review request",meta:r.reason}));
 }
 // Requester-side: my own pending access requests (any role)
 (accessRequests||[]).filter(r=>r.requester===role&&r.status==="pending").forEach(r=>push({priority:"Information",info:true,title:"Access request pending",detail:((actionPolicy[r.action]||{}).verb||"")+" "+r.action+" · awaiting leadership",dept:"Governance & Security",target:"capabilities",action:"View access"}));
 // Teaching & Learning: teacher grading
 if(role==="teacher"){
  (learning.assignments||[]).forEach(a=>Object.entries(a.submissions||{}).forEach(([sid,sub])=>{if(sub&&(sub.score===null||sub.score===undefined))push({priority:"Needs review",title:"Grade: "+a.title,detail:nameOf(sid)+" · "+a.course,dept:"Teaching & Learning",target:"learning",action:"Open grading desk",meta:"Submitted "+((sub.submittedAt||"").slice(0,10))});}));
 }
 // Teaching & Learning: pupil assignments
 if(role==="pupil"){
  (learning.assignments||[]).forEach(a=>{const sub=a.submissions?.[student.id];if(!sub){const over=a.due<today;push({priority:over?"Overdue":"To do",escalation:over,title:"Submit: "+a.title,detail:a.course+" · due "+a.due,dept:"Teaching & Learning",target:"learning",action:"Open assignment"});}else if(sub.score===null||sub.score===undefined){push({priority:"Waiting",info:true,title:"Awaiting feedback: "+a.title,detail:a.course+" · submitted",dept:"Teaching & Learning",target:"learning",action:"View submission"});}});
 }
 // Schools & Operations: parent attendance acknowledgments + notices
 if(role==="parent"){
  (learning.attendanceEvents||[]).filter(e=>e.studentId===student.id&&e.status!=="Present"&&!e.parentAcknowledged).forEach(e=>push({priority:"Action needed",title:"Acknowledge attendance notice",detail:e.date+" · "+e.status+(e.reason?" · "+e.reason:""),dept:"Schools & Operations",target:"attendance",action:"Review attendance",meta:e.id}));
  (learning.messages||[]).filter(m=>m.studentId===student.id).slice(0,3).forEach(m=>push({priority:"Information",info:true,title:m.kind||"Update",detail:(m.text||"")+" · "+(m.createdAt||""),dept:"Teaching & Learning",target:"student360",action:"Open Student 360"}));
 }
 // Schools & Operations: staff attendance follow-ups
 if(role==="teacher"||role==="principal"||role==="superintendent"){
  (learning.attendanceEvents||[]).filter(e=>e.status==="Absent"&&(!e.intervention||e.intervention==="None"||e.intervention==="Monitor")).forEach(e=>push({priority:"Needs review",title:"Attendance follow-up",detail:nameOf(e.studentId)+" · "+e.date+" · "+(e.reason||"absence"),dept:"Schools & Operations",target:"attendance",action:"Open attendance",meta:e.id}));
 }
 // Student Services: case follow-ups, escalations, ownership
 if(role==="teacher"||role==="principal"||role==="superintendent"){
  (learning.studentCases||[]).filter(c=>c.status!=="Closed").forEach(c=>{const due=c.nextFollowupDate||c.dueDate||c.openedAt||today;const over=due<today;const unassigned=!c.owner||/unassigned/i.test(c.owner);if(over)push({priority:"Overdue",escalation:true,title:"Overdue follow-up: "+c.title,detail:nameOf(c.studentId)+" · due "+due,dept:"Student Services",target:"services",action:"Open intervention",meta:c.id});else if(unassigned)push({priority:"Unassigned",title:"Assign case owner: "+c.title,detail:nameOf(c.studentId)+" · "+due,dept:"Student Services",target:"services",action:"Open intervention",meta:c.id});else push({priority:"Scheduled",info:true,title:"Follow-up "+due+": "+c.title,detail:nameOf(c.studentId),dept:"Student Services",target:"services",action:"Open intervention",meta:c.id});});
 }
 // People & Students: enrollment review queue (leadership)
 if(role==="superintendent"||role==="principal")push({priority:"Review",title:"Enrollment review queue",detail:"18 pending records across 4 schools (demo)",dept:"People & Students",target:"enrollment",action:"Open enrollment"});
 return items;
}
function updateWorkflowBell(){
 const el=document.getElementById("workflowCount");if(!el)return;
 const items=buildWorkItems(activePersona);
 const escN=items.filter(i=>i.escalation).length;
 const actN=items.filter(i=>!i.info).length;
 const flowN=flowUnread(activePersona);
 el.textContent=actN+flowN;
 el.className="wf-badge"+(escN?" alert":(actN+flowN)?" on":"");
 const bell=document.getElementById("workflowBell");
 if(bell)bell.title=actN+" open task(s)"+(flowN?", "+flowN+" cross-profile update(s)":"")+(escN?", "+escN+" escalation(s)":"");
}
function myWorkPage(){
 const role=activePersona;
 const items=buildWorkItems(role);
 const RANK={Overdue:0,Approval:1,"Action needed":1,"Needs review":2,Unassigned:2,Review:3,"To do":3,Scheduled:4,Waiting:5,Information:5};
 items.sort((a,b)=>(RANK[a.priority]??5)-(RANK[b.priority]??5));
 const actionable=items.filter(i=>!i.info);
 const escs=items.filter(i=>i.escalation);
 const approvals=items.filter(i=>i.priority==="Approval");
 const depts=[...new Set(items.map(i=>i.dept))];
 const chip=d=>`<span class="dept-chip">${esc(d)}</span>`;
 const card=x=>`<article class="card wf-item ${x.escalation?"wf-esc":""}" style="display:flex;gap:14px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap"><div style="min-width:220px;flex:1"><div class="wf-row">${chip(x.dept)}<span class="eyebrow ${x.escalation?"bad":x.info?"":"warn"}">${esc(x.priority)}</span></div><h3 style="margin:5px 0">${esc(x.title)}</h3><div class="sub">${esc(x.detail)}</div>${x.meta?`<small class="muted">${esc(x.meta)}</small>`:""}</div><button class="btn ${x.info?"":"primary"}" data-act="workflow-open" data-page="${esc(x.target)}">${esc(x.action)}</button></article>`;
 const escSection=escs.length?`<section class="card wf-escbox"><div class="cardhead"><h3>⚑ Escalations</h3><small>${escs.length} overdue</small></div><div class="grid" style="gap:10px">${escs.map(card).join("")}</div></section>`:"";
 const rest=items.filter(i=>!i.escalation);
 const byDept=depts.map(d=>{const list=rest.filter(i=>i.dept===d);if(!list.length)return"";return `<section class="card"><div class="cardhead"><h3>${esc(d)}</h3><small>${list.length}</small></div><div class="grid" style="gap:10px">${list.map(card).join("")}</div></section>`}).join("");
 const empty=!items.length?`<section class="card empty">No workflow items for this persona right now.</section>`:"";
 return shellHead("District workflow","My Work",personaConfig[role].label+" · A unified inbox of tasks, approvals, notices and escalations drawn from every department.",`<button class="btn" data-act="workflow-open" data-page="student360">Open Student 360</button>`)+
 `<div class="grid kpis">${kpi("Open tasks",actionable.length,"Need your action","☷",actionable.length?"warn":"good")}${kpi("Escalations",escs.length,"Overdue items","⚑",escs.length?"bad":"good")}${kpi("Approvals",approvals.length,"Awaiting your decision","✔",approvals.length?"warn":"good")}${kpi("Departments",depts.length,"Sources feeding this inbox","▦")}</div>
 <div class="persona-note"><b>District workflow engine:</b> every item is derived from a live record (assignments, attendance, cases, access requests, enrollment). Opening an item takes you to the source workspace to act — nothing is completed silently. This is a demonstration workflow, not production task automation.</div>
 ${escSection}${byDept}${empty}`;
}


let campusActiveZone="learning";
const campusZones={
 learning:{title:"Learning spaces",desc:"Classroom and instructional environments. Review learning workflows, assignments and teaching resources.",icon:"▦",pages:["learning","academics"]},
 library:{title:"Library & media",desc:"A conceptual space for reading, research, media literacy and shared learning resources.",icon:"▤",pages:["academics","learning"]},
 student:{title:"Student support",desc:"Coordinate attendance follow-up, student services and intervention case workflows.",icon:"♡",pages:["services","studentcase"]},
 administration:{title:"Administration",desc:"School leadership and operational coordination, including school-level reports and staff workflows.",icon:"⌂",pages:["schooldetail","operations"]},
 technology:{title:"Technology & infrastructure",desc:"Review device, connectivity and school infrastructure planning assumptions.",icon:"⌘",pages:["infrastructure","buildspec"]},
 family:{title:"Family connection",desc:"A shared communication context for family engagement and learner progress.",icon:"↔",pages:["learning","attendance"]}
};
function campusExplorerPage(){
 const schools=Array.isArray(data.schools)?data.schools:[];
 const selected=schools.find(x=>x.id===window.campusSchoolId)||schools[0]||{id:"demo",name:"Demonstration School",level:"School"};
 window.campusSchoolId=selected.id;
 const z=campusZones[campusActiveZone]||campusZones.learning;
 const links=z.pages.filter(p=>renderers[p]&&personaConfig[activePersona].pages.includes(p));
 return shellHead("Explore the school environment","Interactive campus explorer","Explore school functions and open related EduOS workflows. Campus zones are conceptual navigation areas, not verified room inventories.",`<button class="btn" data-page="schools" type="button">School directory</button>`)
 +`<section class="card"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><div style="flex:1;min-width:220px"><label for="campusSchool" class="muted">Selected school</label><select id="campusSchool" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:9px">${schools.map(sc=>`<option value="${esc(sc.id)}" ${sc.id===selected.id?"selected":""}>${esc(sc.name)}</option>`).join("")}</select></div><div class="pill">Local demonstration data</div></div></section>
 <div class="campus-layout"><section class="campus-stage"><div style="display:flex;justify-content:space-between;gap:12px;align-items:center;margin:4px 2px 12px"><div><div class="eyebrow" style="color:#f4b45e">SCHOOL ENVIRONMENT</div><h2 style="margin:4px 0">${esc(selected.name)}</h2><div style="color:#c4d9e7;font-size:12px">${esc(selected.level||"School")} · conceptual campus map</div></div><span style="font-size:28px">⌂</span></div><img src="/assets/eduos-school-building-cutaway.svg" alt="Illustrated school building cutaway. Select a campus function below to explore its related EduOS workspace." loading="lazy" decoding="async"><div class="campus-hotspots" aria-label="Campus areas">${Object.entries(campusZones).map(([id,item])=>`<button type="button" data-campus-zone="${id}" aria-pressed="${id===campusActiveZone}">${item.icon} ${esc(item.title)}<small>Explore workspace</small></button>`).join("")}</div></section>
 <aside class="campus-detail" id="campusZoneDetail" aria-live="polite"><div class="eyebrow">SELECTED CAMPUS AREA</div><div style="font-size:32px;margin:10px 0">${z.icon}</div><h2 style="margin:0 0 8px">${esc(z.title)}</h2><p class="sub">${esc(z.desc)}</p><div class="campus-metrics"><div><b>${schools.length}</b><div class="sub">Schools in demo</div></div><div><b>6</b><div class="sub">Campus areas</div></div><div><b>5</b><div class="sub">Personas</div></div></div><div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">${links.length?links.map(p=>`<button class="btn primary" type="button" data-page="${p}">Open ${esc(pageNames[p])}</button>`).join(""):`<span class="sub">No related workspace is available in this persona.</span>`}</div></aside></div>
 <div style="margin-top:14px">${projectArtwork("eduos-district-learning-loop.svg","District-to-classroom operating loop","See how planning, instruction, student support and review connect.","Conceptual operating loop; not a live data pipeline.")}</div>`;
}
function updateCampusZone(id){
 if(!campusZones[id])return;campusActiveZone=id;
 const z=campusZones[id],detail=document.getElementById("campusZoneDetail");if(!detail)return;
 document.querySelectorAll("[data-campus-zone]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.campusZone===id)));
 const links=z.pages.filter(p=>renderers[p]&&personaConfig[activePersona].pages.includes(p));
 detail.innerHTML=`<div class="eyebrow">SELECTED CAMPUS AREA</div><div style="font-size:32px;margin:10px 0">${z.icon}</div><h2 style="margin:0 0 8px">${esc(z.title)}</h2><p class="sub">${esc(z.desc)}</p><div class="campus-metrics"><div><b>${data.schools.length}</b><div class="sub">Schools in demo</div></div><div><b>6</b><div class="sub">Campus areas</div></div><div><b>5</b><div class="sub">Personas</div></div></div><div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">${links.length?links.map(p=>`<button class="btn primary" type="button" data-page="${p}">Open ${esc(pageNames[p])}</button>`).join(""):`<span class="sub">No related workspace is available in this persona.</span>`}</div>`;
}


// Phase 32.0.31: Parent & Guardian Portal (synthetic local demonstration data).
const PARENT_PORTAL_KEY="eduos_parent_portal_v1";
let parentPortalState={studentId:"STU-1001",messages:[],preferences:{attendance:true,assignments:true,announcements:true}};
try{const p=JSON.parse(localStorage.getItem(PARENT_PORTAL_KEY)||"null");if(p&&typeof p==="object")parentPortalState={...parentPortalState,...p,preferences:{...parentPortalState.preferences,...(p.preferences||{})}}}catch(e){}
function saveParentPortal(){try{localStorage.setItem(PARENT_PORTAL_KEY,JSON.stringify(parentPortalState))}catch(e){toast("Browser storage is unavailable; changes may not persist.")}}
function parentPortalStudent(){return (learning.students||[]).find(s=>s.id===parentPortalState.studentId)||learning.students[0]}

function parentPortalAuthenticatedPage(){
 return shellHead("FAMILY ACCESS","Parent & Guardian Portal","Your verified family connection to attendance, learning progress and school communication.")
 +`<section class="card parent-hero"><img src="/assets/eduos-family-portal-flow.svg" alt="EduOS family portal workflow connecting a verified guardian to authorized learner records, attendance, assignments, teacher feedback and school communication."><p class="art-note">Family partnership · verified relationship · authorized learner records</p></section>
 <section class="card"><div class="cardhead"><div><h2>My linked learners</h2><p>Only learners connected to your signed-in guardian account are shown.</p></div><span class="status">Authenticated family data</span></div><div id="parent-server-status" role="status" class="muted">Loading verified family relationships…</div><div id="parent-server-children"></div></section>
 <section class="card" id="parent-server-summary" hidden><div class="cardhead"><div><h2 id="parent-server-name">Learner summary</h2><p id="parent-server-school"></p></div><span class="status">Authorized summary</span></div><div id="parent-server-kpis" class="grid three"></div><h3>Attendance history</h3><div id="parent-server-attendance"></div><h3>Assignments and feedback</h3><div id="parent-server-assignments"></div><h3>Message the school</h3><div id="parent-server-messaging"><p class="muted">Loading approved school contacts…</p></div></section>
 <section class="card"><h2>Family privacy</h2><p>Access is checked by the server against your active parent or guardian relationship. This page does not expose a district-wide student selector. Contact the school through its approved channel for relationship corrections, custody or consent updates, and record questions.</p></section>`;
}
async function parentPortalLoadServerData(){
 const status=document.getElementById("parent-server-status"),list=document.getElementById("parent-server-children");
 if(!status||!list)return;
 const api=window.EduOSApi;
 if(!api||api.actor?.role!=="parent"){status.textContent="Sign in with your parent or guardian account using District sign-in to load verified family records.";return}
 try{
  const result=await api.familyChildren(),children=Array.isArray(result?.data)?result.data:[];
  if(!children.length){status.textContent="No active learner relationships are linked to this account. Contact the school to verify the family relationship.";return}
  status.textContent=`${children.length} verified learner relationship${children.length===1?"":"s"} available.`;
  list.innerHTML=`<label for="parent-server-child">Choose a linked learner</label><select id="parent-server-child" class="field">${children.map(c=>`<option value="${esc(c.id)}">${esc(c.display_name)} · ${esc(c.grade_level||"Grade not set")} · ${esc(c.school_name||"School not set")}</option>`).join("")}</select>`;
  const select=document.getElementById("parent-server-child");
  const load=async()=>{const d=await api.familyChildSummary(select.value);parentPortalRenderServerSummary(d);await parentPortalLoadMessages(select.value)};
  select.addEventListener("change",()=>load().catch(e=>{status.textContent=e.message}));
  await load();
 }catch(e){status.textContent=e.message||"Family records could not be loaded. Retry after signing in."}
}

async function parentPortalLoadMessages(studentId){
 const box=document.getElementById("parent-server-messaging");if(!box)return;
 const api=window.EduOSApi;
 try{
  const [contacts,messages]=await Promise.all([api.familyContacts(studentId),api.familyMessages(studentId)]);
  const people=contacts.data||[],rows=messages.data||[];
  box.innerHTML=`<form id="parent-family-message-form" data-on-submit="parentPortalSendMessage(event,'${esc(studentId)}')">
   <label for="parent-family-recipient">School contact</label><select id="parent-family-recipient" class="field" required>${people.map(p=>`<option value="${esc(p.id)}">${esc(p.display_name)} · ${esc(p.role)}</option>`).join("")}</select>
   <label for="parent-family-message-body">Message</label><textarea id="parent-family-message-body" class="field" rows="3" maxlength="4000" required placeholder="Write a message to your school contact"></textarea>
   <button class="btn primary" type="submit" ${people.length?"":"disabled"}>Send secure message</button>
  </form><div class="parent-message-thread"><h4>Conversation history</h4>${rows.length?rows.map(m=>`<article class="listrow"><div><b>${esc(m.sender_name||"School contact")}</b><small>${esc(m.created_at)} ${m.read_at?"· Read":""}</small><p>${esc(m.body)}</p></div></article>`).join(""):"<p class='muted'>No messages yet.</p>"}</div>`;
 }catch(e){box.innerHTML=`<p role="alert">${esc(e.message||"Messages could not be loaded.")}</p>`}
}
async function parentPortalSendMessage(event,studentId){
 event?.preventDefault();const recipient=document.getElementById("parent-family-recipient")?.value,body=document.getElementById("parent-family-message-body")?.value||"";
 if(!recipient||!body.trim()){toast("Choose a school contact and enter a message.");return}
 try{await window.EduOSApi.sendFamilyMessage({studentId,recipientUserId:recipient,body});toast("Secure message sent to the selected school contact.");await parentPortalLoadMessages(studentId)}
 catch(e){toast(e.message||"Message could not be sent.")}
}
function parentPortalRenderServerSummary(d){
 const box=document.getElementById("parent-server-summary");if(!box)return;
 box.hidden=false;
 document.getElementById("parent-server-name").textContent=d.student?.display_name||"Learner summary";
 document.getElementById("parent-server-school").textContent=[d.student?.grade_level,d.student?.school_name].filter(Boolean).join(" · ");
 const att=Array.isArray(d.attendance)?d.attendance:[],assign=Array.isArray(d.assignments)?d.assignments:[];
 const present=att.filter(x=>x.status==="present").length,absent=att.filter(x=>x.status==="absent").length,tardy=att.filter(x=>x.status==="tardy").length;
 document.getElementById("parent-server-kpis").innerHTML=[[att.length,"Attendance records"],[present,"Present"],[absent+tardy,"Absent / tardy"]].map(([n,l])=>`<div class="metric"><small>${l}</small><strong>${n}</strong><span>Loaded server records</span></div>`).join("");
 document.getElementById("parent-server-attendance").innerHTML=att.length?`<div class="tablewrap"><table class="table"><thead><tr><th>Date</th><th>Status</th><th>Family acknowledgement</th></tr></thead><tbody>${att.map(a=>`<tr><td>${esc(a.event_date)}</td><td>${esc(a.status)}</td><td>${a.family_acknowledged_at?"Acknowledged":"Not acknowledged"}</td></tr>`).join("")}</tbody></table></div>`:"<p class='muted'>No attendance events are available.</p>";
 document.getElementById("parent-server-assignments").innerHTML=assign.length?`<div class="tablewrap"><table class="table"><thead><tr><th>Assignment</th><th>Due</th><th>Submission</th><th>Grade</th><th>Feedback</th></tr></thead><tbody>${assign.map(a=>`<tr><td>${esc(a.title)}</td><td>${esc(a.due_at||"—")}</td><td>${a.submitted_at?"Submitted":"Not submitted"}</td><td>${a.score===null||a.score===undefined?"Pending":esc(a.score)}</td><td>${esc(a.feedback||"—")}</td></tr>`).join("")}</tbody></table></div>`:"<p class='muted'>No assignments are available.</p>";
}
function parentPortalPage(){
 if(window.EduOSApi?.actor?.role==="parent")return parentPortalAuthenticatedPage();
 const s=parentPortalStudent();if(!s)return shellHead("FAMILY ACCESS","Parent & Guardian Portal","No linked demonstration learner is available.")+`<section class="card"><p>No learner records are available in this local demo.</p></section>`;
 const work=(learning.assignments||[]).filter(a=>a.submissions?.[s.id]);
 const upcoming=(learning.assignments||[]).filter(a=>a.due&&a.due>new Date().toISOString().slice(0,10)).sort((a,b)=>a.due.localeCompare(b.due)).slice(0,4);
 const graded=work.filter(a=>a.submissions[s.id].score!==null&&a.submissions[s.id].score!==undefined);
 const notices=(learning.messages||[]).filter(m=>m.studentId===s.id).slice(0,5);
 const options=learning.students.map(x=>`<option value="${esc(x.id)}" ${x.id===s.id?"selected":""}>${esc(x.name)} · ${esc(x.grade)}</option>`).join("");
 const msgRows=parentPortalState.messages.filter(m=>m.studentId===s.id).slice(0,5).map(m=>`<div class="listrow"><div><b>${esc(m.subject)}</b><small>${esc(m.date)} · Draft saved in this browser</small><p>${esc(m.body)}</p></div><span class="status">Local draft</span></div>`).join("")||`<p class="muted">No locally saved message drafts.</p>`;
 return shellHead("FAMILY ACCESS","Parent & Guardian Portal","A family-facing view of attendance, learning progress, school updates and communication.",`<button class="btn secondary" data-on-click="parentPortalExport()">Export family summary</button>`)
 +`<section class="card parent-hero"><img src="/assets/eduos-family-portal-flow.svg" alt="Conceptual EduOS family portal workflow linking guardian, learner records and school communication."><p class="art-note">Conceptual family workflow · demonstration data only</p></section><div class="persona-note"><b>Demonstration mode:</b> Learner records and updates are synthetic. This portal is not connected to a school account, SIS, messaging service or live attendance system. Persona switching is not authentication or an authorization boundary.</div>
 <section class="card"><div class="cardhead"><div><h2>Linked learner</h2><p>Select a learner record available in this demonstration.</p></div><span class="status">Demo linkage</span></div><label for="parentStudentSelect">Learner profile</label><select id="parentStudentSelect" class="field">${options}</select><div class="grid three" style="margin-top:14px"><div class="metric"><small>Attendance snapshot</small><strong>${esc(Number(s.attendance||0).toFixed(1))}%</strong><span>Demo record · verify with school</span></div><div class="metric"><small>Submitted work</small><strong>${work.length}</strong><span>Assignments with a submission</span></div><div class="metric"><small>Returned grades</small><strong>${graded.length}</strong><span>Teacher-scored submissions</span></div></div></section>
 <div class="grid two">
 <section class="card"><div class="cardhead"><div><h2>Learning progress</h2><p>Assignments and feedback for ${esc(s.name)}.</p></div><span class="status">${work.length} submitted</span></div>${work.length?work.map(a=>{const sub=a.submissions[s.id];return `<div class="listrow"><div><b>${esc(a.title)}</b><small>${esc(a.course||"Course")} · Due ${esc(a.due||"Not set")}</small><p>${esc(sub.status||"Submitted")}${sub.score!==null&&sub.score!==undefined?" · Score: "+esc(String(sub.score)):" · Awaiting grade"}</p>${sub.feedback?`<small>Teacher feedback: ${esc(sub.feedback)}</small>`:""}</div></div>`}).join(""):`<p class="muted">No submitted assignments are listed for this learner.</p>`}</section>
 <section class="card"><div class="cardhead"><div><h2>Upcoming work</h2><p>Published assignments with future due dates.</p></div></div>${upcoming.length?upcoming.map(a=>`<div class="listrow"><div><b>${esc(a.title)}</b><small>${esc(a.course||"Course")} · Due ${esc(a.due)}</small></div></div>`).join(""):`<p class="muted">No upcoming due dates are listed.</p>`}</section>
 <section class="card"><div class="cardhead"><div><h2>School updates</h2><p>Recent learning notices in the shared demo record.</p></div></div>${notices.length?notices.map(n=>`<div class="listrow"><div><b>${esc(n.kind||"Update")}</b><small>${esc(n.createdAt||"Date not provided")}</small><p>${esc(n.text)}</p></div></div>`).join(""):`<p class="muted">No school updates are listed.</p>`}</section>
 <section class="card"><div class="cardhead"><div><h2>Family notifications</h2><p>Choose which categories this browser should display.</p></div></div>${Object.entries({attendance:"Attendance updates",assignments:"Assignment and grade updates",announcements:"School announcements"}).map(([k,v])=>`<label class="checkrow"><input type="checkbox" data-parent-pref="${k}" ${parentPortalState.preferences[k]?"checked":""}> ${v}</label>`).join("")}<p class="muted">These are local display preferences only; no messages are sent.</p></section>
 </div>
 <section class="card"><div class="cardhead"><div><h2>Contact the school</h2><p>Create a message draft for the family to copy into the school's approved communication channel.</p></div><span class="status">Not sent</span></div><div class="grid two"><div><label for="parentMsgSubject">Subject</label><input id="parentMsgSubject" class="field" maxlength="100" placeholder="Question about classroom learning"></div><div><label for="parentMsgBody">Message</label><textarea id="parentMsgBody" class="field" rows="3" maxlength="2000" placeholder="Write a message draft..."></textarea></div></div><button class="btn primary" data-parent-action="save-message">Save message draft</button><h3 style="margin-top:18px">Saved drafts</h3>${msgRows}</section>
 <section class="card"><h2>Family access and privacy</h2><ul><li>Production access must use verified guardian identity and school-approved learner-to-guardian relationships.</li><li>Only authorized guardians should see the linked learner's records.</li><li>Do not expose other learners through a client-side selector in production.</li><li>Messaging, consent, record requests and notification delivery require authenticated server APIs and audit logging.</li></ul></section>`;
}
function parentPortalExport(){const s=parentPortalStudent();if(!s)return;const payload={generatedAt:new Date().toISOString(),notice:"Synthetic demonstration data; not an official student record.",learner:{name:s.name,grade:s.grade,school:s.school,attendance:s.attendance},assignments:(learning.assignments||[]).filter(a=>a.submissions?.[s.id]).map(a=>({title:a.title,course:a.course,due:a.due,submission:a.submissions[s.id]})),messages:parentPortalState.messages.filter(m=>m.studentId===s.id)};const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-family-summary-demo.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
document.addEventListener("change",e=>{if(e.target?.id==="parentStudentSelect"){parentPortalState.studentId=e.target.value;saveParentPortal();go("parentportal");return}if(e.target?.dataset?.parentPref){parentPortalState.preferences[e.target.dataset.parentPref]=!!e.target.checked;saveParentPortal();toast("Family display preference saved in this browser.")}});
document.addEventListener("click",e=>{const b=e.target.closest("[data-parent-action]");if(!b)return;if(b.dataset.parentAction==="save-message"){const subject=document.getElementById("parentMsgSubject")?.value.trim()||"",body=document.getElementById("parentMsgBody")?.value.trim()||"";if(!subject||!body){toast("Enter both a subject and message.");return}parentPortalState.messages.unshift({id:"PM-"+Date.now(),studentId:parentPortalStudent()?.id,subject,body,date:new Date().toISOString().slice(0,10)});saveParentPortal();go("parentportal");toast("Message draft saved locally. It was not sent.");}});


function familyMessagesPage(){
 return shellHead("SCHOOL–FAMILY PARTNERSHIP","Family Messages","Secure, learner-scoped communication between school staff and verified guardians.")
 +`<section class="card"><div class="cardhead"><div><h2>Choose learner</h2><p>Only learners within your school authorization are available.</p></div><span class="status">Authenticated workspace</span></div><div id="staff-family-status" role="status">Loading authorized learner records…</div><div id="staff-family-workspace"></div></section>
 <section class="card"><h2>Communication safeguards</h2><p>Messages are stored against a learner and are visible only to the sender and recipient. Staff contacts are limited to the learner's school; guardian contacts must have an active parent or guardian link. Do not use this channel for emergencies.</p></section>`;
}
async function familyMessagesLoad(){
 const status=document.getElementById("staff-family-status"),box=document.getElementById("staff-family-workspace");
 if(!status||!box)return;const api=window.EduOSApi;
 if(!api||!["teacher","principal","superintendent"].includes(api.actor?.role)){status.textContent="Sign in with an authorized school staff account.";return}
 try{
  const result=await api.directoryStudents(),students=result.data||[];
  if(!students.length){status.textContent="No authorized learners are available.";return}
  status.textContent=`${students.length} authorized learner records available.`;
  box.innerHTML=`<label for="staff-family-student">Learner</label><select class="field" id="staff-family-student">${students.map(s=>`<option value="${esc(s.id)}">${esc(s.display_name)} · ${esc(s.grade_level||"Grade not set")}</option>`).join("")}</select><div id="staff-family-thread"></div>`;
  const select=document.getElementById("staff-family-student");
  const load=async()=>familyMessagesLoadThread(select.value);
  select.addEventListener("change",()=>load().catch(e=>{status.textContent=e.message}));
  await load();
 }catch(e){status.textContent=e.message||"Learner records could not be loaded."}
}
async function familyMessagesLoadThread(studentId){
 const box=document.getElementById("staff-family-thread");if(!box)return;
 const api=window.EduOSApi;
 const [contacts,messages]=await Promise.all([api.familyContacts(studentId),api.familyMessages(studentId)]);
 const people=contacts.data||[],rows=messages.data||[];
 box.innerHTML=`<form data-on-submit="familyMessagesSend(event,'${esc(studentId)}')"><label for="staff-family-recipient">Verified family contact</label><select id="staff-family-recipient" class="field" required>${people.map(p=>`<option value="${esc(p.id)}">${esc(p.display_name)} · ${esc(p.role)}</option>`).join("")}</select><label for="staff-family-body">Message</label><textarea id="staff-family-body" class="field" rows="3" maxlength="4000" required placeholder="Write a school-family message"></textarea><button class="btn primary" type="submit" ${people.length?"":"disabled"}>Send message</button></form><h3>Conversation history</h3>${rows.length?rows.map(m=>`<article class="listrow"><div><b>${esc(m.sender_name||"Participant")}</b><small>${esc(m.created_at)} ${m.read_at?"· Read":""}</small><p>${esc(m.body)}</p></div></article>`).join(""):"<p class='muted'>No messages for this learner.</p>"}`;
}
async function familyMessagesSend(event,studentId){
 event?.preventDefault();const recipient=document.getElementById("staff-family-recipient")?.value,body=document.getElementById("staff-family-body")?.value||"";
 if(!recipient||!body.trim()){toast("Choose a verified family contact and enter a message.");return}
 try{await window.EduOSApi.sendFamilyMessage({studentId,recipientUserId:recipient,body});toast("Message sent.");await familyMessagesLoadThread(studentId)}
 catch(e){toast(e.message||"Message could not be sent.")}
}
function deviceOpsPage(){
 const roleCards=[["Student","student","Learner access, locked-down learning workspace and local enrollment profile"],["Teacher","teacher","Classroom workflow, instructional tools and local device identity"],["School admin","admin","School operations, policy controls and device administration"],["District","district","District-wide policy, fleet coordination and reporting"],["Edge node","edge","Local services, enrollment cache, health cache and disconnected operation"],["State","state","State-level configuration profile; deployment scope requires explicit governance"]];
 return shellHead("DEVICE & EDGE PLATFORM","Device & Edge Operations","Explore the EduOS operating-system layer, role configurations, local enrollment, device health, update staging and disconnected deployment. Source package status is prototype/reference until each deployment prerequisite is verified.")+
 `<section class="card device-banner"><div><div class="eyebrow">PLATFORM FOUNDATION · FEDORA COREOS / RPM-OSTREE CONCEPT</div><h2>From district policy to the device edge</h2><p>EduOS includes a separate immutable-OS deployment workstream: Butane/Ignition role profiles, Podman Quadlet services, USB/ISO tooling, enrollment, health reporting and update orchestration.</p></div><div class="device-banner-mark">E<span>EDGE</span></div></section>
 <div class="device-tabs" role="tablist" aria-label="Device operations sections">
 ${[["overview","Overview"],["roles","Role profiles"],["edge","Edge & offline"],["enrollment","Enrollment"],["health","Health & updates"],["readiness","Build readiness"]].map((x,i)=>`<button type="button" role="tab" aria-selected="${i===0}" class="${i===0?"active":""}" data-device-tab="${x[0]}">${x[1]}</button>`).join("")}
 </div>
 <section class="device-panel active" data-device-panel="overview">
  <div class="device-kpis"><article class="card"><small>ROLE PROFILES</small><b>6</b><span>student · teacher · admin · district · edge · state</span></article><article class="card"><small>CORE SERVICE DEFINITIONS</small><b>4</b><span>bootstrap · enrollment · health · update</span></article><article class="card"><small>DEPLOYMENT MODES</small><b>3</b><span>connected · intermittent · air-gapped</span></article><article class="card"><small>HARDWARE PATH</small><b>Pi 5</b><span>experimental ARM edge path</span></article></div>
  <div class="device-columns"><article class="card"><h3>Device fleet simulator</h3><p class="muted">Illustrative inventory only. These are not discovered devices or live check-ins.</p><div class="device-filter"><label>Fleet view <select id="deviceFleetFilter"><option value="all">All device groups</option><option value="student">Student endpoints</option><option value="teacher">Teacher endpoints</option><option value="edge">Edge nodes</option></select></label><button class="btn" type="button" id="deviceRefresh">Refresh demo metrics</button></div><div id="deviceFleetRows"></div><div class="muted" id="deviceRefreshStatus">Demo snapshot · no device agent connected</div></article>
  <article class="card"><h3>Platform service map</h3><div class="service-map"><div><b>District control plane</b><small>Policy · identity · roster source</small></div><i>↓</i><div><b>EduOS edge node</b><small>Local cache · enrollment · health</small></div><i>↓</i><div><b>Student & teacher devices</b><small>Role workspace · managed OS base</small></div></div><p class="muted">SIS/LMS vendor sync and central telemetry forwarding are described as integration patterns, not included as live connectors in this source bundle.</p></article></div>
 <article class="card edge-reference-links"><h3>Deployment reference library</h3><p class="muted">Operator documentation from the supplied device project.</p><div class="edge-doc-links"><a href="/eduos-edge-docs/README.md" target="_blank" rel="noopener">Platform overview</a><a href="/eduos-edge-docs/QUICKSTART.md" target="_blank" rel="noopener">Quick start</a><a href="/eduos-edge-docs/BUILD.md" target="_blank" rel="noopener">Build guide</a><a href="/eduos-edge-docs/AIR_GAPPED_DEPLOYMENT.md" target="_blank" rel="noopener">Air-gapped deployment</a><a href="/eduos-edge-docs/RASPBERRY_PI_5.md" target="_blank" rel="noopener">Raspberry Pi 5</a><a href="/eduos-edge-docs/INTEGRATION_EXAMPLES.md" target="_blank" rel="noopener">SIS / LMS integration patterns</a></div></article>
 </section>
 <section class="device-panel" data-device-panel="roles"><div class="device-role-grid">${roleCards.map(r=>`<article class="card"><div class="device-role-icon">${r[1]==="edge"?"⌁":r[1]==="district"?"▦":r[1]==="state"?"◇":"▣"}</div><h3>${r[0]}</h3><p>${r[2]}</p><code>butane/${r[1]}.bu</code></article>`).join("")}</div><article class="card"><h3>Provisioning model</h3><ol><li>Choose the intended device role and hardware architecture.</li><li>Review the matching Butane profile and base configuration.</li><li>Render and validate Ignition JSON with a pinned Butane toolchain.</li><li>Customize a verified base image and inspect the final artifact.</li><li>Enroll the device through an authenticated district process.</li><li>Validate role access, health reporting and rollback before rollout.</li></ol><p class="notice">The included role profiles are configuration examples. Placeholder credentials, SSH keys, endpoints and policies must be replaced and reviewed before use.</p></article></section>
 <section class="device-panel" data-device-panel="edge"><div class="device-columns"><article class="card"><h3>Connected / intermittent / air-gapped</h3><div class="mode-choice"><label><input type="radio" name="edgeMode" value="connected" checked> Connected</label><label><input type="radio" name="edgeMode" value="intermittent"> Intermittent WAN</label><label><input type="radio" name="edgeMode" value="airgap"> Air-gapped</label></div><div id="edgeModeDetail" class="notice">Connected mode: control-plane policy and approved image sources may be reachable. TLS, machine identity and registry trust still require deployment configuration.</div><h4>Offline-first design elements</h4><ul><li>Local enrollment record cache</li><li>Cached device health reports</li><li>USB-delivered update payloads</li><li>Pre-embedded Ignition for initial provisioning</li><li>Local container image mirror for disconnected sites</li></ul></article><article class="card"><h3>Raspberry Pi 5 / CM5</h3><span class="status warning">Experimental</span><p>Source documentation describes an ARM64 edge path, boot partition configuration and firmware requirements.</p><ul><li>Requires a compatible aarch64 base image or community build path.</li><li>Boot firmware, device tree and installer workflow need hardware validation.</li><li>Thermal management and power supply are deployment considerations.</li><li>Do not treat the included Pi configuration as a certified production image.</li></ul><p class="muted">The supplied README itself identifies upstream ARM image support as a limitation.</p></article></div></section>
 <section class="device-panel" data-device-panel="enrollment"><div class="device-columns"><article class="card"><h3>Enrollment workflow</h3><p>Intended sequence from local device setup through district registration.</p><div class="step-list"><div><b>1 · Identify</b><span>Assign device ID and intended role.</span></div><div><b>2 · Verify</b><span>Validate user/device authorization with district identity.</span></div><div><b>3 · Register</b><span>Record the approved device-to-user relationship.</span></div><div><b>4 · Sync</b><span>Queue the enrollment record for district reconciliation.</span></div></div></article><article class="card"><h3>Security review required</h3><span class="status warning">Prototype server is not production-safe</span><ul><li>Supplied enrollment HTTP server binds to all interfaces without authentication or TLS.</li><li>POST input is stored as raw form text without schema validation, CSRF protection or size limits.</li><li>Generated HTML inserts role text without output encoding.</li><li>Enrollment filenames use timestamps and can collide under concurrent requests.</li></ul><p class="notice">Do not expose the included port 8080 enrollment prototype to a district network. Replace it with the authenticated EduOS API/identity flow before device enrollment is enabled.</p></article></div></section>
 <section class="device-panel" data-device-panel="health"><div class="device-columns"><article class="card"><h3>Health telemetry fields</h3><p>Source agent writes a local JSON report with timestamp, hostname, role, CPU, memory, root disk usage, SELinux state, boot time and OS version.</p><pre class="device-code">/var/lib/eduos/health/report.json</pre><p class="muted">The current script writes locally. Its central HTTPS/mTLS upload is a commented future integration, not an active collector.</p></article><article class="card"><h3>Update orchestration</h3><p>Source agent reads a basic maintenance-window and canary policy, checks for a local pending-update marker and simulates applying it.</p><span class="status warning">Update execution is simulated</span><ul><li>No verified signed manifest enforcement.</li><li>No image digest verification in the script.</li><li>No actual rpm-ostree upgrade or rollback execution.</li><li>Canary percentage is parsed but not used to select devices.</li></ul></article></div></section>
 <section class="device-panel" data-device-panel="readiness"><article class="card"><h3>Deployment readiness checklist</h3><p>Use this as a gate before any pilot. Checking an item records only local browser demo state.</p><div class="readiness-list">${["Replace placeholder passwords, SSH keys, certificates and district endpoints","Harden enrollment: authenticated identity, TLS, CSRF, schema and rate limits","Implement unique hardware-backed machine identity and certificate issuance","Sign and verify OS images, containers and update manifests","Pin base image, packages, container digests and build tool versions","Validate Butane/Ignition output and role-specific authorization","Test upgrade, rollback, canary promotion and maintenance-window enforcement","Run air-gap transfer and USB integrity verification in a lab","Validate Raspberry Pi 5 boot, firmware, storage and thermal behavior on hardware","Complete security review, privacy review and district change approval"].map((x,i)=>`<label><input type="checkbox" data-device-check="${i}"> ${x}</label>`).join("")}</div><div class="readiness-footer"><b id="deviceReadinessCount">0 / 10 complete</b><button class="btn" type="button" id="deviceClearChecks">Clear checklist</button></div></article></section>`;
}

function visionStudioPage(){return shellHead("EDUOS VISUAL SYSTEM","Vision Studio","Explore EduOS concepts and launch the related working district-demo workspace. Demo data is synthetic; role access remains controlled by the selected workspace.")+'<section class="card" style="padding:0;overflow:hidden"><iframe id="eduosVisionFrame" title="EduOS Vision Studio" src="/eduos-vision.html" loading="lazy" style="display:block;width:100%;height:calc(100vh - 220px);min-height:720px;border:0;background:#f3f6fa"></iframe></section>'}
function initDeviceOps(){
 const panels=[...document.querySelectorAll("[data-device-panel]")],tabs=[...document.querySelectorAll("[data-device-tab]")];
 tabs.forEach(t=>t.addEventListener("click",()=>{tabs.forEach(b=>{b.classList.toggle("active",b===t);b.setAttribute("aria-selected",String(b===t))});panels.forEach(p=>p.classList.toggle("active",p.dataset.devicePanel===t.dataset.deviceTab))}));
 const demo=[{group:"student",name:"Student endpoints",count:6240,healthy:5988,warning:252},{group:"teacher",name:"Teacher endpoints",count:840,healthy:816,warning:24},{group:"edge",name:"School edge nodes",count:42,healthy:39,warning:3}];
 const filter=document.getElementById("deviceFleetFilter"),rows=document.getElementById("deviceFleetRows");
 function render(){if(!rows)return;const list=demo.filter(d=>filter.value==="all"||d.group===filter.value);rows.innerHTML=list.map(d=>`<div class="fleet-row"><div><b>${d.name}</b><small>${d.count.toLocaleString()} illustrative devices</small></div><div class="fleet-health"><b>${(d.healthy/d.count*100).toFixed(1)}%</b><small>${d.warning} attention</small></div></div>`).join("")}
 filter?.addEventListener("change",render);render();
 document.getElementById("deviceRefresh")?.addEventListener("click",()=>{render();document.getElementById("deviceRefreshStatus").textContent="Demo snapshot refreshed at "+new Date().toLocaleTimeString()+" · no device agent connected"});
 document.querySelectorAll('input[name="edgeMode"]').forEach(r=>r.addEventListener("change",()=>{const text={connected:"Connected mode: control-plane policy and approved image sources may be reachable. TLS, machine identity and registry trust still require deployment configuration.",intermittent:"Intermittent mode: local enrollment and health caches are intended to continue while WAN connectivity is unavailable; queued records require reconciliation after reconnect.",airgap:"Air-gapped mode: use pre-embedded Ignition, locally mirrored images and verified USB transfer. No external registry or control-plane access should be assumed."};document.getElementById("edgeModeDetail").textContent=text[r.value]}));
 const checks=[...document.querySelectorAll("[data-device-check]")],key="eduos_device_readiness_demo";
 try{const saved=JSON.parse(localStorage.getItem(key)||"[]");checks.forEach(c=>c.checked=saved.includes(Number(c.dataset.deviceCheck)))}catch(e){}
 function count(){const done=checks.filter(c=>c.checked).length;document.getElementById("deviceReadinessCount").textContent=done+" / 10 complete";try{localStorage.setItem(key,JSON.stringify(checks.filter(c=>c.checked).map(c=>Number(c.dataset.deviceCheck))))}catch(e){}}
 checks.forEach(c=>c.addEventListener("change",count));count();
 document.getElementById("deviceClearChecks")?.addEventListener("click",()=>{checks.forEach(c=>c.checked=false);count()});
}

/* ===== Staffing & Sections: Principal hiring (<=100) + Teacher class enrollment (<=50/section) ===== */
const STAFF_KEY="eduos_staffing_v1";
const MAX_TEACHERS=100, MAX_SECTION_PUPILS=50;
const staffingSeed={
 teachers:[
  {id:"TCH-0001",name:"Jordan Avery",subject:"Mathematics",grade:"Grade 9",schoolId:"SCH-001",hiredAt:"2026-08-18"},
  {id:"TCH-0002",name:"Priya Nair",subject:"English",grade:"Grade 10",schoolId:"SCH-001",hiredAt:"2026-08-18"},
  {id:"TCH-0003",name:"Marcus Hale",subject:"Science",grade:"Grade 9",schoolId:"SCH-002",hiredAt:"2026-08-20"}
 ],
 sections:[
  {id:"SEC-0001",name:"Algebra I · A",teacherId:"TCH-0001",schoolId:"SCH-001",grade:"Grade 9",capacity:MAX_SECTION_PUPILS,pupils:[]},
  {id:"SEC-0002",name:"English 10 · B",teacherId:"TCH-0002",schoolId:"SCH-001",grade:"Grade 10",capacity:MAX_SECTION_PUPILS,pupils:[]},
  {id:"SEC-0003",name:"Biology · A",teacherId:"TCH-0003",schoolId:"SCH-002",grade:"Grade 9",capacity:MAX_SECTION_PUPILS,pupils:[]}
 ]
};
let staffing;try{staffing=JSON.parse(localStorage.getItem(STAFF_KEY))}catch(e){staffing=null}
if(!staffing||typeof staffing!=="object")staffing=JSON.parse(JSON.stringify(staffingSeed));
if(!Array.isArray(staffing.teachers))staffing.teachers=[];
if(!Array.isArray(staffing.sections))staffing.sections=[];
staffing.sections.forEach(s=>{if(!Array.isArray(s.pupils))s.pupils=[];if(typeof s.capacity!=="number")s.capacity=MAX_SECTION_PUPILS;});
function saveStaffing(){try{localStorage.setItem(STAFF_KEY,JSON.stringify(staffing));return true}catch(e){toast("Could not save staffing locally; browser storage may be full.");return false}}
function stfUid(p){return p+"-"+Date.now().toString(36).toUpperCase()+Math.random().toString(36).slice(2,5).toUpperCase()}
function stfVal(id){const el=document.getElementById(id);return el?el.value:""}
function stfSchool(id){const s=data.schools.find(x=>x.id===id);return s?s.name:"Unassigned"}
function stfTeacher(id){return staffing.teachers.find(t=>t.id===id)||null}
function stfSection(id){return staffing.sections.find(s=>s.id===id)||null}
function stfCount(sec){return sec&&Array.isArray(sec.pupils)?sec.pupils.length:0}
function stfStatus(sec){const n=stfCount(sec),c=sec.capacity||MAX_SECTION_PUPILS;if(n>=c)return{label:"Full",cls:"attn"};if(n>=Math.ceil(c*0.8))return{label:"Filling",cls:"watch"};if(n===0)return{label:"Empty",cls:""};return{label:"Open",cls:""}}
function gradeOptions(sel){return ["Kindergarten","Grade 1","Grade 2","Grade 3","Grade 4","Grade 5","Grade 6","Grade 7","Grade 8","Grade 9","Grade 10","Grade 11","Grade 12"].map(x=>`<option ${x===sel?"selected":""}>${x}</option>`).join("")}

/* ---- actions (persona-gated, demonstration only) ---- */
function hireTeacher(){
 if(activePersona!=="principal"){toast("Only the Principal can hire teachers in this demo.");return;}
 if(staffing.teachers.length>=MAX_TEACHERS){toast("Hiring cap reached (100 teachers).");return;}
 const name=stfVal("stf-name").trim(),subject=stfVal("stf-subject").trim()||"General",grade=stfVal("stf-grade"),schoolId=stfVal("stf-school")||(data.schools[0]||{}).id;
 if(name.length<2){toast("Enter a teacher name (2+ characters).");const el=document.getElementById("stf-name");if(el)el.focus();return;}
 if(staffing.teachers.some(t=>t.name.toLowerCase()===name.toLowerCase()&&t.schoolId===schoolId)){toast("A teacher with that name already exists at this school.");return;}
 const t={id:stfUid("TCH"),name:name.slice(0,80),subject:subject.slice(0,48),grade,schoolId,hiredAt:new Date().toISOString().slice(0,10)};
 staffing.teachers.push(t);saveStaffing();
 auditWrite({action:"teacher-hired",recordType:"staff",recordId:t.id,outcome:"success",detail:"Hired "+t.name+" ("+t.subject+") at "+stfSchool(schoolId)+" — "+staffing.teachers.length+"/"+MAX_TEACHERS});flowEmit("teacher.hired",{refs:{teacher:t.id,school:schoolId},counts:{teachers:staffing.teachers.length},staffText:t.name+" ("+t.subject+") joined "+stfSchool(schoolId)+" \u00b7 "+staffing.teachers.length+"/"+MAX_TEACHERS+" teachers",publicText:"A new teacher joined the school staff."});
 toast("Hired "+t.name+" · "+staffing.teachers.length+"/"+MAX_TEACHERS+" teachers");go("staffing");
}
function removeTeacher(id){
 if(activePersona!=="principal"){toast("Only the Principal can manage staff.");return;}
 const t=stfTeacher(id);if(!t)return;
 if(staffing.sections.some(s=>s.teacherId===id&&stfCount(s)>0)){toast("Empty or reassign this teacher's sections before removing.");return;}
 staffing.sections=staffing.sections.filter(s=>s.teacherId!==id);
 staffing.teachers=staffing.teachers.filter(x=>x.id!==id);saveStaffing();
 auditWrite({action:"teacher-removed",recordType:"staff",recordId:id,outcome:"success",detail:"Removed "+t.name});flowEmit("teacher.removed",{refs:{teacher:id},counts:{teachers:staffing.teachers.length},staffText:t.name+" was removed from the staff roster"});
 toast("Removed "+t.name);go("staffing");
}
function addSection(){
 if(activePersona!=="principal"){toast("Only the Principal can create sections.");return;}
 if(!staffing.teachers.length){toast("Hire a teacher first.");return;}
 const name=stfVal("sec-name").trim(),teacherId=stfVal("sec-teacher"),grade=stfVal("sec-grade"),t=stfTeacher(teacherId);
 if(name.length<2){toast("Enter a section name.");const el=document.getElementById("sec-name");if(el)el.focus();return;}
 if(!t){toast("Choose a teacher for this section.");return;}
 const s={id:stfUid("SEC"),name:name.slice(0,60),teacherId,schoolId:t.schoolId,grade,capacity:MAX_SECTION_PUPILS,pupils:[]};
 staffing.sections.push(s);saveStaffing();
 auditWrite({action:"section-created",recordType:"section",recordId:s.id,outcome:"success",detail:"Created "+s.name+" for "+t.name});flowEmit("section.created",{refs:{section:s.id,teacher:t.id,school:s.schoolId},counts:{enrolled:0,capacity:s.capacity},staffText:s.name+" was created for "+t.name+" (capacity "+s.capacity+")"});
 toast("Created section "+s.name);go("staffing");
}
function selectEnrollSection(id){if(stfSection(id))window.__enrSection=id;go("staffing");}
function enrollPupil(){
 if(activePersona!=="teacher"){toast("Only a Teacher can enroll pupils in this demo.");return;}
 const sec=stfSection(stfVal("enr-section"));
 if(!sec){toast("Select a class section.");return;}
 const name=stfVal("enr-pupil").trim(),grade=stfVal("enr-grade");
 if(name.length<2){toast("Enter a pupil name.");const el=document.getElementById("enr-pupil");if(el)el.focus();return;}
 const cap=sec.capacity||MAX_SECTION_PUPILS;
 if(stfCount(sec)>=cap){toast("Class is full ("+cap+"/"+cap+"). Enrollment closed for "+sec.name+".");return;}
 if(sec.pupils.some(p=>p.name.toLowerCase()===name.toLowerCase())){toast("That pupil is already enrolled in "+sec.name+".");return;}
 sec.pupils.push({id:stfUid("PUP"),name:name.slice(0,80),grade:grade||sec.grade,enrolledAt:new Date().toISOString().slice(0,10)});
 saveStaffing();window.__enrSection=sec.id;
 auditWrite({action:"pupil-enrolled",recordType:"section",recordId:sec.id,outcome:"success",detail:"Enrolled "+name+" in "+sec.name+" — "+stfCount(sec)+"/"+cap});flowEmit("pupil.enrolled",{refs:{section:sec.id,teacher:sec.teacherId,school:sec.schoolId},counts:{enrolled:stfCount(sec),capacity:cap},staffText:name+" enrolled in "+sec.name+" \u00b7 "+stfCount(sec)+"/"+cap,publicText:sec.name+" class roster updated \u00b7 "+stfCount(sec)+" of "+cap+" seats filled"});if(stfCount(sec)>=cap)flowEmit("section.full",{refs:{section:sec.id,teacher:sec.teacherId,school:sec.schoolId},counts:{enrolled:cap,capacity:cap},staffText:sec.name+" is now full ("+cap+"/"+cap+")"});
 toast("Enrolled "+name+" · "+stfCount(sec)+"/"+cap+" in "+sec.name);go("staffing");
}
function unenrollPupil(sectionId,pupilId){
 if(activePersona!=="teacher"){toast("Only a Teacher can manage class enrollment.");return;}
 const sec=stfSection(sectionId);if(!sec)return;
 const before=stfCount(sec);
 sec.pupils=sec.pupils.filter(p=>p.id!==pupilId);
 if(stfCount(sec)!==before){saveStaffing();auditWrite({action:"pupil-unenrolled",recordType:"section",recordId:sec.id,outcome:"success",detail:"Removed a pupil from "+sec.name+" — "+stfCount(sec)+"/"+(sec.capacity||MAX_SECTION_PUPILS)});flowEmit("pupil.unenrolled",{refs:{section:sec.id,teacher:sec.teacherId,school:sec.schoolId},counts:{enrolled:stfCount(sec),capacity:sec.capacity||MAX_SECTION_PUPILS},staffText:"A pupil was removed from "+sec.name+" \u00b7 "+stfCount(sec)+"/"+(sec.capacity||MAX_SECTION_PUPILS)});}
 window.__enrSection=sec.id;go("staffing");toast("Updated roster for "+sec.name);
}

/* ---- renderer (persona-aware) ---- */
function stfSectionsTable(){
 return `<div class="tablewrap"><table class="table"><thead><tr><th>Section</th><th>Teacher</th><th>School</th><th>Enrollment</th></tr></thead><tbody>${staffing.sections.length?staffing.sections.map(s=>{const t=stfTeacher(s.teacherId),n=stfCount(s),c=s.capacity||MAX_SECTION_PUPILS,st=stfStatus(s);return `<tr><td><b>${esc(s.name)}</b><br><span class="muted">${esc(s.grade||"")}</span></td><td>${esc(t?t.name:"Unassigned")}</td><td>${esc(stfSchool(s.schoolId))}</td><td style="min-width:160px"><div class="cardhead" style="padding:0"><b>${n} / ${c}</b><span class="status ${st.cls}">${st.label}</span></div><div class="track"><div class="fill" style="width:${c?n/c*100:0}%"></div></div></td></tr>`}).join(""):`<tr><td colspan="4" class="empty">No sections yet.</td></tr>`}</tbody></table></div>`;
}
function staffingPage(){
 const role=activePersona;
 const totalT=staffing.teachers.length;
 const totalSeats=staffing.sections.reduce((a,s)=>a+stfCount(s),0);
 const totalCap=staffing.sections.reduce((a,s)=>a+(s.capacity||MAX_SECTION_PUPILS),0);
 const fillPct=totalCap?Math.round(totalSeats/totalCap*100):0;
 const note=`<div class="persona-note"><b>Demonstration staffing &amp; sections:</b> hiring, sections and enrollment are stored in this browser only. Switching personas does not authenticate anyone or grant real permissions. Caps (100 teachers; 50 pupils per class) are demonstration guardrails, not a security boundary.</div>`;

 if(role==="principal"){
  const atCap=totalT>=MAX_TEACHERS;
  return shellHead("People &amp; Students","Staffing &amp; sections","Hire teachers (up to 100) and organize class sections. Each section updates as pupils are enrolled.")+note
  +`<div class="grid kpis">${kpi("Teachers hired",totalT+" / "+MAX_TEACHERS,atCap?"Hiring cap reached":(MAX_TEACHERS-totalT)+" slots remaining","♟",atCap?"warn":"good")}${kpi("Class sections",staffing.sections.length,"Across "+new Set(staffing.sections.map(s=>s.schoolId)).size+" schools","▦")}${kpi("Seats filled",totalSeats+" / "+totalCap,fillPct+"% of capacity","☷")}${kpi("Open seats",Math.max(totalCap-totalSeats,0),"Across all sections","＋","good")}</div>`
  +`<div class="grid cols"><section class="card"><div class="cardhead"><h3>Hire a teacher</h3><small>${totalT}/${MAX_TEACHERS}</small></div>`
   +(atCap?`<div class="notice"><span class="nicon">⚑</span><div><strong>Hiring cap reached</strong><small>Remove a teacher to hire another (maximum 100).</small></div></div>`
     :`<label>Full name</label><input id="stf-name" maxlength="80" placeholder="e.g. Alex Morgan" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Subject</label><input id="stf-subject" maxlength="48" placeholder="e.g. Mathematics" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><div class="grid" style="grid-template-columns:1fr 1fr;gap:10px"><div><label>Grade band</label><select id="stf-grade" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${gradeOptions("Grade 9")}</select></div><div><label>School</label><select id="stf-school" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${data.schools.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></div></div><button class="btn primary" style="margin-top:12px" data-on-click="hireTeacher()">Hire teacher</button>`)
   +`</section><section class="card"><div class="cardhead"><h3>Create a class section</h3><small>Capacity 50</small></div>`
   +(totalT?`<label>Section name</label><input id="sec-name" maxlength="60" placeholder="e.g. Algebra I · C" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Teacher</label><select id="sec-teacher" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${staffing.teachers.map(t=>`<option value="${t.id}">${esc(t.name)} · ${esc(t.subject)} · ${esc(stfSchool(t.schoolId))}</option>`).join("")}</select><label>Grade band</label><select id="sec-grade" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${gradeOptions("Grade 9")}</select><button class="btn primary" style="margin-top:12px" data-on-click="addSection()">Create section</button>`:`<div class="notice"><span class="nicon">♟</span><div><strong>Hire a teacher first</strong><small>Every section is taught by a hired teacher.</small></div></div>`)
   +`</section></div>`
   +`<section class="card" style="margin-top:14px"><div class="cardhead"><h3>Teachers</h3><small>${totalT} hired</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Teacher</th><th>Subject</th><th>School</th><th>Sections</th><th>Enrolled</th><th>Hired</th><th></th></tr></thead><tbody>${staffing.teachers.length?staffing.teachers.map(t=>{const secs=staffing.sections.filter(s=>s.teacherId===t.id),enr=secs.reduce((a,s)=>a+stfCount(s),0);return `<tr><td><b>${esc(t.name)}</b></td><td>${esc(t.subject)}</td><td>${esc(stfSchool(t.schoolId))}</td><td>${secs.length}</td><td>${enr}</td><td>${esc(t.hiredAt)}</td><td><button class="btn" data-on-click="removeTeacher('${t.id}')">Remove</button></td></tr>`}).join(""):`<tr><td colspan="7" class="empty">No teachers hired yet.</td></tr>`}</tbody></table></div></section>`
   +`<section class="card" style="margin-top:14px"><div class="cardhead"><h3>Sections — live enrollment</h3><small>Updates as pupils are enrolled</small></div>${stfSectionsTable()}</section>`;
 }

 if(role==="teacher"){
  if(!staffing.sections.length)return shellHead("Teaching &amp; learning","Class enrollment","Enroll pupils into your class sections (up to 50 each).")+note+`<div class="notice"><span class="nicon">♟</span><div><strong>No sections yet</strong><small>Ask your Principal to create a class section, then enroll pupils here.</small></div></div>`;
  const selId=window.__enrSection&&stfSection(window.__enrSection)?window.__enrSection:staffing.sections[0].id;
  const sec=stfSection(selId),n=stfCount(sec),c=sec.capacity||MAX_SECTION_PUPILS,full=n>=c,st=stfStatus(sec);
  const mySeats=staffing.sections.reduce((a,s)=>a+stfCount(s),0),myCap=staffing.sections.reduce((a,s)=>a+(s.capacity||MAX_SECTION_PUPILS),0);
  return shellHead("Teaching &amp; learning","Class enrollment","Enroll pupils into a class section. Each section is capped at 50 and updates live.")+note
  +`<div class="grid kpis">${kpi("My sections",staffing.sections.length,"Available to manage","▦")}${kpi("Selected class",esc(sec.name),n+" / "+c+" enrolled","☷",full?"warn":"good")}${kpi("Seats left",Math.max(c-n,0),full?"Class is full":"Open for enrollment","＋",full?"warn":"good")}${kpi("All my seats",mySeats+" / "+myCap,"Across every section","▤")}</div>`
  +`<div class="grid cols"><section class="card"><div class="cardhead"><h3>Enroll a pupil</h3><small>${n}/${c}</small></div><label>Class section</label><select id="enr-section" data-on-change="selectEnrollSection(this.value)" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${staffing.sections.map(s=>`<option value="${s.id}" ${s.id===selId?"selected":""}>${esc(s.name)} — ${stfCount(s)}/${s.capacity||MAX_SECTION_PUPILS}</option>`).join("")}</select><div class="track" style="margin:12px 0"><div class="fill" style="width:${c?n/c*100:0}%"></div></div>`
   +(full?`<div class="notice"><span class="nicon">⚑</span><div><strong>Class full (${c} / ${c})</strong><small>Enrollment is closed for ${esc(sec.name)}. Remove a pupil or choose another section.</small></div></div>`
     :`<label>Pupil name</label><input id="enr-pupil" maxlength="80" placeholder="e.g. Sam Rivera" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><label>Grade</label><select id="enr-grade" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">${gradeOptions(sec.grade)}</select><button class="btn primary" style="margin-top:12px" data-on-click="enrollPupil()">Enroll pupil (${n}/${c})</button>`)
   +`</section><section class="card"><div class="cardhead"><h3>${esc(sec.name)} roster</h3><span class="status ${st.cls}">${st.label} · ${n}/${c}</span></div>${sec.pupils.length?`<div class="tablewrap"><table class="table"><thead><tr><th>#</th><th>Pupil</th><th>Grade</th><th>Enrolled</th><th></th></tr></thead><tbody>${sec.pupils.map((p,i)=>`<tr><td>${i+1}</td><td><b>${esc(p.name)}</b></td><td>${esc(p.grade||"")}</td><td>${esc(p.enrolledAt)}</td><td><button class="btn" data-on-click="unenrollPupil('${sec.id}','${p.id}')">Remove</button></td></tr>`).join("")}</tbody></table></div>`:`<p class="muted">No pupils enrolled yet. Add up to ${c}.</p>`}</section></div>`
   +`<section class="card" style="margin-top:14px"><div class="cardhead"><h3>All sections — live enrollment</h3><small>Counts update as you enroll</small></div>${stfSectionsTable()}</section>`;
 }

 return shellHead("People &amp; Students","Staffing &amp; sections oversight","District view of hiring and class enrollment. Read-only in this persona.")+note
 +`<div class="grid kpis">${kpi("Teachers",totalT+" / "+MAX_TEACHERS,"District hiring","♟")}${kpi("Sections",staffing.sections.length,"Class sections","▦")}${kpi("Seats filled",totalSeats+" / "+totalCap,fillPct+"% utilization","☷")}${kpi("Full sections",staffing.sections.filter(s=>stfCount(s)>=(s.capacity||MAX_SECTION_PUPILS)).length,"At 50/50","⚑",staffing.sections.some(s=>stfCount(s)>=(s.capacity||MAX_SECTION_PUPILS))?"warn":"good")}</div>`
 +`<section class="card"><div class="cardhead"><h3>Sections — live enrollment</h3><small>Updates as teachers enroll</small></div>${stfSectionsTable()}</section>`
 +`<section class="card" style="margin-top:14px"><div class="cardhead"><h3>Teaching staff</h3><small>${totalT} hired</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Teacher</th><th>Subject</th><th>School</th><th>Sections</th><th>Enrolled</th></tr></thead><tbody>${staffing.teachers.length?staffing.teachers.map(t=>{const secs=staffing.sections.filter(s=>s.teacherId===t.id);return `<tr><td><b>${esc(t.name)}</b></td><td>${esc(t.subject)}</td><td>${esc(stfSchool(t.schoolId))}</td><td>${secs.length}</td><td>${secs.reduce((a,s)=>a+stfCount(s),0)}</td></tr>`}).join(""):`<tr><td colspan="5" class="empty">No teachers yet.</td></tr>`}</tbody></table></div></section>`;
}
/* ===== end Staffing & Sections ===== */
/* ===== Cross-profile flow: event bus, profile/page transitions, webhook bridge =====
   Layers: workspace action -> flowEmit() -> this browser's event log (+ other open
   tabs via BroadcastChannel/storage) -> EduOSApi.publishFlowEvent() when signed in
   -> POST /api/flow-events -> flow_events table -> signed outbound webhooks.
   Demonstration only in local mode: persona switching is not authentication. */
const FLOW_KEY="eduos_flow_events_v1",FLOW_SEEN_KEY="eduos_flow_seen_v1";
const FLOW_STAFF=["superintendent","principal","teacher"];
const FLOW_TYPES={
 "teacher.hired":{audience:["superintendent","teacher"],icon:"♟",label:"Teacher hired"},
 "teacher.removed":{audience:["superintendent"],icon:"♟",label:"Teacher removed"},
 "section.created":{audience:["superintendent","teacher"],icon:"▦",label:"Class section created"},
 "pupil.enrolled":{audience:["principal","superintendent","parent","pupil"],icon:"＋",label:"Pupil enrolled"},
 "pupil.unenrolled":{audience:["principal","superintendent"],icon:"−",label:"Pupil removed from class"},
 "section.full":{audience:["principal","superintendent"],icon:"⚑",label:"Class section full"},
 "assignment.created":{audience:["pupil","parent","principal"],icon:"✎",label:"Assignment published"},
 "attendance.recorded":{audience:["parent","principal"],icon:"◷",label:"Attendance recorded"}
};
function flowRead(key,fallback){try{const v=JSON.parse(localStorage.getItem(key));return v===null||v===undefined?fallback:v}catch(e){return fallback}}
function flowClean(list){return (Array.isArray(list)?list:[]).filter(e=>e&&typeof e==="object"&&typeof e.id==="string"&&typeof e.type==="string"&&Object.prototype.hasOwnProperty.call(FLOW_TYPES,e.type)&&Array.isArray(e.audience)&&typeof e.at==="string"&&typeof e.actor==="string").slice(-200)}
let flowEvents=flowClean(flowRead(FLOW_KEY,[]));
let flowSeen=flowRead(FLOW_SEEN_KEY,{});if(!flowSeen||typeof flowSeen!=="object"||Array.isArray(flowSeen))flowSeen={};
const flowChannel=(typeof BroadcastChannel==="function")?new BroadcastChannel("eduos-flow"):null;
function flowReduced(){return !!(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)}
function flowSave(){try{localStorage.setItem(FLOW_KEY,JSON.stringify(flowEvents));localStorage.setItem(FLOW_SEEN_KEY,JSON.stringify(flowSeen))}catch(e){}}
function flowFor(role){return flowEvents.filter(e=>e.audience.includes(role)||e.actor===role)}
function flowUnread(role){const seen=typeof flowSeen[role]==="string"?flowSeen[role]:"";return flowEvents.filter(e=>e.audience.includes(role)&&e.actor!==role&&e.at>seen).length}
function flowMarkSeen(role){flowSeen[role||activePersona]=new Date().toISOString();flowSave();flowDecorateNav()}
function flowTime(iso){const d=(Date.now()-Date.parse(iso))/1000;if(!Number.isFinite(d))return "";if(d<60)return "just now";if(d<3600)return Math.floor(d/60)+" min ago";if(d<86400)return Math.floor(d/3600)+" h ago";return String(iso).slice(0,10)}

/* Raise an event from the active workspace and carry it through every layer. */
function flowEmit(type,info){
 if(!Object.prototype.hasOwnProperty.call(FLOW_TYPES,type))return null;
 const def=FLOW_TYPES[type];info=info||{};
 const e={id:"FLW-"+Date.now().toString(36).toUpperCase()+Math.random().toString(36).slice(2,5).toUpperCase(),type,at:new Date().toISOString(),actor:activePersona,audience:[...def.audience],refs:info.refs||{},counts:info.counts||{},staffText:String(info.staffText||def.label).slice(0,200),publicText:String(info.publicText||def.label).slice(0,200),server:"local"};
 flowEvents.push(e);flowEvents=flowEvents.slice(-200);flowSave();
 if(flowChannel){try{flowChannel.postMessage({kind:"flow-event",id:e.id})}catch(err){}}
 flowDecorateNav();updateWorkflowBell();flowPulse(e.audience);
 const api=window.EduOSApi;
 // Server leg: only when a real signed-in account matches the workspace that acted.
 if(api&&api.actor&&api.actor.role===activePersona&&typeof api.publishFlowEvent==="function"){
  api.publishFlowEvent({type,refs:e.refs,counts:e.counts}).then(()=>{e.server="recorded";flowSave()}).catch(err=>{e.server="not-recorded";flowSave();console.warn("Flow event stayed local:",err.message)});
 }
 return e;
}

/* Unread badges on the other profiles' workspace switches. */
function flowDecorateNav(){
 document.querySelectorAll("#nav [data-role-switch]").forEach(btn=>{
  const old=btn.querySelector(".flow-badge");if(old)old.remove();
  const n=flowUnread(btn.dataset.roleSwitch);if(!n)return;
  const b=document.createElement("span");b.className="flow-badge";b.textContent=n>9?"9+":String(n);
  b.setAttribute("aria-label",n+" new cross-profile update"+(n===1?"":"s"));
  btn.insertBefore(b,btn.querySelector(".role-chevron"));
 });
}
function flowPulse(audience){
 if(flowReduced())return;
 const hit=el=>{if(!el)return;el.classList.remove("flow-pulse");void el.offsetWidth;el.classList.add("flow-pulse")};
 document.querySelectorAll("#nav [data-role-switch]").forEach(btn=>{if(audience.includes(btn.dataset.roleSwitch))hit(btn)});
 hit(document.getElementById("workflowBell"));
}
/* Profile handoff ribbon shown when the active workspace changes. */
function flowHandoff(prev,next){
 window.__flowPersonaSwitch=true;
 const a=roleMenus[prev],b=roleMenus[next];if(!a||!b||!document.body)return;
 const old=document.getElementById("flowRibbon");if(old)old.remove();
 const r=document.createElement("div"),n=flowUnread(next);
 r.id="flowRibbon";r.className="flow-ribbon";r.setAttribute("role","status");
 r.innerHTML=`<span class="flow-chip">${esc(a.initials)}</span><span aria-hidden="true">→</span><span class="flow-chip on">${esc(b.initials)}</span><span>${esc(b.label)}${n?" · "+n+" new update"+(n===1?"":"s"):""}</span>`;
 document.body.appendChild(r);setTimeout(()=>{if(r.isConnected)r.remove()},2000);
}
/* Runs after every successful navigation: enter transition + activity feed. */
function flowAfterRender(p,content){
 const cls=window.__flowPersonaSwitch?"flow-persona-in":"flow-page-in";window.__flowPersonaSwitch=false;
 content.classList.remove("flow-page-in","flow-persona-in");
 if(!flowReduced()){void content.offsetWidth;content.classList.add(cls)}
 if(p==="home"||p==="staffing"){
  content.insertAdjacentHTML("beforeend",flowFeedCard(activePersona));
  if(p==="staffing"&&activePersona==="superintendent"){content.insertAdjacentHTML("beforeend",flowWebhookCard());flowWebhooksLoad()}
  flowServerFeedLoad();
  flowMarkSeen(activePersona);
 }
}
function flowFeedCard(role){
 const seen=typeof flowSeen[role]==="string"?flowSeen[role]:"",staff=FLOW_STAFF.includes(role),rows=flowFor(role).slice(-8).reverse();
 const hint={superintendent:"Hiring and class enrollment from the Principal and Teacher workspaces appear here.",principal:"Hire a teacher or create a section in Staffing & Sections to notify the Superintendent and Teacher workspaces.",teacher:"Enroll a pupil in Staffing & Sections to notify the Principal, Superintendent and family workspaces.",parent:"Class roster updates from your learner's teachers appear here.",pupil:"Class roster updates from your teachers appear here."}[role]||"";
 const item=e=>{const def=FLOW_TYPES[e.type],mine=e.actor===role,isNew=!mine&&e.at>seen,from=roleMenus[e.actor];
  return `<div class="flow-item ${isNew?"new":""}"><span class="flow-ico" aria-hidden="true">${def.icon}</span><div class="flow-body"><b>${esc(def.label)}</b>${isNew?'<span class="flow-new">New</span>':""}<div class="sub">${esc(staff?e.staffText:e.publicText)}</div><div class="flow-route"><span class="flow-chip" title="${esc(from?from.label:"Workspace")}">${esc(from?from.initials:"?")}</span><span aria-hidden="true">→</span>${e.audience.filter(r=>roleMenus[r]).map(r=>`<span class="flow-chip ${r===role?"on":""}" title="${esc(roleMenus[r].label)}">${esc(roleMenus[r].initials)}</span>`).join("")}<span class="muted">${esc(flowTime(e.at))}${e.server==="recorded"?" · recorded on server":""}</span></div></div></div>`};
 return `<section class="card flow-card" id="flowFeed" style="margin-top:14px" aria-label="Cross-profile activity"><div class="cardhead"><h3>Cross-profile activity</h3><small>${rows.length?rows.length+" recent":"Nothing yet"}</small></div>${rows.length?rows.map(item).join(""):`<p class="muted">${esc(hint)}</p>`}<div id="flowServerFeed"></div><p class="sub" style="margin-top:10px">Demo flow: events are kept in this browser and shared with other open tabs. Signed-in accounts also record them on the server, which can notify registered webhooks.</p></section>`;
}
async function flowServerFeedLoad(){
 const box=document.getElementById("flowServerFeed"),api=window.EduOSApi;
 if(!box||!api||!api.actor||typeof api.flowEvents!=="function")return;
 try{
  const rows=((await api.flowEvents()).data||[]).slice(0,6);if(!rows.length||!box.isConnected)return;
  box.innerHTML=`<div class="cardhead" style="margin-top:12px"><h3 style="font-size:13px">Recorded on the server</h3><small>Signed-in account</small></div>`+rows.map(r=>{const def=Object.prototype.hasOwnProperty.call(FLOW_TYPES,r.type)?FLOW_TYPES[r.type]:{icon:"•",label:"Update"},c=r.counts||{};
   return `<div class="flow-item"><span class="flow-ico" aria-hidden="true">${def.icon}</span><div class="flow-body"><b>${esc(def.label)}</b><div class="sub">${Number.isInteger(c.enrolled)&&Number.isInteger(c.capacity)?esc(c.enrolled+" of "+c.capacity+" seats filled · "):""}from the ${esc(String(r.actorRole||"staff"))} workspace · ${esc(flowTime(String(r.occurredAt)))}</div></div></div>`}).join("");
 }catch(err){console.warn("Server flow feed unavailable:",err.message)}
}

/* Webhook destinations (superintendent). Management needs a signed-in account. */
function flowWebhookCard(){
 const last=flowEvents[flowEvents.length-1];
 const sample=JSON.stringify({id:"<event uuid>",type:last?last.type:"pupil.enrolled",occurredAt:last?last.at:new Date().toISOString(),source:"client-reported",actorRole:last?last.actor:"teacher",audience:last?last.audience:FLOW_TYPES["pupil.enrolled"].audience,districtId:"<district uuid>",refs:last?last.refs:{section:"SEC-0001"},counts:last?last.counts:{enrolled:13,capacity:50}},null,1);
 return `<section class="card" id="flowWebhooks" style="margin-top:14px"><div class="cardhead"><h3>Webhooks</h3><small>Signed outbound events</small></div><div id="flowWebhookBody"><p class="sub">Webhooks are sent by the EduOS server when a signed-in account raises a flow event. Sign in with a superintendent account to register destinations. In local demo mode nothing leaves this browser.</p></div><details style="margin-top:10px"><summary>Payload and signature format</summary><pre class="flow-pre">${esc(sample)}</pre><p class="sub">Each delivery carries <code>X-EduOS-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex HMAC-SHA256(secret, t + "." + body)&gt;</code>. Payloads contain event types, opaque references and counters only — never names.</p></details></section>`;
}
const flowIsUuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
async function flowWebhooksLoad(){
 const box=document.getElementById("flowWebhookBody"),api=window.EduOSApi;
 if(!box||!api||!api.actor||api.actor.role!=="superintendent"||typeof api.webhooks!=="function")return;
 try{
  const res=await api.webhooks();if(!box.isConnected)return;
  const hooks=(res.data||[]).filter(h=>flowIsUuid(h.id)),types=(res.eventTypes||[]).filter(t=>typeof t==="string");
  const list=hooks.length?`<div class="tablewrap"><table class="table"><thead><tr><th>Destination</th><th>Events</th><th>Status</th><th>Last delivery</th><th></th></tr></thead><tbody>${hooks.map(h=>`<tr><td style="word-break:break-all"><b>${esc(String(h.url))}</b></td><td>${esc((h.eventTypes||[]).join(", "))}</td><td><span class="status ${h.status==="active"?"":"attn"}">${esc(String(h.status))}</span></td><td>${esc(h.lastOutcome?String(h.lastOutcome):"—")}</td><td>${h.status==="active"?`<button class="btn" data-on-click="flowWebhookTest('${h.id}')">Send test</button> <button class="btn" data-on-click="flowWebhookDisable('${h.id}')">Disable</button>`:""}</td></tr>`).join("")}</tbody></table></div>`:`<p class="muted">No webhook destinations registered.</p>`;
  const form=res.enabled?`<div class="grid" style="grid-template-columns:2fr 1fr auto;gap:10px;align-items:end;margin-top:12px"><div><label>HTTPS destination URL</label><input id="flow-hook-url" type="url" maxlength="2048" placeholder="https://example.org/eduos/events" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"></div><div><label>Events</label><select id="flow-hook-events" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px"><option value="*">All events</option>${types.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join("")}</select></div><button class="btn primary" data-on-click="flowWebhookCreate()">Add webhook</button></div><div id="flow-hook-result" aria-live="polite"></div>`:`<div class="notice" style="margin-top:10px"><span class="nicon">⚑</span><div><strong>Webhooks are not configured on this server</strong><small>An administrator must set WEBHOOK_SIGNING_KEY before destinations can be added.</small></div></div>`;
  box.innerHTML=list+form;
 }catch(err){if(box.isConnected)box.innerHTML=`<p class="sub">${esc(err.message||"Webhook destinations could not be loaded.")}</p>`}
}
async function flowWebhookCreate(){
 const api=window.EduOSApi,url=(document.getElementById("flow-hook-url")||{}).value||"",ev=(document.getElementById("flow-hook-events")||{}).value||"*";
 if(!api||typeof api.createWebhook!=="function")return;
 if(!/^https:\/\//i.test(url.trim())){toast("Enter an https:// destination URL.");return}
 try{
  const res=await api.createWebhook({url:url.trim(),eventTypes:[ev]});
  await flowWebhooksLoad();
  const out=document.getElementById("flow-hook-result");
  if(out){out.innerHTML=`<div class="notice" style="margin-top:10px"><span class="nicon">✓</span><div><strong>Webhook added. Copy the signing secret now — it is shown only once.</strong><small><code id="flow-hook-secret"></code></small></div></div>`;const code=document.getElementById("flow-hook-secret");if(code)code.textContent=String(res.secret||"")}
  toast("Webhook destination added");
 }catch(err){toast(err.message==="webhook_url_not_allowed"?"That destination is not allowed. Use a public https:// address.":(err.message||"Webhook could not be added."))}
}
async function flowWebhookDisable(id){
 const api=window.EduOSApi;if(!flowIsUuid(id)||!api||typeof api.disableWebhook!=="function")return;
 try{await api.disableWebhook(id);toast("Webhook disabled");flowWebhooksLoad()}catch(err){toast(err.message||"Webhook could not be disabled.")}
}
async function flowWebhookTest(id){
 const api=window.EduOSApi;if(!flowIsUuid(id)||!api||typeof api.testWebhook!=="function")return;
 try{const res=await api.testWebhook(id);toast(res.outcome==="delivered"?"Test delivered (HTTP "+res.statusCode+")":"Test not delivered: "+String(res.outcome).replace(/_/g," "));flowWebhooksLoad()}catch(err){toast(err.message||"Test could not be sent.")}
}

/* Keep every open tab in step: another profile's tab sees the change live. */
function stfReload(){
 try{const v=JSON.parse(localStorage.getItem(STAFF_KEY));if(v&&Array.isArray(v.teachers)&&Array.isArray(v.sections)){v.sections.forEach(s=>{if(!Array.isArray(s.pupils))s.pupils=[];if(typeof s.capacity!=="number")s.capacity=MAX_SECTION_PUPILS});staffing=v;return true}}catch(e){}
 return false;
}
function flowSync(){
 const before=flowEvents.length?flowEvents[flowEvents.length-1].id:"";
 flowEvents=flowClean(flowRead(FLOW_KEY,[]));
 const seen=flowRead(FLOW_SEEN_KEY,{});if(seen&&typeof seen==="object"&&!Array.isArray(seen))flowSeen=seen;
 stfReload();flowDecorateNav();updateWorkflowBell();
 const latest=flowEvents[flowEvents.length-1];
 if(!latest||latest.id===before)return;
 flowPulse(FLOW_TYPES[latest.type].audience);
 const host=document.getElementById("content"),focus=document.activeElement;
 const typing=!!(host&&focus&&host.contains(focus)&&/^(INPUT|TEXTAREA|SELECT)$/.test(focus.tagName));
 if((current==="staffing"||current==="home")&&!typing)go(current);
 else if(latest.audience.includes(activePersona))toast(FLOW_TYPES[latest.type].label+" · update from another workspace");
}
if(flowChannel)flowChannel.onmessage=ev=>{if(ev&&ev.data&&ev.data.kind==="flow-event")flowSync()};
window.addEventListener("storage",ev=>{if(ev.key===FLOW_KEY||ev.key===STAFF_KEY)flowSync()});
/* ===== end Cross-profile flow ===== */



// EduOS 32.0.52 — arrival, transportation and classroom handoff.
// Browser-local demonstration workflow. Production must move every transition
// behind authenticated server endpoints and a tenant-scoped, append-only audit.
const ARRIVAL_KEY="eduos_arrival_handoff_demo_v2";
const arrivalSeed=[
 {studentId:"STU-1001",method:"Bus",bus:"Bus 12",route:"North Route",teacher:"Ms. Rivera",room:"7A"},
 {studentId:"STU-1002",method:"Car Rider",bus:"",route:"",teacher:"Mr. Chen",room:"5B"},
 {studentId:"STU-1003",method:"Bus",bus:"Bus 4",route:"West Route",teacher:"Ms. Davis",room:"10C"}
];
function loadArrival(){
 try{const v=JSON.parse(localStorage.getItem(ARRIVAL_KEY)||"null");if(v&&v.day===new Date().toLocaleDateString("en-CA")&&Array.isArray(v.rows))return v;}
 catch(e){}
 return {day:new Date().toLocaleDateString("en-CA"),rows:arrivalSeed.map(x=>({...x,status:"Expected",checkedInAt:"",checkedInBy:"",handoffAt:"",handedOffBy:"",attendance:"Pending",attendanceAt:""})),log:[]};
}
let arrivalState=loadArrival();
function saveArrival(){try{localStorage.setItem(ARRIVAL_KEY,JSON.stringify(arrivalState));return true}catch(e){toast("Arrival workflow could not be saved in this browser.");return false}}
function arrivalStudent(row){return learning.students.find(x=>x.id===row.studentId)||{id:row.studentId,name:row.studentId,grade:"",school:""}}
function arrivalLog(row,action,actor){arrivalState.log.unshift({at:new Date().toISOString(),studentId:row.studentId,action,actor});arrivalState.log=arrivalState.log.slice(0,100);saveArrival()}
function assignArrivalTeacher(studentId,teacher,room){
 if(!["principal","superintendent"].includes(activePersona)){toast("Teacher assignment is a principal workflow.");return}
 const row=arrivalState.rows.find(x=>x.studentId===studentId);if(!row)return;
 row.teacher=teacher.trim();row.room=room.trim();arrivalLog(row,"Teacher assignment updated",activePersona);toast("Teacher and classroom assignment saved.");
}
function arrivalCheckIn(studentId,method){
 if(activePersona!=="busdriver"&&activePersona!=="principal"){toast("Check-in is available to the transportation role and principal workspace.");return}
 const row=arrivalState.rows.find(x=>x.studentId===studentId);if(!row)return;
 if(row.status!=="Expected"){toast("This learner is already checked in.");return}
 if(row.method!==method){toast("The selected arrival method does not match the roster.");return}
 row.status="Arrived";row.checkedInAt=new Date().toISOString();row.checkedInBy=activePersona;
 arrivalLog(row,method+" arrival check-in",activePersona);toast("Arrival recorded. Awaiting classroom handoff.");
}
function arrivalHandoff(studentId){
 if(activePersona!=="busdriver"){toast("Only the bus-driver workspace can record a bus handoff.");return}
 const row=arrivalState.rows.find(x=>x.studentId===studentId);if(!row||row.method!=="Bus"||row.status!=="Arrived"){toast("Bus handoff requires a checked-in bus rider.");return}
 row.status="Handed off";row.handoffAt=new Date().toISOString();row.handedOffBy=activePersona;
 arrivalLog(row,"Bus-to-school staff handoff",activePersona);toast("Handoff recorded for "+row.teacher+".");
}
function teacherFirstAttendance(studentId,status){
 if(activePersona!=="teacher"){toast("First attendance is recorded from the teacher workspace.");return}
 const row=arrivalState.rows.find(x=>x.studentId===studentId);if(!row)return;
 if(row.status!=="Handed off"&&row.status!=="Arrived"){toast("Record arrival and handoff before first attendance.");return}
 row.attendance=status;row.attendanceAt=new Date().toISOString();row.status="Attendance recorded";
 arrivalLog(row,"First attendance: "+status,activePersona);toast("First attendance saved.");
}
function arrivalHandoffPage(){
 const role=activePersona,rows=arrivalState.rows.map(r=>({...r,student:arrivalStudent(r)}));
 const counts={expected:rows.filter(r=>r.status==="Expected").length,arrived:rows.filter(r=>["Arrived","Handed off","Attendance recorded"].includes(r.status)).length,attendance:rows.filter(r=>r.attendance!=="Pending").length};
 const head=shellHead("Arrival & transportation","Morning arrival and classroom handoff","Principal assigns classroom ownership · transportation checks learners in · bus driver hands learners to school staff · teacher records first attendance.");
 const table=rows.map(r=>{
  const principal=["principal","superintendent"].includes(role),driver=role==="busdriver",teacher=role==="teacher";
  return `<tr><td><b>${esc(r.student.name)}</b><small>${esc(r.student.grade||"")}</small></td><td>${esc(r.method)}</td><td>${esc(r.bus||"Car rider")}</td><td>${principal?`<select aria-label="Teacher for ${esc(r.student.name)}" data-on-change="assignArrivalTeacher('${esc(r.studentId)}',this.value,'${esc(r.room)}')"><option value="">Assign teacher</option>${["Ms. Rivera","Mr. Chen","Ms. Davis","Ms. Patel"].map(t=>`<option ${r.teacher===t?"selected":""}>${t}</option>`).join("")}</select>`:esc(r.teacher||"Unassigned")}<small>${esc(r.room||"Room unassigned")}</small></td><td><span class="status ${r.status==="Expected"?"watch":r.status==="Attendance recorded"?"good":""}">${esc(r.status)}</span></td><td>${esc(r.attendance)}</td><td>${driver&&r.status==="Expected"?`<button class="btn primary" data-on-click="arrivalCheckIn('${esc(r.studentId)}','Bus')">Bus check-in</button>`:""}${principal&&r.status==="Expected"&&r.method==="Car Rider"?`<button class="btn primary" data-on-click="arrivalCheckIn('${esc(r.studentId)}','Car Rider')">Car check-in</button>`:""}${driver&&r.method==="Bus"&&r.status==="Arrived"?`<button class="btn primary" data-on-click="arrivalHandoff('${esc(r.studentId)}')">Hand off to school</button>`:""}${teacher&&(r.status==="Handed off"||r.status==="Arrived")?`<button class="btn primary" data-on-click="teacherFirstAttendance('${esc(r.studentId)}','Present')">Present</button><button class="btn" data-on-click="teacherFirstAttendance('${esc(r.studentId)}','Absent')">Absent</button>`:""}${!((driver&&r.status==="Expected")||(principal&&r.status==="Expected"&&r.method==="Car Rider")||(driver&&r.method==="Bus"&&r.status==="Arrived")||(teacher&&(r.status==="Handed off"||r.status==="Arrived")))?`<small>—</small>`:""}</td></tr>`;
 }).join("");
 const log=arrivalState.log.slice(0,8).map(x=>`<tr><td>${esc(new Date(x.at).toLocaleTimeString())}</td><td>${esc(arrivalStudent({studentId:x.studentId}).name)}</td><td>${esc(x.action)}</td><td>${esc(x.actor)}</td></tr>`).join("");
 const roleNote=role==="principal"?"Assign each learner to a teacher and room. Car-rider check-in is recorded at the school arrival point.":role==="busdriver"?"Check each bus rider onto the route manifest, then record a direct handoff to the assigned school teacher or staff member.":role==="teacher"?"After a learner is handed off or checked in, take the first classroom attendance of the day.": "Review the shared morning arrival and attendance status.";
 return head+`<div class="notice" role="status" style="margin:12px 0;border-left:4px solid #b45309;background:#fff7ed"><span class="nicon">!</span><div><strong>DEMO ONLY — NOT AN AUTHORITATIVE STUDENT RECORD</strong><small>This arrival workflow is stored only in this browser. It is not connected to the district roster, transportation manifest, staff identity, attendance database, emergency roll call, or student-release controls. Never use it to make supervision, custody, attendance, or transportation decisions. Server-backed verification is not enabled in this release.</small></div></div><div class="grid kpis">${kpi("Expected",counts.expected,"Not yet checked in","◷")}${kpi("Arrived / handed off",counts.arrived,"Transportation arrivals","⇢")}${kpi("First attendance",counts.attendance,"Teacher attendance recorded","✓")}</div><section class="card"><div class="cardhead"><h3>${role==="principal"?"Principal arrival assignments":role==="busdriver"?"Bus route manifest":role==="teacher"?"Teacher first attendance":"Morning arrival register"}</h3><small>${esc(arrivalState.day)}</small></div><p>${esc(roleNote)}</p><div class="table-wrap"><table><thead><tr><th>Learner</th><th>Arrival</th><th>Route / vehicle</th><th>Assigned teacher</th><th>Arrival status</th><th>First attendance</th><th>Action</th></tr></thead><tbody>${table}</tbody></table></div></section><section class="card"><div class="cardhead"><h3>Morning handoff activity</h3><small>Most recent local events</small></div><div class="table-wrap"><table><thead><tr><th>Time</th><th>Learner</th><th>Event</th><th>Workspace</th></tr></thead><tbody>${log||'<tr><td colspan="4">No arrival events recorded yet.</td></tr>'}</tbody></table></div><div class="notice"><span class="nicon">i</span><div><strong>Demo data boundary</strong><small>All rows and events shown here are synthetic or browser-local. Persona selection is a presentation control, not authentication or authorization. Production use requires authenticated role-scoped APIs, approved roster data, verified staff handoff, durable audit records, and district-approved student release procedures.</small></div></div></section>`;
}

const renderers={deviceops:deviceOpsPage,visionstudio:visionStudioPage,familymessages:familyMessagesPage,parentportal:parentPortalPage,campus:campusExplorerPage,home:roleHomePage,audit:auditPage,permissions:permissionsPage,capabilities:capabilitiesPage,accessrequests:accessRequestsPage,records:recordExplorerPage,student360:student360,mywork:myWorkPage,staffing:staffingPage,learning:learningPage,studentcase:studentCasePage,services:studentServices,overview,planner,infrastructure,buildspec,costs,proposal,map:districtMap,schools,schooldetail,enrollment,attendance,arrival:arrivalHandoffPage,academics,operations,departments,board,agents,command,reports};

// Phase 24: explicit demo policy + append-only-in-this-browser audit trail.
// This is a workflow guardrail, NOT a security boundary: persona switching and
// browser storage are user-controlled. Production requires server-side identity,
// authorization, tenant scoping, protected audit storage and independent review.
const AUDIT_KEY="eduos_phase24_audit";
let auditEvents=[];
try{const saved=JSON.parse(localStorage.getItem(AUDIT_KEY)||"[]");if(Array.isArray(saved))auditEvents=saved.slice(-2000)}catch(e){auditEvents=[]}
let pendingAuditAction=null;
const actionPolicy={
 "learning-create":{roles:["teacher","principal","superintendent"],verb:"create",type:"assignment"},
 "learning-submit":{roles:["pupil"],verb:"submit",type:"assignment",own:true},
 "learning-grade":{roles:["teacher","principal","superintendent"],verb:"grade",type:"assignment"},
 "attendance-record":{roles:["teacher","principal","superintendent"],verb:"create",type:"attendance"},
 "attendance-ack":{roles:["parent"],verb:"acknowledge",type:"attendance",own:true},
 "attendance-intervene":{roles:["principal","superintendent"],verb:"update",type:"attendance"},
 "attendance-export":{roles:["teacher","principal","superintendent"],verb:"export",type:"attendance"},
 "case-select-student":{roles:["teacher","principal","superintendent"],verb:"read",type:"student"},
 "case-create":{roles:["teacher","principal","superintendent"],verb:"create",type:"case"},
 "case-followup":{roles:["teacher","principal","superintendent"],verb:"update",type:"case"},
 "case-contact":{roles:["teacher","principal","superintendent"],verb:"update",type:"case"},
 "case-update":{roles:["principal","superintendent"],verb:"update",type:"case"},
 "case-export":{roles:["principal","superintendent"],verb:"export",type:"case"},
 "services-edit":{roles:["principal","superintendent"],verb:"update",type:"case"},
 "services-export":{roles:["principal","superintendent"],verb:"export",type:"case"}
};
function permissionsPage(){
 if(!["superintendent","principal"].includes(activePersona))
  return shellHead("Governance","Permissions matrix unavailable","This demo role is not permitted to view the district policy matrix.")+
   '<section class="card"><p class="muted">Access denied. Policy review is limited to district superintendent and school principal personas in this demonstration.</p></section>';
 const roles=["superintendent","principal","teacher","parent","pupil"];
 const rlabel={superintendent:"Supt.",principal:"Principal",teacher:"Teacher",parent:"Parent",pupil:"Pupil"};
 const byType={};Object.entries(actionPolicy).forEach(([act,p])=>{(byType[p.type]=byType[p.type]||[]).push([act,p])});
 const sections=Object.keys(byType).map(type=>{
  const body=byType[type].map(([act,p])=>"<tr><td><b>"+esc(p.verb)+"</b> <span class=\"muted\">"+esc(act)+"</span>"+(p.own?' <span class="status watch">own learner only</span>':"")+"</td>"+
   roles.map(r=>"<td style=\"text-align:center"+(r===activePersona?";background:#eef4fb":"")+"\">"+(p.roles.includes(r)?"✓":"<span class=\"muted\">·</span>")+"</td>").join("")+"</tr>").join("");
  return "<section class=\"card\"><div class=\"cardhead\"><h3>"+esc(type.charAt(0).toUpperCase()+type.slice(1))+" actions</h3><small>"+byType[type].length+"</small></div><div class=\"tablewrap\"><table class=\"table\"><thead><tr><th>Action</th>"+roles.map(r=>"<th style=\"text-align:center"+(r===activePersona?";background:#eef4fb":"")+"\">"+rlabel[r]+"</th>").join("")+"</tr></thead><tbody>"+body+"</tbody></table></div></section>";
 }).join("");
 const total=Object.keys(actionPolicy).length;
 return shellHead("Governance & accountability","Permissions matrix","Every delegated action and the personas permitted to perform it. Checks run at the action boundary before any local save; denials are written to the audit log.",'<button class="btn" data-act="permissions-export">Export CSV</button>')+
  '<div class="persona-note"><b>How to read this:</b> ✓ means the persona may trigger the action in this demonstration (your current role’s column is highlighted). “own learner only” means the action is additionally scoped to that persona’s own learner. This is a workflow guardrail, not a security boundary.</div>'+
  '<div class="grid kpis">'+kpi("Policy actions",total,"Guarded at the action boundary","▤")+kpi("Action types",Object.keys(byType).length,"Assignment, attendance, case, export","▦")+kpi("Your role",personaConfig[activePersona].label,"Highlighted column below","♙")+'</div>'+
  sections;
}
function exportPermissions(){
 if(!["superintendent","principal"].includes(activePersona)){auditWrite({action:"permissions-export",recordType:"policy",outcome:"denied",detail:"Insufficient role"});toast("Access denied");return}
 const roles=["superintendent","principal","teacher","parent","pupil"];
 const rows=[["action","verb","type","own_scope",...roles],...Object.entries(actionPolicy).map(([act,p])=>[act,p.verb,p.type,p.own?"own":"",...roles.map(r=>p.roles.includes(r)?"yes":"no")])];
 const csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n");
 const blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download="eduos-permissions-matrix.csv";a.click();URL.revokeObjectURL(url);
 auditWrite({action:"permissions-export",recordType:"policy",outcome:"exported",detail:"Permissions matrix CSV downloaded"});
 toast("Permissions matrix exported");
}
let auditFilters={actor:"",outcome:"",type:""};
function filteredAudit(){return auditEvents.filter(e=>(!auditFilters.actor||e.actor===auditFilters.actor)&&(!auditFilters.outcome||e.outcome===auditFilters.outcome)&&(!auditFilters.type||e.recordType===auditFilters.type));}
function roleLabelsFor(action){const p=actionPolicy[action];return p?p.roles.map(r=>personaConfig[r]?personaConfig[r].label:r):[];}
function explainDenial(action,studentId=""){const p=actionPolicy[action];if(!p)return "No policy rule is defined for this action in the demo.";if(!p.roles.includes(activePersona)){const who=roleLabelsFor(action);return "Your role ("+personaConfig[activePersona].label+") can’t "+p.verb+" this "+p.type+" record. Allowed: "+(who.length?who.join(", "):"no role in this demo")+".";}if(p.own&&studentId&&studentId!==(learningStudent()?.id))return "This "+p.verb+" action is limited to your own learner record.";return "This action isn’t permitted in the current context.";}
function capabilitiesPage(){
 const entries=Object.entries(actionPolicy);
 const effHas=([a,p])=>p.roles.includes(activePersona)||hasActiveGrant(activePersona,a);
 const can=entries.filter(effHas);
 const byType={};entries.forEach(([a,p])=>{(byType[p.type]=byType[p.type]||[]).push([a,p])});
 const sections=Object.keys(byType).map(type=>{
  const grp=byType[type];const nCan=grp.filter(effHas).length;
  const body=grp.map(([a,p])=>{
   const role=p.roles.includes(activePersona);
   const grant=!role&&hasActiveGrant(activePersona,a);
   const pend=!role&&!grant&&pendingRequest(activePersona,a);
   const ok=role||grant;
   const status=role?'<span class="status">✓ allowed</span>':grant?'<span class="status watch">✓ granted</span>':pend?'<span class="status">request pending</span>':'<span class="status attn">· not allowed</span>';
   let notes;
   if(role)notes=p.own?"Limited to your own learner record.":"Permitted for your role.";
   else if(grant)notes="Granted by leadership for this demo until revoked.";
   else if(pend)notes="Awaiting a leadership decision.";
   else notes=esc(explainDenial(a))+' <button class="btn" data-act="access-request" data-req-action="'+esc(a)+'">Request access</button>';
   return "<tr><td>"+status+"</td><td><b>"+esc(p.verb)+"</b> <span class=\"muted\">"+esc(a)+"</span>"+(ok&&p.own?' <span class="status watch">own learner only</span>':"")+"</td><td class=\"muted\">"+notes+"</td></tr>";
  }).join("");
  return "<section class=\"card\"><div class=\"cardhead\"><h3>"+esc(type.charAt(0).toUpperCase()+type.slice(1))+" actions</h3><small>"+nCan+" of "+grp.length+"</small></div><div class=\"tablewrap\"><table class=\"table\"><thead><tr><th>Status</th><th>Action</th><th>Notes</th></tr></thead><tbody>"+body+"</tbody></table></div></section>";
 }).join("");
 const grantsN=entries.filter(([a,p])=>!p.roles.includes(activePersona)&&hasActiveGrant(activePersona,a)).length;
 return shellHead("Your access","What I can do","A plain-language view of the delegated actions your current persona may perform in this demonstration, and why others are blocked. Request access on any blocked action to send it to leadership for approval.")+
  '<div class="persona-note"><b>Note:</b> this reflects workflow permissions in the demo only — switching persona is not authentication, and this is not a security boundary.</div>'+
  '<div class="grid kpis">'+kpi("You can perform",can.length+" of "+entries.length,"Including "+grantsN+" granted","☑")+kpi("Your role",personaConfig[activePersona].label,"Current simulated persona","♙")+kpi("Blocked",(entries.length-can.length)+" actions","Request access below","!")+'</div>'+
  sections;
}
const ACCESS_KEY="eduos_phase27_access";
let accessRequests=[];
try{const s=JSON.parse(localStorage.getItem(ACCESS_KEY)||"[]");if(Array.isArray(s))accessRequests=s}catch(e){accessRequests=[]}
function saveAccess(){try{localStorage.setItem(ACCESS_KEY,JSON.stringify(accessRequests))}catch(e){console.warn("Access persistence unavailable",e)}}
function hasActiveGrant(persona,action){return accessRequests.some(r=>r.requester===persona&&r.action===action&&r.status==="approved");}
function pendingRequest(persona,action){return accessRequests.find(r=>r.requester===persona&&r.action===action&&r.status==="pending");}
function openAccessRequest(action){
 const p=actionPolicy[action];if(!p){toast("Unknown action");return}
 const existing=accessRequests.find(r=>r.requester===activePersona&&r.action===action&&(r.status==="pending"||r.status==="approved"));
 if(existing){toast("A request for this action is already "+existing.status);return}
 document.getElementById("modal").innerHTML='<h2>Request access</h2><p>Ask district leadership to grant <b>'+esc(p.verb)+'</b> access for <span class="muted">'+esc(action)+'</span> in this demonstration. The request and any decision are written to the audit log.</p><label>Reason / justification</label><textarea id="access-reason" rows="3" placeholder="Why is this access needed?" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px;font:inherit"></textarea><div class="modalfoot"><button class="btn" data-act="access-cancel">Cancel</button><button class="btn primary" data-act="access-submit" data-req-action="'+esc(action)+'">Submit request</button></div>';
 document.getElementById("modalback").classList.add("show");
}
function submitAccessRequest(action){
 const p=actionPolicy[action];if(!p)return;
 const reason=(document.getElementById("access-reason")?.value||"").trim();
 if(!reason){toast("Add a short reason for the request");return}
 accessRequests.push({id:"REQ-"+Date.now()+"-"+Math.random().toString(36).slice(2,6),requester:activePersona,action,reason,status:"pending",createdAt:new Date().toISOString(),decidedBy:"",decidedAt:""});
 saveAccess();
 auditWrite({action:"access-request",recordType:"policy",recordId:action,outcome:"requested",detail:personaConfig[activePersona].label+" requested "+p.verb+" access: "+reason});
 closeModal();toast("Access request submitted for leadership review");if(current==="capabilities")go("capabilities");
}
function decideAccess(id,decision){
 if(!["superintendent","principal"].includes(activePersona)){toast("Only leadership can decide access requests");return}
 const r=accessRequests.find(x=>x.id===id);if(!r){toast("Request not found");return}
 const p=actionPolicy[r.action]||{verb:"act"};
 r.status=decision;r.decidedBy=activePersona;r.decidedAt=new Date().toISOString();saveAccess();
 const outcome=decision==="approved"?"approved":decision==="revoked"?"revoked":"rejected";
 auditWrite({action:"access-"+decision,recordType:"policy",recordId:r.action,outcome,detail:personaConfig[activePersona].label+" "+decision+" "+(personaConfig[r.requester]?personaConfig[r.requester].label:r.requester)+"’s "+p.verb+" request"});
 go("accessrequests");toast("Request "+decision);
}
function accessReqRow(r,buttons){
 const p=actionPolicy[r.action]||{verb:"",type:""};
 return "<tr><td>"+esc(personaConfig[r.requester]?personaConfig[r.requester].label:r.requester)+"</td><td><b>"+esc(p.verb)+"</b> <span class=\"muted\">"+esc(r.action)+"</span></td><td class=\"muted\">"+esc(r.reason||"")+"</td><td class=\"muted\">"+esc((r.createdAt||"").slice(0,16).replace("T"," "))+"</td><td>"+buttons+"</td></tr>";
}
function accessRequestsPage(){
 if(!["superintendent","principal"].includes(activePersona))
  return shellHead("Governance","Access requests unavailable","This demo role is not permitted to review access requests.")+
   '<section class="card"><p class="muted">Access denied. Request review is limited to district superintendent and school principal personas in this demonstration.</p></section>';
 const pending=accessRequests.filter(r=>r.status==="pending");
 const approved=accessRequests.filter(r=>r.status==="approved");
 const decided=accessRequests.filter(r=>r.status==="denied"||r.status==="revoked");
 const tbl=(rows,head)=>'<div class="tablewrap"><table class="table"><thead><tr><th>Requester</th><th>Action</th><th>Reason</th><th>Requested</th><th>'+head+'</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
 const pendRows=pending.length?pending.map(r=>accessReqRow(r,'<button class="btn primary" data-act="access-approve" data-req-id="'+r.id+'">Approve</button> <button class="btn" data-act="access-deny" data-req-id="'+r.id+'">Deny</button>')).join(""):'<tr><td colspan="5">No pending requests.</td></tr>';
 const apprRows=approved.length?approved.map(r=>accessReqRow(r,'<span class="status">granted</span> <button class="btn" data-act="access-revoke" data-req-id="'+r.id+'">Revoke</button>')).join(""):'<tr><td colspan="5">No active grants.</td></tr>';
 const decRows=decided.length?decided.map(r=>accessReqRow(r,'<span class="status '+(r.status==="denied"?"attn":"watch")+'">'+esc(r.status)+'</span>')).join(""):'<tr><td colspan="5">No decided requests yet.</td></tr>';
 return shellHead("Governance & accountability","Access requests","Review and decide persona access requests. Approving creates a demo grant the policy honors at the action boundary; every decision is written to the audit log.")+
  '<div class="persona-note"><b>Demonstration grants:</b> an approved request lets that persona perform the action in this browser only, until revoked. This models a delegation workflow; it is not a production authorization system.</div>'+
  '<div class="grid kpis">'+kpi("Pending",pending.length,"Awaiting your decision","◷")+kpi("Active grants",approved.length,"Approved and in effect","☑")+kpi("Decided",decided.length,"Denied or revoked","▤")+'</div>'+
  '<section class="card"><div class="cardhead"><h3>Pending requests</h3><small>'+pending.length+'</small></div>'+tbl(pendRows,"Decision")+'</section>'+
  '<section class="card"><div class="cardhead"><h3>Active grants</h3><small>'+approved.length+'</small></div>'+tbl(apprRows,"Status")+'</section>'+
  '<section class="card"><div class="cardhead"><h3>History</h3><small>'+decided.length+'</small></div>'+tbl(decRows,"Status")+'</section>';
}
let selected360="STU-1001";
function ensureProfiles(){
 let changed=false;
 const defaults={
  "STU-1001":{homeroom:"7-B",enrolledOn:"2024-08-26",status:"Active",programs:["General education","Multilingual support (demo)"],guardians:[{name:"Taylor Lee",relationship:"Parent / Guardian",email:"guardian1@example.org",phone:"(555) 0100"}],mobility:[{date:"2024-08-26",event:"Enrolled",detail:"Initial district enrollment (demo)"}],documents:[{date:"2024-08-26",name:"Enrollment form",type:"Enrollment"},{date:"2026-10-31",name:"Fall report card",type:"Academic"}]},
  "STU-1002":{homeroom:"5-A",enrolledOn:"2023-08-28",status:"Active",programs:["General education"],guardians:[{name:"Jamie Brooks",relationship:"Parent / Guardian",email:"guardian2@example.org",phone:"(555) 0101"}],mobility:[{date:"2023-08-28",event:"Enrolled",detail:"Initial district enrollment (demo)"},{date:"2025-01-14",event:"Transfer in",detail:"Transferred from Oak Valley Elementary (demo)"}],documents:[{date:"2023-08-28",name:"Enrollment form",type:"Enrollment"}]},
  "STU-1003":{homeroom:"10-C",enrolledOn:"2022-08-29",status:"Active",programs:["General education","Career & technical (demo)"],guardians:[{name:"Riley Patel",relationship:"Parent / Guardian",email:"guardian3@example.org",phone:"(555) 0102"}],mobility:[{date:"2022-08-29",event:"Enrolled",detail:"Initial district enrollment (demo)"}],documents:[{date:"2022-08-29",name:"Enrollment form",type:"Enrollment"},{date:"2026-10-31",name:"Fall report card",type:"Academic"}]}
 };
 learning.students.forEach(s=>{
  if(!learning.studentProfiles[s.id]){
   learning.studentProfiles[s.id]=defaults[s.id]||{homeroom:"—",enrolledOn:"2024-08-26",status:"Active",programs:["General education"],guardians:[{name:"Guardian (demo)",relationship:"Parent / Guardian",email:"guardian@example.org",phone:"(555) 0000"}],mobility:[{date:"2024-08-26",event:"Enrolled",detail:"Initial district enrollment (demo)"}],documents:[]};
   changed=true;
  }
 });
 if(changed){try{saveLearning()}catch(e){}}
}
function s360Access(role){
 if(role==="superintendent"||role==="principal")return {scope:"any",guardianContacts:true,caseInternal:true,sections:["demographics","guardians","attendance","academics","interventions","communications","documents","mobility","timeline"]};
 if(role==="teacher")return {scope:"any",guardianContacts:false,caseInternal:true,sections:["demographics","guardians","attendance","academics","interventions","communications","mobility","timeline"]};
 if(role==="parent")return {scope:"own",guardianContacts:true,caseInternal:false,sections:["demographics","guardians","attendance","academics","interventions","communications","documents","mobility","timeline"]};
 return {scope:"own",guardianContacts:false,caseInternal:false,sections:["demographics","attendance","academics","timeline"]};
}
function student360(){
 ensureProfiles();
 const role=activePersona,acc=s360Access(role);
 let sid=acc.scope==="own"?learningStudent().id:selected360;
 let st=learning.students.find(s=>s.id===sid)||learning.students[0];
 if(!st)return shellHead("People & Students","Student 360","No learner records are available in this demo.");
 sid=st.id;
 const prof=learning.studentProfiles[sid]||{};
 const att=learning.attendanceEvents.filter(e=>e.studentId===sid).sort((a,b)=>b.date.localeCompare(a.date));
 const asg=learning.assignments.filter(a=>a.submissions&&a.submissions[sid]).map(a=>({a,sub:a.submissions[sid]}));
 const cases=(learning.studentCases||[]).filter(c=>c.studentId===sid);
 const msgs=learning.messages.filter(m=>m.studentId===sid);
 const scls=v=>v==="Absent"?"attn":v==="Tardy"?"watch":"";
 const has=k=>acc.sections.includes(k);
 const picker=acc.scope==="any"
  ? `<select id="s360-student" class="persona-select" style="max-width:260px">${learning.students.map(s=>`<option value="${s.id}" ${s.id===sid?"selected":""}>${esc(s.name)} · ${esc(s.grade)}</option>`).join("")}</select>`
  : `<span class="pill">Your own learner record</span>`;
 const gradedCount=asg.filter(x=>x.sub.score!==null&&x.sub.score!==undefined).length;
 const absences=att.filter(e=>e.status==="Absent").length;
 const openCases=cases.filter(c=>c.status!=="Closed").length;
 const visible=acc.sections.filter(s=>s!=="timeline").map(s=>({demographics:"Demographics",guardians:"Guardians",attendance:"Attendance",arrival:"Arrival & Transportation Handoff",academics:"Academics",interventions:"Interventions",communications:"Communications",documents:"Documents",mobility:"Enrollment history"}[s])).filter(Boolean);
 const parts=[];
 // Demographics
 if(has("demographics"))parts.push(`<section class="card"><div class="cardhead"><h3>Enrollment & demographics</h3><small>${esc(sid)}</small></div><div class="grid sectiongrid"><div><small class="muted">Grade</small><div><b>${esc(st.grade)}</b></div></div><div><small class="muted">School</small><div><b>${esc(st.school)}</b></div></div><div><small class="muted">Homeroom</small><div><b>${esc(prof.homeroom||"—")}</b></div></div><div><small class="muted">Enrolled</small><div><b>${esc(prof.enrolledOn||"—")}</b></div></div><div><small class="muted">Status</small><div><b>${esc(prof.status||"Active")}</b></div></div><div><small class="muted">Programs</small><div><b>${(prof.programs||[]).map(esc).join(", ")||"—"}</b></div></div></div></section>`);
 // Guardians
 if(has("guardians")){
  const g=(prof.guardians||[]).map(x=>`<tr><td><b>${esc(x.name)}</b></td><td>${esc(x.relationship)}</td>${acc.guardianContacts?`<td>${esc(x.email||"—")}</td><td>${esc(x.phone||"—")}</td>`:`<td colspan="2" class="muted">Contact details restricted for this role</td>`}</tr>`).join("")||`<tr><td colspan="4" class="muted">No guardian records.</td></tr>`;
  parts.push(`<section class="card"><div class="cardhead"><h3>Guardians & relationships</h3><small>${(prof.guardians||[]).length}</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Name</th><th>Relationship</th><th>Email</th><th>Phone</th></tr></thead><tbody>${g}</tbody></table></div></section>`);
 }
 // Attendance
 if(has("attendance")){
  const rows=att.slice(0,8).map(e=>`<tr><td>${esc(e.date)}</td><td><span class="status ${scls(e.status)}">${esc(e.status)}</span></td><td>${esc(e.reason||"—")}</td><td>${e.parentAcknowledged?"Acknowledged":"Pending"}</td><td>${esc(e.intervention||"None")}</td></tr>`).join("")||`<tr><td colspan="5" class="muted">No attendance events.</td></tr>`;
  parts.push(`<section class="card"><div class="cardhead"><h3>Attendance history</h3><button class="btn" data-act="workflow-open" data-page="attendance">Open attendance →</button></div><div class="tablewrap"><table class="table"><thead><tr><th>Date</th><th>Status</th><th>Reason</th><th>Family ack.</th><th>Intervention</th></tr></thead><tbody>${rows}</tbody></table></div>${att.length>8?`<p class="sub">Showing 8 of ${att.length} events.</p>`:""}</section>`);
 }
 // Academics
 if(has("academics")){
  const rows=asg.map(x=>`<tr><td><b>${esc(x.a.title)}</b></td><td>${esc(x.a.course)}</td><td>${x.sub.score===null||x.sub.score===undefined?'<span class="status watch">Awaiting review</span>':x.sub.score+" / 100"}</td><td class="muted">${esc(x.sub.feedback||"—")}</td></tr>`).join("")||`<tr><td colspan="4" class="muted">No submitted work yet.</td></tr>`;
  parts.push(`<section class="card"><div class="cardhead"><h3>Assignments & grades</h3><button class="btn" data-act="workflow-open" data-page="learning">Open learning →</button></div><div class="tablewrap"><table class="table"><thead><tr><th>Assignment</th><th>Course</th><th>Grade</th><th>Feedback</th></tr></thead><tbody>${rows}</tbody></table></div></section>`);
 }
 // Interventions & support
 if(has("interventions")){
  let body;
  if(!cases.length)body=`<p class="muted">No intervention or support cases on record.</p>`;
  else if(acc.caseInternal)body=cases.map(c=>`<div style="border-top:1px solid var(--line);padding:12px 0"><div class="cardhead"><div><b>${esc(c.title)}</b><div class="sub">${esc(c.category)} · ${esc(c.priority)} · ${esc(c.escalation||"Level 0")}</div></div><span class="status ${c.status==="Closed"?"":"watch"}">${esc(c.status)}</span></div><p class="sub">${esc(c.plan)}</p><div class="muted" style="font-size:11px">Owner: ${esc(c.owner||"—")} · Opened ${esc(c.openedAt)} · Review ${esc(c.dueDate||"—")} · ${(c.followups||[]).length} follow-up(s) · ${(c.contacts||[]).length} contact(s)</div></div>`).join("");
  else body=cases.map(c=>`<div style="border-top:1px solid var(--line);padding:12px 0"><div class="cardhead"><div><b>${esc(c.title)}</b><div class="sub">${esc(c.category)}</div></div><span class="status ${c.status==="Closed"?"":"watch"}">${esc(c.status)}</span></div><p class="sub">${esc(c.plan)}</p><div class="muted" style="font-size:11px">A support plan is in place. Staff coordination notes are not shown in the family/learner view.</div></div>`).join("");
  parts.push(`<section class="card"><div class="cardhead"><h3>Interventions & support</h3><small>${openCases} open</small></div>${body}</section>`);
 }
 // Communications
 if(has("communications")){
  const m=msgs.map(x=>`<div class="notice"><span class="nicon">✉</span><div><strong>${esc(x.kind)}</strong><small>${esc(x.text)} · ${esc(x.createdAt)}</small></div></div>`).join("");
  const contacts=acc.caseInternal?cases.flatMap(c=>(c.contacts||[]).map(ct=>`<div class="notice"><span class="nicon">☎</span><div><strong>Case contact · ${esc(ct.method||"")}</strong><small>${esc(ct.outcome||"")} ${esc(ct.note||"")} · ${esc(ct.date||"")}</small></div></div>`)).join(""):"";
  parts.push(`<section class="card"><div class="cardhead"><h3>Communications</h3><small>${msgs.length}</small></div>${(m+contacts)||'<p class="muted">No communications on record.</p>'}</section>`);
 }
 // Documents
 if(has("documents")){
  const d=(prof.documents||[]).map(x=>`<tr><td><b>${esc(x.name)}</b></td><td>${esc(x.type)}</td><td>${esc(x.date)}</td></tr>`).join("")||`<tr><td colspan="3" class="muted">No documents on record.</td></tr>`;
  parts.push(`<section class="card"><div class="cardhead"><h3>Documents</h3><small>${(prof.documents||[]).length}</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Document</th><th>Type</th><th>Date</th></tr></thead><tbody>${d}</tbody></table></div><p class="sub">Document contents are not stored in this demonstration — only a register of record names.</p></section>`);
 }
 // Mobility / enrollment history
 if(has("mobility")){
  const mb=(prof.mobility||[]).map(x=>`<tr><td>${esc(x.date)}</td><td><b>${esc(x.event)}</b></td><td class="muted">${esc(x.detail)}</td></tr>`).join("")||`<tr><td colspan="3" class="muted">No enrollment events.</td></tr>`;
  parts.push(`<section class="card"><div class="cardhead"><h3>Enrollment & mobility history</h3><small>${(prof.mobility||[]).length}</small></div><div class="tablewrap"><table class="table"><thead><tr><th>Date</th><th>Event</th><th>Detail</th></tr></thead><tbody>${mb}</tbody></table></div></section>`);
 }
 // Timeline (synthesized from the real records)
 if(has("timeline")){
  const tl=[];
  att.forEach(e=>tl.push({date:e.date,icon:"◷",label:e.status+" attendance",detail:(e.reason||"No reason noted")+(e.notes?" · "+e.notes:"")}));
  asg.forEach(x=>{if(x.sub.score!==null&&x.sub.score!==undefined)tl.push({date:x.a.due||x.a.createdAt,icon:"✓",label:"Graded: "+x.a.title,detail:x.sub.score+"/100"+(x.sub.feedback?" · "+x.sub.feedback:"")});else tl.push({date:x.a.createdAt||x.a.due,icon:"✎",label:"Submitted: "+x.a.title,detail:x.a.course});});
  if(has("interventions"))cases.forEach(c=>{tl.push({date:c.openedAt,icon:"⚑",label:"Case opened: "+c.title,detail:c.category+" · "+c.status});if(acc.caseInternal)(c.followups||[]).forEach(f=>tl.push({date:f.date,icon:"▦",label:"Case follow-up",detail:f.note||""}));});
  msgs.forEach(m=>tl.push({date:m.createdAt,icon:"✉",label:m.kind,detail:m.text}));
  tl.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  const items=tl.map(x=>`<div class="notice"><span class="nicon">${x.icon}</span><div><strong>${esc(x.label)}</strong><small>${esc(x.detail)} · ${esc(x.date)}</small></div></div>`).join("")||'<p class="muted">No recorded events.</p>';
  parts.push(`<section class="card"><div class="cardhead"><h3>Record timeline</h3><small>${tl.length} events</small></div>${items}</section>`);
 }
 const banner=`<div class="persona-note"><b>Authorized view — ${esc(personaConfig[role].label)}:</b> you are seeing ${visible.length} of this learner’s record sections${acc.scope==="own"?" for your own learner only":""}. Other personas see different authorized views of the same underlying record. ${acc.guardianContacts?"":"Guardian contact details and "}${acc.caseInternal?"":"internal case notes are "}${(!acc.guardianContacts||!acc.caseInternal)?"restricted for this role.":"All sections are available to this role."}</div>`;
 const kpi4=has("interventions")?kpi("Open cases",openCases,"Interventions & support","⚑",openCases?"warn":"good"):kpi("Record sections",visible.length,"Authorized for your view","▤");
 const kpis=`<div class="grid kpis">${kpi("Learner",esc(st.name),esc(st.grade)+" · "+esc(st.school),"♙")}${kpi("Attendance",esc(st.attendance)+"%",absences+" absence event(s)","◷",st.attendance>=93?"good":"warn")}${kpi("Graded work",gradedCount+" / "+asg.length,"Submitted assignments","✓")}${kpi4}</div>`;
 return shellHead("People & Students","Student 360 — "+esc(st.name),"One authorized record per learner, assembled from the shared demonstration data. Every persona sees a different authorized view of the same underlying record.",picker)+banner+kpis+parts.join("");
}
function auditWrite(event){
 const item={id:"AUD-"+Date.now()+"-"+Math.random().toString(36).slice(2,7),timestamp:new Date().toISOString(),
  actor:activePersona,action:event.action||"unknown",recordType:event.recordType||"system",
  recordId:event.recordId||"",outcome:event.outcome||"attempt",detail:event.detail||""};
 auditEvents.push(item);auditEvents=auditEvents.slice(-2000);
 try{localStorage.setItem(AUDIT_KEY,JSON.stringify(auditEvents))}catch(e){console.warn("Audit persistence unavailable",e)}
}
function policyCheck(action, recordId="", studentId=""){
 const p=actionPolicy[action];
 if(!p){auditWrite({action,recordType:"system",recordId,outcome:"denied",detail:"No policy rule defined"});return false}
 const roleAllowed=p.roles.includes(activePersona);
 const granted=!roleAllowed&&hasActiveGrant(activePersona,action);
 const ownAllowed=!p.own||!studentId||studentId===learningStudent()?.id;
 const allowed=(roleAllowed||granted)&&ownAllowed;
 if(!allowed)auditWrite({action,recordType:p.type,recordId,outcome:"denied",detail:explainDenial(action,studentId)});
 else if(granted)auditWrite({action,recordType:p.type,recordId,outcome:"granted",detail:"Performed under an approved access grant"});
 return allowed;
}
function auditPage(){
 const allowed=["superintendent","principal"].includes(activePersona);
 if(!allowed)return shellHead("Governance","Audit log unavailable","This demo role is not permitted to inspect the district audit register.")+
  '<section class="card"><p class="muted">Access denied. Audit review is limited to district superintendent and school principal personas in this demonstration.</p></section>';
 const actors=[...new Set(auditEvents.map(e=>e.actor))].sort();
 const outcomes=[...new Set(auditEvents.map(e=>e.outcome))].sort();
 const types=[...new Set(auditEvents.map(e=>e.recordType))].sort();
 const opt=(list,sel)=>list.map(v=>`<option value="${esc(v)}" ${v===sel?"selected":""}>${esc(v)}</option>`).join("");
 const view=filteredAudit();
 const active=auditFilters.actor||auditFilters.outcome||auditFilters.type;
 const rows=[...view].reverse().map(e=>`<tr><td>${esc(e.timestamp)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td>${esc(e.recordType)}</td><td>${esc(e.recordId||"—")}</td><td><span class="status ${e.outcome==="denied"?"attn":e.outcome==="exported"?"watch":""}">${esc(e.outcome)}</span></td><td>${esc(e.detail)}</td></tr>`).join("");
 return shellHead("Governance & accountability","Security & Audit Log","Browser-local event history for this demo. Append-only through the app UI, but not tamper-proof or independently retained.",
 `<button class="btn" data-act="audit-export">Export CSV${active?" (filtered)":""}</button>`)+
 `<div class="persona-note"><b>Important limitation:</b> this is not a compliant or immutable audit system. A user can alter or clear browser storage, events may be lost, and reads are not comprehensively captured. Production needs server-side identity, authorization, protected append-only storage, retention controls and monitoring.</div>
 <div class="grid kpis">${kpi("Events",auditEvents.length,"Retained in this browser","▤")}${kpi("Denied actions",auditEvents.filter(e=>e.outcome==="denied").length,"Policy guardrail events","!")}${kpi("Actors",actors.length,"Simulated personas","♙")}${kpi("Retention cap","2,000","Most recent local events","◷")}</div>
 <section class="card"><div class="cardhead"><h3>Recent activity</h3><small>Showing ${view.length} of ${auditEvents.length}</small></div>
 <div class="toolbar"><select data-audit-filter="actor"><option value="">All actors</option>${opt(actors,auditFilters.actor)}</select><select data-audit-filter="outcome"><option value="">All outcomes</option>${opt(outcomes,auditFilters.outcome)}</select><select data-audit-filter="type"><option value="">All record types</option>${opt(types,auditFilters.type)}</select>${active?'<button class="btn" data-act="audit-clear-filters">Clear filters</button>':""}</div>
 <div class="tablewrap"><table class="table"><thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Record type</th><th>Record ID</th><th>Outcome</th><th>Detail</th></tr></thead><tbody>${rows||`<tr><td colspan="7">${active?"No events match the current filters.":"No events recorded yet."}</td></tr>`}</tbody></table></div></section>`;
}
function exportAudit(){
 if(!["superintendent","principal"].includes(activePersona)){auditWrite({action:"audit-export",recordType:"audit",outcome:"denied",detail:"Insufficient role"});toast("Access denied");return}
 const view=filteredAudit();
 const rows=[["timestamp","actor","action","record_type","record_id","outcome","detail"],...view.map(e=>[e.timestamp,e.actor,e.action,e.recordType,e.recordId,e.outcome,e.detail])];
 const csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n");
 const blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download="eduos-audit-demo.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
 const flt=auditFilters.actor||auditFilters.outcome||auditFilters.type;
 auditWrite({action:"audit-export",recordType:"audit",outcome:"exported",detail:"Audit CSV downloaded ("+view.length+" rows"+(flt?", filtered)":")")});
 toast("Audit CSV exported ("+view.length+" rows)");
}

const roleMenus={
 superintendent:{label:"District Superintendent",initials:"DS",icon:"◆",groups:[
  {label:"Command Center",pages:["home","visionstudio","overview","mywork","board","command","agents","reports","departments"]},
  {label:"People & Students",pages:["records","student360","enrollment","staffing"]},
  {label:"Teaching & Learning",pages:["academics","learning"]},
  {label:"Student Services",pages:["studentcase","services"]},
  {label:"Schools & Operations",pages:["campus","schools","schooldetail","map","attendance","arrival","operations","deviceops"]},
  {label:"Finance & Planning",pages:["planner","infrastructure","buildspec","costs","proposal"]},
  {label:"Governance & Security",pages:["capabilities","accessrequests","permissions","audit"]}
 ]},
 principal:{label:"School Principal",initials:"SP",icon:"⌂",groups:[
  {label:"Command Center",pages:["home","visionstudio","overview","mywork","reports","familymessages"]},
  {label:"People & Students",pages:["records","student360","enrollment","staffing"]},
  {label:"Teaching & Learning",pages:["academics","learning"]},
  {label:"Student Services",pages:["studentcase","services"]},
  {label:"Schools & Operations",pages:["campus","schools","schooldetail","attendance","arrival","operations","deviceops"]},
  {label:"Finance & Planning",pages:["infrastructure","buildspec"]},
  {label:"Governance & Security",pages:["capabilities","accessrequests","permissions","audit"]}
 ]},
 teacher:{label:"Teacher",initials:"T",icon:"✎",groups:[
  {label:"Command Center",pages:["home","visionstudio","mywork","reports","familymessages"]},
  {label:"People & Students",pages:["records","student360","staffing"]},
  {label:"Teaching & Learning",pages:["academics","learning"]},
  {label:"Student Services",pages:["studentcase","services"]},
  {label:"Schools & Operations",pages:["campus","attendance","arrival"]},
  {label:"Governance & Security",pages:["capabilities"]}
 ]},
 parent:{label:"Parent / Guardian",initials:"PG",icon:"♡",groups:[
  {label:"Command Center",pages:["home","parentportal","mywork","reports"]},
  {label:"People & Students",pages:["records","student360"]},
  {label:"Teaching & Learning",pages:["academics","learning"]},
  {label:"Student Services",pages:["studentcase"]},
  {label:"Schools & Operations",pages:["campus","schooldetail","attendance"]},
  {label:"Governance & Security",pages:["capabilities"]}
 ]},
 pupil:{label:"Pupil / Student",initials:"PS",icon:"♙",groups:[
  {label:"Command Center",pages:["home","visionstudio","mywork"]},
  {label:"People & Students",pages:["records","student360"]},
  {label:"Teaching & Learning",pages:["academics","learning"]},
  {label:"Student Services",pages:["studentcase"]},
  {label:"Schools & Operations",pages:["campus","attendance","arrival"]},
  {label:"Governance & Security",pages:["capabilities"]}
 ]},
 busdriver:{label:"Bus Driver",initials:"BD",icon:"▣",groups:[
  {label:"Transportation",pages:["home","arrival","capabilities"]}
 ]}
};
const personaConfig=Object.fromEntries(Object.entries(roleMenus).map(([id,r])=>[id,{label:r.label,initials:r.initials,pages:[...new Set(r.groups.flatMap(g=>g.pages))]}]));
let activePersona="superintendent",tourIndex=-1,navQuery="";
const tourSteps=[
 {persona:"superintendent",page:"overview",title:"District command center",body:"Start with the district-wide view. The overview brings school, enrollment, attendance and operational indicators together using the local demonstration dataset."},
 {persona:"principal",page:"schooldetail",title:"Principal view",body:"Switch to a school leader’s workspace. Review school-level information and operational context. The selected persona changes navigation only; it is not an account or permission boundary."},
 {persona:"principal",page:"studentcase",title:"Student profile and intervention cases",body:"Review the learner timeline, open a support case, assign an owner, document follow-ups and family contacts, and close a case with a closure note."},
 {persona:"teacher",page:"learning",title:"Teacher assignment desk",body:"Create assignments, review pupil submissions and return grades. These changes are saved in one shared synthetic learning record."},
 {persona:"pupil",page:"learning",title:"Pupil assignment workflow",body:"Open a published assignment, submit a response and see teacher feedback after grading. This is a local synthetic learner profile, not an authenticated student account."},
 {persona:"parent",page:"learning",title:"Family progress and notifications",body:"The family view reads the same learner record and shows submitted work, returned grades and local notifications."},
 {persona:"superintendent",page:"services",title:"Student Services Command Center",body:"Coordinate district-wide intervention cases, review owner workloads, identify overdue actions, and export a case register. Due dates and escalation are entered by staff and do not calculate student risk."},
 {persona:"superintendent",page:"planner",title:"District finder and planner",body:"Return to the district workspace to review the district profile and planning assumptions. Any sample values should be validated before operational use."},
 {persona:"superintendent",page:"infrastructure",title:"School infrastructure",body:"Review school-level device and network assumptions. These are editable planning estimates, not a verified engineering survey or procurement bill of materials."},
 {persona:"superintendent",page:"proposal",title:"Budget and superintendent proposal",body:"Finish with the cost model and proposal export. Amounts are illustrative allowances—not vendor quotes, approved budgets or funding commitments."}
];
function renderRoleNav(){
 const nav=document.getElementById("nav");if(!nav)return;
 nav.innerHTML=Object.entries(roleMenus).map(([id,role])=>{
  const active=id===activePersona;
  const groups=role.groups.map((g,i)=>`<details class="nav-branch" aria-label="${g.label}" ${active&&g.pages.includes(current)?"open":active&&i===0?"open":""}><summary>${g.label}</summary><div class="nav-branch-items">${g.pages.map(page=>`<button type="button" data-page="${page}" class="${current===page&&active?"active":""}" ${current===page&&active?"aria-current=page":""}><span class="ico">${navIcons[page]||"•"}</span><span>${pageNames[page]}</span></button>`).join("")}</div></details>`).join("");
  return `<section class="role-block ${active?"selected":""}"><button type="button" class="role-root" data-role-switch="${id}" aria-expanded="${active}" aria-current="${active?"true":"false"}"><span class="role-mark">${role.icon}</span><span class="role-name">${role.label}</span><span class="role-chevron">${active?"▾":"›"}</span></button>${active?`<div class="role-tree">${groups}</div>`:""}</section>`;
 }).join("");
 applyWorkspaceSearch();flowDecorateNav();
}
function applyWorkspaceSearch(){
 const nav=document.getElementById("nav"),empty=document.getElementById("navEmpty");if(!nav)return;
 const q=(navQuery||"").trim().toLocaleLowerCase();let matches=0;
 nav.querySelectorAll(".role-block.selected .nav-branch").forEach(branch=>{
  let branchMatches=0;
  branch.querySelectorAll(".nav-branch-items button").forEach(button=>{
   const hit=!q||button.textContent.toLocaleLowerCase().includes(q);
   button.hidden=!hit;if(hit)branchMatches++;
  });
  branch.hidden=!!q&&!branchMatches;if(q&&branchMatches)branch.open=true;matches+=branchMatches;
 });
 nav.querySelectorAll(".role-block").forEach(block=>{if(!block.classList.contains("selected"))block.hidden=!!q});
 if(empty)empty.style.display=q&&matches===0?"block":"none";
}
const navIcons={visionstudio:"✧",deviceops:"⌁",capabilities:"☑",accessrequests:"⇄",permissions:"⚑",audit:"▤",records:"▣",student360:"◉",mywork:"☷",staffing:"♟",overview:"▦",planner:"⌕",infrastructure:"▣",buildspec:"▧",costs:"$",proposal:"▤",map:"⌖",schools:"⌂",schooldetail:"▣",enrollment:"♙",attendance:"◷",academics:"▤",learning:"✎",studentcase:"♙",services:"⚑",operations:"⚙",departments:"▦",board:"▤",agents:"✧",command:"⌘",reports:"▥"};

function workspaceContext(page){
 const role=roleMenus[activePersona],group=role.groups.find(g=>g.pages.includes(page));
 const department=group?group.label:"Workspace";
 const workspace=pageNames[page]||page;
 return {role:role.label,department,workspace,label:role.label+" / "+department+" / "+workspace};
}
function updateWorkspaceChrome(page){
 const path=document.getElementById("workspacePath");
 if(path){
  const c=workspaceContext(page);
  path.innerHTML=`<span>${esc(c.role)}</span> <span aria-hidden="true">›</span> <span>${esc(c.department)}</span> <span aria-hidden="true">›</span> <strong>${esc(c.workspace)}</strong>`;
 }
 const home=document.getElementById("workspaceHome"),inbox=document.getElementById("workspaceInbox");
 if(home)home.hidden=page==="home";
 if(inbox)inbox.hidden=page==="mywork";
}

function setPersona(id){
 if(!personaConfig[id])return;
 const flowPrev=activePersona;activePersona=id;if(flowPrev!==id)flowHandoff(flowPrev,id);
 const cfg=personaConfig[id],roleLabel=document.getElementById("roleLabel"),av=document.getElementById("personaAvatar");
 if(roleLabel)roleLabel.textContent=cfg.label;if(av)av.textContent=cfg.initials;
 renderRoleNav();updateWorkflowBell();linkArtwork(document.querySelector(".ecosystem-hero"));
 const nav=document.getElementById("nav");if(nav)nav.setAttribute("aria-label",cfg.label+" navigation");
}
function go(p){
 const content=document.getElementById("content"),crumb=document.getElementById("crumb");
 try{
  if(!renderers[p]||!pageNames[p]) throw new Error("Page route not found: "+p);
  if(!personaConfig[activePersona].pages.includes(p)) throw new Error("This page is not in the selected simulated persona workspace.");
  if(p==="audit"&&!["superintendent","principal"].includes(activePersona)) throw new Error("Audit review is restricted to leadership personas in this demo.");
  if(p==="accessrequests"&&!["superintendent","principal"].includes(activePersona)) throw new Error("Access request review is restricted to leadership personas in this demo.");
  if(!content||!crumb) throw new Error("Navigation display is unavailable");
  current=p;
  document.querySelectorAll("#nav button[data-page]").forEach(b=>{const active=b.dataset.page===p;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
  crumb.textContent=pageNames[p];
  updateWorkspaceChrome(p);
  content.innerHTML=renderers[p]();flowAfterRender(p,content);
  linkArtwork(content);linkArtwork(document.querySelector(".ecosystem-hero"));
  if(p==="deviceops")initDeviceOps();
  if(p==="familymessages")familyMessagesLoad();
  if(window.EduOSApi?.actor?.role==="teacher"||window.EduOSApi?.actor?.role==="principal")ecpLoadServerPreference();
  if(p==="parentportal"&&window.EduOSApi?.actor?.role==="parent")parentPortalLoadServerData();
  updateWorkflowBell();window.scrollTo(0,0);content.focus({preventScroll:true});
 }catch(err){
  if(content) content.innerHTML="<section class='card' role='alert'><h2>That section could not open</h2><p>"+esc(err.message||"An unexpected navigation error occurred.")+"</p><p>Use the Command Center item in the left menu to return.</p></section>";
  console.error("EduOS navigation error",p,err);
 }
}
// Same-origin bridge: Vision Studio can request only known demo routes from its exact iframe.
const visionWorkflowAllowlist=new Set(["academics", "accessrequests", "agents", "attendance", "audit", "board", "campus", "capabilities", "command", "costs", "departments", "deviceops", "familymessages", "home", "infrastructure", "learning", "operations", "overview", "parentportal", "permissions", "planner", "records", "reports", "schooldetail", "schools", "services"]);
window.addEventListener("message",event=>{
 if(event.origin!==window.location.origin)return;
 const frame=document.getElementById("eduosVisionFrame");
 if(!frame||event.source!==frame.contentWindow)return;
 const msg=event.data;
 if(!msg||msg.type!=="EDUOS_OPEN_WORKFLOW"||typeof msg.page!=="string"||!visionWorkflowAllowlist.has(msg.page))return;
 if(!personaConfig[activePersona]?.pages.includes(msg.page)){toast("That workspace is not available in the selected persona. Switch to an authorized demo role first.");return;}
 go(msg.page);toast("Opened "+(pageNames[msg.page]||"EduOS workspace")+" from Vision Studio");
});
function showTourStep(){
 const step=tourSteps[tourIndex];if(!step){endTour();return}
 setPersona(step.persona);go(step.page);
 document.getElementById("tourStepLabel").textContent=`GUIDED TOUR · STEP ${tourIndex+1} OF ${tourSteps.length} · ${personaConfig[step.persona].label.toUpperCase()}`;
 document.getElementById("tourTitle").textContent=step.title;
 document.getElementById("tourBody").textContent=step.body;
 document.getElementById("tourProgress").style.width=((tourIndex+1)/tourSteps.length*100)+"%";
 document.getElementById("tourBackdrop").classList.add("show");
 const back=document.querySelector('[data-act="tour-back"]');if(back)back.disabled=tourIndex===0;
 const next=document.querySelector('[data-act="tour-next"]');if(next)next.textContent=tourIndex===tourSteps.length-1?"Finish":"Next";
}
function startTour(){tourIndex=0;showTourStep()}
function endTour(){tourIndex=-1;document.getElementById("tourBackdrop").classList.remove("show");setPersona(activePersona)}
function nextTour(){if(tourIndex<tourSteps.length-1){tourIndex++;showTourStep()}else endTour()}
function backTour(){if(tourIndex>0){tourIndex--;showTourStep()}}
window.go=go;
// Persona selection and tour controls use delegated actions; no inline event handlers.
document.getElementById("nav").addEventListener("click",e=>{const roleButton=e.target.closest("[data-role-switch]");if(!roleButton)return;const id=roleButton.dataset.roleSwitch;if(id===activePersona){go("home");return}setPersona(id);go("home");toast("Opened "+personaConfig[id].label+" workspace")});
document.addEventListener("click",e=>{
 const r=e.target.closest("[data-record-open]");
 if(r){openUnifiedRecord(r.dataset.recordOpen,r.dataset.recordId);return}
});
document.addEventListener("input",e=>{if(e.target.id==="recordSearch")filterRecordExplorer()});
document.addEventListener("change",e=>{if(e.target.id==="recordType")filterRecordExplorer();const af=e.target.closest&&e.target.closest("[data-audit-filter]");if(af){auditFilters[af.dataset.auditFilter]=af.value;go("audit")}if(e.target.id==="s360-student"){selected360=e.target.value;if(["superintendent","principal","teacher"].includes(activePersona))auditWrite({action:"student360-view",recordType:"student",recordId:selected360,outcome:"read",detail:"Opened Student 360 record"});go("student360")}});
document.addEventListener("click",e=>{const a=e.target.closest("[data-act]");if(!a)return;const act=a.dataset.act;if(act==="record-go"){closeModal();go(a.dataset.page)}else if(act==="record-close"){closeModal()}else if(act==="workflow-open"){go(a.dataset.page||"mywork")}else if(act==="tour-start")startTour();else if(act==="tour-next")nextTour();else if(act==="tour-back")backTour();else if(act==="tour-exit")endTour();else if(act==="audit-export")exportAudit();else if(act==="permissions-export")exportPermissions();else if(act==="audit-clear-filters"){auditFilters={actor:"",outcome:"",type:""};go("audit")}else if(act==="access-request")openAccessRequest(a.dataset.reqAction);else if(act==="access-submit")submitAccessRequest(a.dataset.reqAction);else if(act==="access-cancel")closeModal();else if(act==="access-approve")decideAccess(a.dataset.reqId,"approved");else if(act==="access-deny")decideAccess(a.dataset.reqId,"denied");else if(act==="access-revoke")decideAccess(a.dataset.reqId,"revoked");else if(act.startsWith("learning-")||act.startsWith("attendance-")||act.startsWith("case-")||act.startsWith("services-")){{
 const policy=actionPolicy[act]||null;
 const rid=a.dataset.assignment||a.dataset.event||a.dataset.case||"";
 const sid=a.dataset.student||((act==="attendance-ack")?learningStudent().id:"");
 if(!policyCheck(act,rid,sid)){toast(explainDenial(act,sid));return}
 pendingAuditAction={action:act,recordType:policy?.type||"system",recordId:rid};
 handleLearningAction(act,a);
 pendingAuditAction=null;
 }}});
document.addEventListener("click",e=>{const z=e.target.closest("[data-campus-zone]");if(z){updateCampusZone(z.dataset.campusZone);return}});
document.addEventListener("change",e=>{if(e.target&&e.target.id==="campusSchool"){window.campusSchoolId=e.target.value;go("campus")}});
// One delegated navigation listener, following the reference artifact's data-action pattern.
document.addEventListener("click",e=>{
 const b=e.target.closest("#content button[data-page], #nav button[data-page], .top-left-actions button[data-page]");
 // Actions with their own handler (for example My Work shortcuts) must not navigate twice.
 if(!b||b.closest("[data-act]"))return;
 e.preventDefault();
 go(b.dataset.page);
});
function openAddSchool(){document.getElementById("modal").innerHTML=`<h2>Add a demonstration school</h2><p>This creates a synthetic school record in this browser only.</p><label>School name</label><input id="newName" placeholder="Example: Harbor Point Elementary"><label>School level</label><select id="newLevel"><option>Elementary</option><option>Middle School</option><option>High School</option><option>Specialty</option><option>Early Learning</option><option>Alternative</option></select><label>Region</label><select id="newRegion"><option>North</option><option>South</option><option>East</option><option>West</option><option>Central</option></select><label>Enrollment</label><input id="newStudents" type="number" min="1" max="5000" value="450"><div class="modalfoot"><button class="btn" data-on-click="closeModal()">Cancel</button><button class="btn primary" data-on-click="addSchool()">Add school</button></div>`;document.getElementById("modalback").classList.add("show")}
function closeModal(){document.getElementById("modalback").classList.remove("show")}
function addSchool(){let name=document.getElementById("newName").value.trim(),students=Number(document.getElementById("newStudents").value);if(!name||!Number.isInteger(students)||students<1||students>5000){toast("Enter a school name and valid enrollment");return}data.schools.push({id:"SCH-"+String(Date.now()).slice(-6),name,level:document.getElementById("newLevel").value,region:document.getElementById("newRegion").value,students,attendance:95,status:"On track"});save();auditWrite({action:"school-create",recordType:"school",recordId:name,outcome:"saved",detail:"Synthetic school added"});closeModal();go(current);toast("Synthetic school added")}
function runAgent(i){let a=data.agents[i];if(!a)return;let t=new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}),r=agentBrief(i);let result=r.headline+" — "+r.detail;data.activity.unshift([t,a.name+" local analysis","Synthetic district dataset",result]);data.activity=data.activity.slice(0,20);save();go("agents");const target=document.getElementById("agentResult");if(target)target.innerHTML=`<div class="eyebrow">${esc(a.name)} · Local analysis</div><h3>${esc(r.headline)}</h3><p>${esc(r.detail)}</p><p><b>Review:</b> ${esc(r.review)}</p><p class="muted"><b>Basis:</b> ${esc(r.basis)}</p><p class="muted">No external AI inference, live telemetry, or system changes occurred.</p>`;toast(a.name+" local analysis completed")}
function exportData(){let blob=new Blob([JSON.stringify({district:"Northstar Unified District",exportedAt:new Date().toISOString(),synthetic:true,...data},null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="eduos-district-demo-data.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);toast("District demo data exported")}
function resetDemo(){if(!confirm("Reset all local demo changes to the original synthetic dataset?"))return;data=JSON.parse(JSON.stringify(seed));save();go("overview");toast("Synthetic demo data reset")}
document.addEventListener("keydown",e=>{const k=e.target&&e.target.classList&&e.target.classList.contains("kpi-go");if(k&&(e.key==="Enter"||e.key===" ")){e.preventDefault();e.target.click()}});
const workspaceSearch=document.getElementById("workspaceSearch");
if(workspaceSearch){workspaceSearch.addEventListener("input",()=>{navQuery=workspaceSearch.value;applyWorkspaceSearch()});workspaceSearch.addEventListener("keydown",e=>{if(e.key==="Escape"){workspaceSearch.value="";navQuery="";applyWorkspaceSearch()}})}
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();workspaceSearch?.focus()}});
// Pictures as links: each illustration opens the workspace it depicts. The
// target is the first related page the selected persona can open (never the
// page already showing); a picture with no such page stays a plain picture.
const ART_LINK_PAGES={
 "eduos-agent-christie.svg":["agents","capabilities"],"eduos-agent-helios.svg":["agents","capabilities"],"eduos-agent-vulcan.svg":["agents","capabilities"],"eduos-agent-aurora.svg":["agents","capabilities"],
 "eduos-five-persona-workspaces.svg":["capabilities","home"],
 "eduos-operating-model-agent-map.svg":["agents","overview","capabilities"],
 "eduos-district-learning-loop.svg":["learning","academics"],
 "eduos-governance-layers.svg":["permissions","capabilities"],
 "eduos-school-edge-stack.svg":["deviceops","infrastructure","campus"],
 "eduos-architecture-overview.png":["infrastructure","overview","capabilities"],
 "eduos-core-services-flow.png":["deviceops","records"],
 "eduos-deployment-options.png":["costs","infrastructure","capabilities"],
 "eduos-command-center-orbit.svg":["overview","home"],
 "eduos-classroom-zones.svg":["buildspec","campus"],"eduos-teacher-workstation.svg":["buildspec","campus"],"eduos-classroom-accessibility.svg":["buildspec","campus"],
 "eduos-campus-systems-cutaway.svg":["campus","buildspec"],
 "eduos-learning-evidence-flow.svg":["learning","academics"],
 "eduos-platform-layer-stack.svg":["infrastructure","capabilities"],
 "eduos-district-campus-atlas.svg":["map","schools","campus"],
 "eduos-school-floorplan-explorer.svg":["campus","buildspec"],
 "eduos-specialist-school-environments.svg":["campus","buildspec"],
 "eduos-school-building-cutaway.svg":["campus","buildspec","schooldetail"],
 "eduos-classroom-learning-scene.svg":["learning","academics"],
 "eduos-family-portal-flow.svg":["parentportal","familymessages","attendance"]
};
function artPageAllowed(p){
 if(!renderers[p]||!pageNames[p]||p===current)return false;
 if(!personaConfig[activePersona]?.pages.includes(p))return false;
 if((p==="audit"||p==="accessrequests")&&!["superintendent","principal"].includes(activePersona))return false;
 return true;
}
function artTargetFor(img){
 const file=(img.getAttribute("src")||"").split("/").pop();
 return (ART_LINK_PAGES[file]||[]).find(artPageAllowed)||null;
}
function linkArtwork(root){
 if(!root)return;
 root.querySelectorAll('img[src^="/assets/"]').forEach(img=>{
  let link=img.closest("a.art-link");
  if(!link){
   if(img.closest("a,button"))return;
   link=document.createElement("a");link.className="art-link";link.href="#content";
   link.setAttribute("data-on-click","openArtwork(this, event)");
   const hint=document.createElement("span");hint.className="art-link__hint";
   img.replaceWith(link);link.append(img,hint);
  }
  const page=artTargetFor(img),hint=link.querySelector(".art-link__hint");
  if(page){link.href="#content";link.dataset.artPage=page;hint.textContent="Open "+pageNames[page]+" →"}
  else{link.removeAttribute("href");delete link.dataset.artPage;hint.textContent=""}
 });
}
function openArtwork(link,event){
 event?.preventDefault();
 const img=link.querySelector("img"),page=img?artTargetFor(img):null;
 if(page)go(page);
}
setPersona("superintendent");
go("home");
ecpRestore();

// Named versions of handlers that used to be inline statements (CSP: no inline script).
function ecpOpenImport(){document.getElementById('ecp-import-file')?.click()}
function selectBuildSpecSchool(id){window.selectedInfraSchool=id;go('buildspec')}
function openSchoolDetail(id){currentSchool=id;go('schooldetail')}
function printPage(){window.print()}
