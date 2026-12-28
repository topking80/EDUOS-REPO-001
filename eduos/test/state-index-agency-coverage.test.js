import assert from "node:assert/strict";
import { test } from "node:test";
import { curatedFor, JURISDICTIONS } from "../src/state-index-data.js";

test("every state and DC has a curated education agency entry", () => {
  const missing = JURISDICTIONS.filter(([code]) => !curatedFor(code).some(
    entry => entry.category === "agency" && entry.scope === "state"
  )).map(([code]) => code);
  assert.deepEqual(missing, []);
});

test("Maine and West Virginia link to state-published school data", () => {
  for (const [code, domain, path] of [
    ["ME", "www.maine.gov", "/doe/index.php/dashboard"],
    ["WV", "wvde.us", "/data-school-improvement/education-data"]
  ]) {
    const [entry] = curatedFor(code).filter(item => item.category === "agency");
    assert.ok(entry, `${code} must have an agency entry`);
    assert.equal(new URL(entry.url).protocol, "https:");
    assert.equal(new URL(entry.url).hostname, domain);
    assert.equal(new URL(entry.url).pathname, path);
    assert.equal(new URL(entry.source).hostname, domain);
    assert.match(entry.checked, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("the additional school-data resources retain federal contacts and dated official sources", () => {
  for (const [code, url, source] of [
    ["AK", "https://education.alaska.gov/DOE_Rolodex/SchoolCalendar", "https://education.alaska.gov/DOE_Rolodex/SchoolCalendar"],
    ["AL", "https://www.alabamaachieves.org/al-ppsl/", "https://www.alabamaachieves.org/al-ppsl/"],
    ["AR", "https://myschoolinfo.arkansas.gov/search", "https://myschoolinfo.arkansas.gov/search"],
    ["AZ", "https://azreportcards.azed.gov/search", "https://www.azed.gov/data/public-data-sets"],
    ["CA", "https://www.cde.ca.gov/SchoolDirectory/", "https://www.cde.ca.gov/SchoolDirectory/"],
    ["CT", "https://portal.ct.gov/en/sde/performance/edsight", "https://portal.ct.gov/en/sde/performance/edsight"],
    ["FL", "https://edudata.fldoe.org/", "https://edudata.fldoe.org/"],
    ["GA", "https://goews.georgia.gov/dashboards-data-report-card/georgia-school-grades-reports", "https://goews.georgia.gov/dashboards-data-report-card/georgia-school-grades-reports"],
    ["IL", "https://irc.isbe.net/", "https://irc.isbe.net/Help"],
    ["MA", "https://reportcards.doe.mass.edu/", "https://www.doe.mass.edu/accountability/report-cards/default.html"],
    ["DE", "https://reportcard.doe.k12.de.us/", "https://education.delaware.gov/community/data/report-card-resources/"],
    ["HI", "https://hawaiipublicschools.org/data-reports/school-reports/", "https://hawaiipublicschools.org/data-reports/school-reports/"],
    ["IA", "https://educate.iowa.gov/pk-12/essa", "https://educate.iowa.gov/pk-12/essa"],
    ["ID", "https://www.idahoreportcard.org/", "https://www.idahoreportcard.org/"],
    ["KS", "https://ksreportcard.ksde.gov/", "https://ksreportcard.ksde.gov/"],
    ["LA", "https://doe.louisiana.gov/data-and-reports/performance-scores", "https://doe.louisiana.gov/data-and-reports/performance-scores"],
    ["MT", "https://opi.mt.gov/Innovative-Learning/School-Improvement/Report-Card", "https://opi.mt.gov/Innovative-Learning/School-Improvement/Report-Card"],
    ["NE", "https://www.education.ne.gov/dataservices/nep/", "https://www.education.ne.gov/dataservices/nep/"],
    ["NV", "https://doe.nv.gov/offices/office-of-assessment-data-and-accountability-management-adam/accountability/nevada-report-card", "https://doe.nv.gov/offices/office-of-assessment-data-and-accountability-management-adam/accountability/nevada-report-card"],
    ["NH", "https://my.doe.nh.gov/iplatform", "https://my.doe.nh.gov/iplatform"],
    ["NM", "https://web.ped.nm.gov/bureaus/accountability/accountability-system-nm-vistas/", "https://web.ped.nm.gov/bureaus/accountability/accountability-system-nm-vistas/"],
    ["ND", "https://insights.nd.gov/Education/MapSearch", "https://insights.nd.gov/Education/MapSearch"],
    ["RI", "https://reportcard.ride.ri.gov/", "https://reportcard.ride.ri.gov/"],
    ["MS", "https://msrc.mdek12.org/", "https://msrc.mdek12.org/"],
    ["VT", "https://schoolsnapshot.vermont.gov/", "https://schoolsnapshot.vermont.gov/"],
    ["WY", "https://edu.wyoming.gov/transparency/essa-state-report-card/", "https://edu.wyoming.gov/transparency/essa-state-report-card/"],
    ["DC", "https://osse.dc.gov/page/dc-school-report-card-resource-library", "https://osse.dc.gov/page/dc-school-report-card-resource-library"],
    ["OK", "https://oklahoma.gov/education/oklaschools/public-school-report-card.html", "https://oklahoma.gov/education/oklaschools/public-school-report-card.html"],
    ["UT", "https://reportcard.schools.utah.gov/", "https://reportcard.schools.utah.gov/"],
    ["SC", "https://screportcards.ed.sc.gov/", "https://screportcards.ed.sc.gov/"],
    ["SD", "https://doe.sd.gov/reportcard/", "https://doe.sd.gov/reportcard/"],
    ["MD", "https://reportcard.msde.maryland.gov/Main/Index", "https://reportcard.msde.maryland.gov/Main/Index"],
    ["NJ", "https://www.nj.gov/education/spr/", "https://www.nj.gov/education/spr/"],
    ["OR", "https://www.oregon.gov/ode/schools-and-districts/reportcards/reportcards/Pages/default.aspx", "https://www.oregon.gov/ode/schools-and-districts/reportcards/reportcards/Pages/default.aspx"],
    ["CO", "https://www.cde.state.co.us/schoolview/explore/welcome", "https://www.cde.state.co.us/schoolview/explore/welcome"],
    ["MN", "https://rc.education.mn.gov/", "https://rc.education.mn.gov/"],
    ["WA", "https://reportcard.ospi.k12.wa.us/", "https://reportcard.ospi.k12.wa.us/"],
    ["IN", "https://www.in.gov/doe/indiana-graduates-prepared-to-succeed-indiana-gps/", "https://www.in.gov/doe/indiana-graduates-prepared-to-succeed-indiana-gps/"],
    ["KY", "https://www.education.ky.gov/Open-House/Pages/School-Report-Card-Suite.aspx", "https://www.education.ky.gov/Open-House/Pages/School-Report-Card-Suite.aspx"],
    ["MO", "https://dese.mo.gov/data-system-management/directory", "https://dese.mo.gov/data-system-management/directory"],
    ["MI", "https://www.michigan.gov/mde/services/school-performance-supports/accountability/parent-dashboard", "https://www.michigan.gov/mde/services/school-performance-supports/accountability/parent-dashboard"],
    ["PA", "https://www.pa.gov/agencies/education/programs-and-services/schools/every-student-succeeds-act-essa/future-ready-pa-index", "https://www.pa.gov/agencies/education/programs-and-services/schools/every-student-succeeds-act-essa/future-ready-pa-index"],
    ["WI", "https://apps6.dpi.wi.gov/reportcards", "https://apps6.dpi.wi.gov/reportcards"],
    ["NC", "https://www.dpi.nc.gov/data-reports/school-report-cards", "https://www.dpi.nc.gov/data-reports/school-report-cards"],
    ["TN", "https://www.tn.gov/education/families/report-card.html.html", "https://www.tn.gov/education/families/report-card.html.html"],
    ["VA", "https://schoolquality.virginia.gov/", "https://schoolquality.virginia.gov/"],
    ["NY", "https://data.nysed.gov/", "https://datasupport.nysed.gov/hc/en-us/articles/115000783763-Where-can-I-find-the-New-York-State-Report-Cards"],
    ["OH", "https://education.ohio.gov/Topics/Data/Report-Card-Resources/Local-Report-Cards", "https://education.ohio.gov/Topics/Data/Report-Card-Resources/Local-Report-Cards"],
    ["TX", "https://tea.texas.gov/school-and-district-leaders/accountability/academic-accountability/performance-reporting/school-report-cards", "https://tea.texas.gov/school-and-district-leaders/accountability/academic-accountability/performance-reporting/school-report-cards"]
  ]) {
    const agency = curatedFor(code).filter(e => e.category === "agency" && e.scope === "state");
    assert.ok(agency.some(e => e.url === `https://www.ed.gov/about/contact-us/state-contacts/${code.toLowerCase()}`), code);
    const entry = agency.find(e => e.url === url);
    assert.ok(entry, `${code} must expose its state school-data link`);
    assert.equal(entry.source, source);
    assert.match(entry.checked, /^\d{4}-\d{2}-\d{2}$/);
  }
});
