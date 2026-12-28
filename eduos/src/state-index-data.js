// STATE-01: the curated state index. Every link here was checked against its
// source on the date given; nothing is filled in from memory. Where a state
// has no checked link yet for a category, the index says so, and a district
// adds its own entry (with a source) in the app (db/107).
//
// Categories:
//   licensing  the state's educator license lookup and registration/renewal
//   athletics  the state high school athletic/activities association
//   agency     the state education agency and its school data (report cards,
//              assessments, graduation and accountability)
//   records    the state's rules on student record retention, transfer, privacy
//
// To add entries: put the link, the page it was confirmed on (source) and the
// date checked. Keep it to official sources (the state, its association, or a
// federal page about the state).

export const CATEGORIES = { licensing: "Educator licensing", athletics: "Athletics", agency: "Education agency & school data", records: "Student records rules" };

// 50 states and the District of Columbia.
export const JURISDICTIONS = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"],
  ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"],
  ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"],
  ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
  ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"],
  ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"],
  ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"]
];
export const STATE_NAME = Object.fromEntries(JURISDICTIONS);

// National directories that apply to every state.
export const NATIONAL = [
  { category: "athletics", title: "NFHS: the national federation of state high school associations",
    url: "https://nfhs.org/about", description: "51 member state associations (the 50 states and Washington, D.C.), one per state; find your state's association here.",
    source: "https://nfhs.org/about", checked: "2026-11-22" }
];

// State agency: the U.S. Department of Education's contact page for each
// state, which names the state education agency and related offices. Where
// the federal contact page was unavailable at review, use the state agency's
// own school-data page below.
const ed = (code, checked) => ({ category: "agency", title: `U.S. Department of Education: ${STATE_NAME[code]} contacts`,
  url: `https://www.ed.gov/about/contact-us/state-contacts/${code.toLowerCase()}`,
  description: "Names the state education agency and related state offices, with addresses and phone numbers.",
  source: `https://www.ed.gov/about/contact-us/state-contacts/${code.toLowerCase()}`, checked });

// Athletics: each state's NFHS member association and its website, as printed
// in the NFHS Handbook 2026-27 directory of member state associations. The
// District of Columbia's entry there gives no website.
const NFHS_HANDBOOK = "https://assets.nfhs.org/storyblok/f/1022696/x/54e2358c8d/2026-27-nfhs-handbook.pdf";
const assoc = (title, url) => ({ category: "athletics", title, url, description: "The state's NFHS member high school athletic/activities association.", source: NFHS_HANDBOOK, checked: "2026-11-23" });
const AGENCY_CHECKED = { AL: "2026-11-23", AK: "2026-11-23", AZ: "2026-11-23", AR: "2026-11-23", CA: "2026-11-22", CO: "2026-11-23", CT: "2026-11-23", DE: "2026-11-22", DC: "2026-11-22", FL: "2026-11-23", GA: "2026-11-23", HI: "2026-11-23", ID: "2026-11-23", IL: "2026-11-23", IN: "2026-11-23", IA: "2026-11-23", KS: "2026-11-23", KY: "2026-11-23", LA: "2026-11-22", MD: "2026-11-23", MA: "2026-11-22", MI: "2026-11-23", MN: "2026-11-22", MS: "2026-11-22", MO: "2026-11-23", MT: "2026-11-23", NE: "2026-11-22", NV: "2026-11-23", NH: "2026-11-22", NJ: "2026-11-23", NM: "2026-11-23", NY: "2026-11-22", NC: "2026-11-23", ND: "2026-11-23", OH: "2026-11-22", OK: "2026-11-23", OR: "2026-11-23", PA: "2026-11-23", RI: "2026-11-23", SC: "2026-11-23", SD: "2026-11-23", TN: "2026-11-23", TX: "2026-11-22", UT: "2026-11-23", VT: "2026-11-23", VA: "2026-11-23", WA: "2026-11-22", WI: "2026-11-23", WY: "2026-11-23" };
const STATE_AGENCY_DATA = {
  ME: { category: "agency", title: "Maine Department of Education: School report cards",
    url: "https://www.maine.gov/doe/index.php/dashboard",
    description: "Maine's ESSA dashboard and public school report cards.",
    source: "https://www.maine.gov/doe/node/4059", checked: "2026-12-12" },
  WV: { category: "agency", title: "West Virginia Department of Education: School report cards and data",
    url: "https://wvde.us/data-school-improvement/education-data",
    description: "Links to each public school's annual Balanced Scorecard and the ZoomWV data dashboard.",
    source: "https://wvde.us/data-school-improvement/education-data", checked: "2026-12-13" }
};
// Supplemental public school data and directory links, alongside federal contacts.
const STATE_SCHOOL_DATA = {
  DC: { category: "agency", title: "DC School Report Card Resource Library",
    url: "https://osse.dc.gov/page/dc-school-report-card-resource-library",
    description: "Find OSSE school report card resources, accountability data and aggregate enrollment figures.",
    source: "https://osse.dc.gov/page/dc-school-report-card-resource-library", checked: "2026-12-28" },
  OK: { category: "agency", title: "Oklahoma Public School Report Card guide",
    url: "https://oklahoma.gov/education/oklaschools/public-school-report-card.html",
    description: "Learn how to search and compare public school and district reports and open the state dashboard.",
    source: "https://oklahoma.gov/education/oklaschools/public-school-report-card.html", checked: "2026-12-28" },
  UT: { category: "agency", title: "Utah School Report Card",
    url: "https://reportcard.schools.utah.gov/",
    description: "View performance indicators for Utah schools, districts and the state.",
    source: "https://reportcard.schools.utah.gov/", checked: "2026-12-28" },
  RI: { category: "agency", title: "Rhode Island Department of Education report cards",
    url: "https://reportcard.ride.ri.gov/",
    description: "Browse school, local education agency and state reports by year.",
    source: "https://reportcard.ride.ri.gov/", checked: "2026-12-28" },
  SC: { category: "agency", title: "South Carolina School Report Cards",
    url: "https://screportcards.ed.sc.gov/",
    description: "View and compare school and district report cards.",
    source: "https://screportcards.ed.sc.gov/", checked: "2026-12-28" },
  SD: { category: "agency", title: "South Dakota Department of Education report card resources",
    url: "https://doe.sd.gov/reportcard/",
    description: "Find school and district report card resources from the state education department.",
    source: "https://doe.sd.gov/reportcard/", checked: "2026-12-28" },
  NH: { category: "agency", title: "New Hampshire Department of Education: iPlatform Public Reports",
    url: "https://my.doe.nh.gov/iplatform",
    description: "Find school directory information and district and school calendars.",
    source: "https://my.doe.nh.gov/iplatform", checked: "2026-12-28" },
  NM: { category: "agency", title: "New Mexico Public Education Department: Accountability System & NM Vistas",
    url: "https://web.ped.nm.gov/bureaus/accountability/accountability-system-nm-vistas/",
    description: "Follow the link to NM Vistas or find district report cards by year.",
    source: "https://web.ped.nm.gov/bureaus/accountability/accountability-system-nm-vistas/", checked: "2026-12-28" },
  ND: { category: "agency", title: "Insights of North Dakota: K-12 search",
    url: "https://insights.nd.gov/Education/MapSearch",
    description: "Search the map or browse public schools and districts by list.",
    source: "https://insights.nd.gov/Education/MapSearch", checked: "2026-12-28" },
  MT: { category: "agency", title: "Montana Office of Public Instruction: Report Card",
    url: "https://opi.mt.gov/Innovative-Learning/School-Improvement/Report-Card",
    description: "Find annual state, district and school report cards.",
    source: "https://opi.mt.gov/Innovative-Learning/School-Improvement/Report-Card", checked: "2026-12-28" },
  NE: { category: "agency", title: "Nebraska Department of Education: Nebraska Education Profile",
    url: "https://www.education.ne.gov/dataservices/nep/",
    description: "Follow the link to compare public school and district performance by subject.",
    source: "https://www.education.ne.gov/dataservices/nep/", checked: "2026-12-28" },
  NV: { category: "agency", title: "Nevada Department of Education: Nevada Report Card",
    url: "https://doe.nv.gov/offices/office-of-assessment-data-and-accountability-management-adam/accountability/nevada-report-card",
    description: "Find the Nevada Accountability Portal for school ratings and district data.",
    source: "https://doe.nv.gov/offices/office-of-assessment-data-and-accountability-management-adam/accountability/nevada-report-card", checked: "2026-12-28" },
  ID: { category: "agency", title: "Idaho Report Card",
    url: "https://www.idahoreportcard.org/",
    description: "Search for a school to view its progress measures.",
    source: "https://www.idahoreportcard.org/", checked: "2026-12-28" },
  KS: { category: "agency", title: "Kansas Building Report Card",
    url: "https://ksreportcard.ksde.gov/",
    description: "Find a district or school building to view its report card.",
    source: "https://ksreportcard.ksde.gov/", checked: "2026-12-28" },
  LA: { category: "agency", title: "Louisiana Department of Education: School and Early Childhood Center Performance",
    url: "https://doe.louisiana.gov/data-and-reports/performance-scores",
    description: "Find school and district performance scores and links to report cards.",
    source: "https://doe.louisiana.gov/data-and-reports/performance-scores", checked: "2026-12-28" },
  AK: { category: "agency", title: "Alaska Department of Education & Early Development: Public Schools Database",
    url: "https://education.alaska.gov/DOE_Rolodex/SchoolCalendar",
    description: "Search for public schools by name, city or district; includes enrollment and contact details.",
    source: "https://education.alaska.gov/DOE_Rolodex/SchoolCalendar", checked: "2026-12-17" },
  AL: { category: "agency", title: "Alabama State Department of Education: School directory",
    url: "https://www.alabamaachieves.org/al-ppsl/",
    description: "Public and private school listings, including a downloadable public schools directory.",
    source: "https://www.alabamaachieves.org/al-ppsl/", checked: "2026-12-17" },
  AR: { category: "agency", title: "Arkansas Department of Education: My School Info",
    url: "https://myschoolinfo.arkansas.gov/search",
    description: "Search and compare Arkansas public school and district information.",
    source: "https://myschoolinfo.arkansas.gov/search", checked: "2026-12-17" },
  AZ: { category: "agency", title: "Arizona Department of Education: School Report Cards",
    url: "https://azreportcards.azed.gov/search",
    description: "Find school and district reports by name or location.",
    source: "https://www.azed.gov/data/public-data-sets", checked: "2026-12-17" },
  CA: { category: "agency", title: "California Department of Education: School Directory",
    url: "https://www.cde.ca.gov/SchoolDirectory/",
    description: "Search school, district and county office records by name, location or CDS code.",
    source: "https://www.cde.ca.gov/SchoolDirectory/", checked: "2026-12-17" },
  CO: { category: "agency", title: "Colorado Department of Education: SchoolView",
    url: "https://www.cde.state.co.us/schoolview/explore/welcome",
    description: "Search for a Colorado school or district by name.",
    source: "https://www.cde.state.co.us/schoolview/explore/welcome", checked: "2026-12-28" },
  CT: { category: "agency", title: "Connecticut State Department of Education: EdSight",
    url: "https://portal.ct.gov/en/sde/performance/edsight",
    description: "Gateway to the state data portal and school and district performance reports.",
    source: "https://portal.ct.gov/en/sde/performance/edsight", checked: "2026-12-17" },
  DE: { category: "agency", title: "Delaware Department of Education: Delaware Report Card",
    url: "https://reportcard.doe.k12.de.us/",
    description: "Find Delaware school and district report cards.",
    source: "https://education.delaware.gov/community/data/report-card-resources/", checked: "2026-12-28" },
  FL: { category: "agency", title: "Florida Department of Education: Know Your Schools",
    url: "https://edudata.fldoe.org/",
    description: "Find and compare Florida public schools and view school and district report cards.",
    source: "https://edudata.fldoe.org/", checked: "2026-12-20" },
  GA: { category: "agency", title: "Georgia School Grades Reports",
    url: "https://goews.georgia.gov/dashboards-data-report-card/georgia-school-grades-reports",
    description: "State guide and links to public school performance reports and additional education data.",
    source: "https://goews.georgia.gov/dashboards-data-report-card/georgia-school-grades-reports", checked: "2026-12-17" },
  HI: { category: "agency", title: "Hawaiʻi State Department of Education: School Reports",
    url: "https://hawaiipublicschools.org/data-reports/school-reports/",
    description: "Find public school reports and information about school performance.",
    source: "https://hawaiipublicschools.org/data-reports/school-reports/", checked: "2026-12-28" },
  IA: { category: "agency", title: "Iowa Department of Education: Iowa School Performance Profiles resources",
    url: "https://educate.iowa.gov/pk-12/essa",
    description: "Follow the department’s link to Iowa School Performance Profiles.",
    source: "https://educate.iowa.gov/pk-12/essa", checked: "2026-12-28" },
  IL: { category: "agency", title: "Illinois State Board of Education: Illinois Report Card",
    url: "https://irc.isbe.net/",
    description: "Find public school and district performance data by name or location.",
    source: "https://irc.isbe.net/Help", checked: "2026-12-17" },
  IN: { category: "agency", title: "Indiana Department of Education: Indiana Graduates Prepared to Succeed (Indiana GPS)",
    url: "https://www.in.gov/doe/indiana-graduates-prepared-to-succeed-indiana-gps/",
    description: "Follow the state guide to the public dashboard for school progress.",
    source: "https://www.in.gov/doe/indiana-graduates-prepared-to-succeed-indiana-gps/", checked: "2026-12-28" },
  KY: { category: "agency", title: "Kentucky Department of Education: School Report Card Suite",
    url: "https://www.education.ky.gov/Open-House/Pages/School-Report-Card-Suite.aspx",
    description: "Learn about the public School Report Card Dashboard for schools and districts.",
    source: "https://www.education.ky.gov/Open-House/Pages/School-Report-Card-Suite.aspx", checked: "2026-12-28" },
  MA: { category: "agency", title: "Massachusetts Department of Elementary and Secondary Education: School and District Report Cards",
    url: "https://reportcards.doe.mass.edu/",
    description: "Find an individual school or district report card by name.",
    source: "https://www.doe.mass.edu/accountability/report-cards/default.html", checked: "2026-12-17" },
  MD: { category: "agency", title: "Maryland State Department of Education: Maryland Report Card",
    url: "https://reportcard.msde.maryland.gov/Main/Index",
    description: "Find a public school by name or ID, or view district data.",
    source: "https://reportcard.msde.maryland.gov/Main/Index", checked: "2026-12-28" },
  MI: { category: "agency", title: "Michigan Department of Education: Parent Dashboard for School Transparency",
    url: "https://www.michigan.gov/mde/services/school-performance-supports/accountability/parent-dashboard",
    description: "Learn how to find public school information on Michigan’s Parent Dashboard.",
    source: "https://www.michigan.gov/mde/services/school-performance-supports/accountability/parent-dashboard", checked: "2026-12-28" },
  MN: { category: "agency", title: "Minnesota Department of Education: Minnesota Report Card",
    url: "https://rc.education.mn.gov/",
    description: "View data reports for Minnesota schools and districts.",
    source: "https://rc.education.mn.gov/", checked: "2026-12-28" },
  MO: { category: "agency", title: "Missouri Department of Elementary and Secondary Education: School Directory",
    url: "https://dese.mo.gov/data-system-management/directory",
    description: "Find Missouri schools and districts in the state directory.",
    source: "https://dese.mo.gov/data-system-management/directory", checked: "2026-12-28" },
  NC: { category: "agency", title: "North Carolina Department of Public Instruction: School Report Cards",
    url: "https://www.dpi.nc.gov/data-reports/school-report-cards",
    description: "Find report card data for North Carolina schools and districts.",
    source: "https://www.dpi.nc.gov/data-reports/school-report-cards", checked: "2026-12-27" },
  NJ: { category: "agency", title: "New Jersey Department of Education: School Performance Reports",
    url: "https://www.nj.gov/education/spr/",
    description: "Search for school and district reports by name, county or ZIP code.",
    source: "https://www.nj.gov/education/spr/", checked: "2026-12-28" },
  NY: { category: "agency", title: "New York State Education Department: School Report Cards",
    url: "https://data.nysed.gov/",
    description: "Find public school and district data, including report cards, through the state data portal.",
    source: "https://datasupport.nysed.gov/hc/en-us/articles/115000783763-Where-can-I-find-the-New-York-State-Report-Cards", checked: "2026-12-20" },
  OH: { category: "agency", title: "Ohio Department of Education and Workforce: Traditional Report Cards",
    url: "https://education.ohio.gov/Topics/Data/Report-Card-Resources/Local-Report-Cards",
    description: "State information about public school and district performance reports.",
    source: "https://education.ohio.gov/Topics/Data/Report-Card-Resources/Local-Report-Cards", checked: "2026-12-17" },
  OR: { category: "agency", title: "Oregon Department of Education: At-A-Glance School and District Profiles",
    url: "https://www.oregon.gov/ode/schools-and-districts/reportcards/reportcards/Pages/default.aspx",
    description: "Find school and district profiles and links to related reports.",
    source: "https://www.oregon.gov/ode/schools-and-districts/reportcards/reportcards/Pages/default.aspx", checked: "2026-12-28" },
  PA: { category: "agency", title: "Pennsylvania Department of Education: Future Ready PA Index",
    url: "https://www.pa.gov/agencies/education/programs-and-services/schools/every-student-succeeds-act-essa/future-ready-pa-index",
    description: "Follow the department’s link to public school progress reports.",
    source: "https://www.pa.gov/agencies/education/programs-and-services/schools/every-student-succeeds-act-essa/future-ready-pa-index", checked: "2026-12-28" },
  TN: { category: "agency", title: "Tennessee Department of Education: State Report Card",
    url: "https://www.tn.gov/education/families/report-card.html.html",
    description: "Follow the department’s link to interactive school and district report cards.",
    source: "https://www.tn.gov/education/families/report-card.html.html", checked: "2026-12-27" },
  TX: { category: "agency", title: "Texas Education Agency: School Report Cards",
    url: "https://tea.texas.gov/school-and-district-leaders/accountability/academic-accountability/performance-reporting/school-report-cards",
    description: "Find Texas public school report cards and information on how to read them.",
    source: "https://tea.texas.gov/school-and-district-leaders/accountability/academic-accountability/performance-reporting/school-report-cards", checked: "2026-12-20" },
  VA: { category: "agency", title: "Virginia Department of Education: School Quality Profiles",
    url: "https://schoolquality.virginia.gov/",
    description: "Search for a Virginia public school or school division to view its profile.",
    source: "https://schoolquality.virginia.gov/", checked: "2026-12-27" },
  WA: { category: "agency", title: "Washington OSPI: Washington State Report Card",
    url: "https://reportcard.ospi.k12.wa.us/",
    description: "Find school and district performance data. If charts are difficult to access, the site offers downloads and help.",
    source: "https://reportcard.ospi.k12.wa.us/", checked: "2026-12-28" },
  WI: { category: "agency", title: "Wisconsin Department of Public Instruction: School and District Report Card Portal",
    url: "https://apps6.dpi.wi.gov/reportcards",
    description: "Find Wisconsin school and district report cards by school year.",
    source: "https://apps6.dpi.wi.gov/reportcards", checked: "2026-12-28" }
};
const ATHLETICS = {
  AL: ["Alabama High School Athletic Association", "https://www.ahsaa.com/"],
  AK: ["Alaska School Activities Association", "https://www.asaa.org/"],
  AZ: ["Arizona Interscholastic Association", "https://www.aiaonline.org/"],
  AR: ["Arkansas Activities Association", "https://www.ahsaa.org/"],
  CA: ["California Interscholastic Federation", "https://www.cifstate.org/"],
  CO: ["Colorado High School Activities Association", "https://www.chsaanow.com/"],
  CT: ["Connecticut Interscholastic Athletic Conference", "https://www.casciac.org/"],
  DE: ["Delaware Interscholastic Athletic Association", "https://education.delaware.gov/diaa/"],
  FL: ["Florida High School Athletic Association", "https://www.fhsaa.com/"],
  GA: ["Georgia High School Association", "https://www.ghsa.net/"],
  HI: ["Hawaii High School Athletic Association", "https://www.hhsaa.org/"],
  ID: ["Idaho High School Activities Association", "https://www.idhsaa.org/"],
  IL: ["Illinois High School Association", "https://www.ihsa.org/"],
  IN: ["Indiana High School Athletic Association", "https://www.ihsaa.org/"],
  IA: ["Iowa High School Athletic Association", "https://www.iahsaa.org/"],
  KS: ["Kansas State High School Activities Association", "https://www.kshsaa.org/"],
  KY: ["Kentucky High School Athletic Association", "https://www.khsaa.org/"],
  LA: ["Louisiana High School Athletic Association", "https://www.lhsaa.org/"],
  ME: ["Maine Principals' Association", "https://www.mpa.cc/"],
  MD: ["Maryland Public Secondary Schools Athletic Association", "https://www.mpssaa.org/"],
  MA: ["Massachusetts Interscholastic Athletic Association", "https://www.miaa.net/"],
  MI: ["Michigan High School Athletic Association", "https://www.mhsaa.com/"],
  MN: ["Minnesota State High School League", "https://www.mshsl.org/"],
  MS: ["Mississippi High School Activities Association", "https://misshsaa.com/"],
  MO: ["Missouri State High School Activities Association", "https://www.mshsaa.org/"],
  MT: ["Montana High School Association", "https://www.mhsa.org/"],
  NE: ["Nebraska School Activities Association", "https://www.nsaahome.org/"],
  NV: ["Nevada Interscholastic Activities Association", "https://www.niaa.com/"],
  NH: ["New Hampshire Interscholastic Athletic Association", "https://www.nhiaa.org/"],
  NJ: ["New Jersey State Interscholastic Athletic Association", "https://www.njsiaa.org/"],
  NM: ["New Mexico Activities Association", "https://www.nmact.org/"],
  NY: ["New York State Public High School Athletic Association", "https://www.nysphsaa.org/"],
  NC: ["North Carolina High School Athletic Association", "https://www.nchsaa.org/"],
  ND: ["North Dakota High School Activities Association", "https://www.ndhsaa.com/"],
  OH: ["Ohio High School Athletic Association", "https://www.ohsaa.org/"],
  OK: ["Oklahoma Secondary School Activities Association", "https://www.ossaa.com/"],
  OR: ["Oregon School Activities Association", "https://www.osaa.org/"],
  PA: ["Pennsylvania Interscholastic Athletic Association", "https://www.piaa.org/"],
  RI: ["Rhode Island Interscholastic League", "https://www.riil.org/"],
  SC: ["South Carolina High School League", "https://www.schsl.org/"],
  SD: ["South Dakota High School Activities Association", "https://www.sdhsaa.com/"],
  TN: ["Tennessee Secondary School Athletic Association", "https://www.tssaa.org/"],
  TX: ["University Interscholastic League", "https://www.uiltexas.org/"],
  UT: ["Utah High School Activities Association", "https://www.uhsaa.org/"],
  VT: ["Vermont Principals' Association", "https://www.vpaonline.org/"],
  VA: ["Virginia High School League", "https://www.vhsl.org/"],
  WA: ["Washington Interscholastic Activities Association", "https://www.wiaa.com/"],
  WV: ["West Virginia Secondary School Activities Commission", "https://www.wvssac.org/"],
  WI: ["Wisconsin Interscholastic Athletic Association", "https://www.wiaawi.org/"],
  WY: ["Wyoming High School Activities Association", "https://www.whsaa.org/"]
};

// D.C. was missing from the list above although NFHS counts it among its 51
// member associations. Its association is set up in D.C. law (D.C. Code
// § 38-2661.22, checked 2026-11-26) and overseen by the D.C. State Athletics Commission.
const DC_ATHLETICS = { category: "athletics", title: "District of Columbia State Athletic Association", url: "https://www.dcsaasports.com/",
  description: "D.C.'s state athletic association (NFHS member), established in D.C. law (D.C. Code § 38-2661.22).",
  source: "https://nfhs.org/about", checked: "2026-11-26" };

export const ENTRIES = Object.fromEntries(JURISDICTIONS.map(([code]) => [code, [
  ...(STATE_AGENCY_DATA[code] ? [STATE_AGENCY_DATA[code]] : AGENCY_CHECKED[code] ? [ed(code, AGENCY_CHECKED[code])] : []),
  ...(STATE_SCHOOL_DATA[code] ? [STATE_SCHOOL_DATA[code]] : []),
  ...(ATHLETICS[code] ? [assoc(...ATHLETICS[code])] : code === "DC" ? [DC_ATHLETICS] : [])]]));

/** The curated index for one state: its own checked entries plus the national directories. */
export function curatedFor(code) {
  return [...(ENTRIES[code] || []).map(e => ({ ...e, scope: "state" })), ...NATIONAL.map(e => ({ ...e, scope: "national" }))];
}
