import 'package:flutter/material.dart';

/// One bottom-navigation destination. [native] tabs have a Flutter screen in
/// this build; the rest open the EduOS web app until their phase ships.
class RoleTab {
  const RoleTab(this.id, this.label, this.icon, {this.native = false});
  final String id;
  final String label;
  final IconData icon;
  final bool native;
}

const _mealCounts = RoleTab('meals', 'Meal counts', Icons.restaurant, native: true);
const _schoolNotices = RoleTab('school-notices', 'School notices', Icons.event_note_outlined, native: true);

const _visitors = RoleTab('visitors', 'Visitors', Icons.badge_outlined, native: true); // VISIT-01

/// Close to ROLE_TABS in public/app/app.js, not the same: each app has a few tabs the other reaches another way.
/// Phase 1: the parent app. Phase 2: bus driver route, teacher class
/// register and safety roll call (the offline-critical staff screens).
/// Phase 3: school leaders: overview, pick-up desk + approvals, safety
/// board and starting alerts.
/// Phase 4: learners: home, cross-course work, courses and quizzes, Christie
/// practice, path, library and news.
/// Phase 5: teachers: courses, gradebook, grading and Christie copilot;
/// staffing for every staff role.
/// Phase 6: everything else: operations queues, attendance, transport,
/// library desk, nodes status and the SRO workspace. Every tab is native.
/// 37.8 Time Capsules: "Time Capsules" for families, learners and school
/// leads, "My history" for learners and "History items" for teachers. They
/// come last so each role's everyday tabs keep their place in the bar.
const roleTabs = <String, List<RoleTab>>{
  // PARENT-08: a homeschool family or a private school is its own session; these
  // tabs call only that environment's routes. The deeper views come in P8-2 and P8-4.
  'family_member': [
    RoleTab('home', 'Home', Icons.cottage_outlined, native: true),
    RoleTab('calendar', 'Calendar', Icons.event_outlined, native: true),
  ],
  'private_school_member': [
    RoleTab('home', 'Home', Icons.school_outlined, native: true),
    // P8-2: a guardian's views (staff are pointed to the web on each).
    RoleTab('week', 'This week', Icons.view_week_outlined, native: true),
    RoleTab('ps-attendance', 'Attendance', Icons.fact_check_outlined, native: true),
    RoleTab('report-cards', 'Report cards', Icons.description_outlined, native: true),
    RoleTab('calendar', 'Calendar', Icons.event_outlined, native: true),
  ],
  // OPS-11: a volunteer sees only what they're assigned to.
  'volunteer': [RoleTab('volunteering', 'Volunteering', Icons.volunteer_activism_outlined, native: true)],
  'parent': [
    RoleTab('children', 'Children', Icons.child_care, native: true),
    // Parent App phase 3: Grades in the bar; Pick-up and Arrival stay there (daily,
    // time-sensitive), so Library books moves under More.
    RoleTab('progress', 'Grades', Icons.grading_outlined, native: true),
    RoleTab('arrival', 'Arrival', Icons.directions_bus, native: true),
    RoleTab('pickup', 'Pick-up', Icons.directions_car, native: true),
    RoleTab('schedule', 'Schedule', Icons.calendar_today_outlined, native: true), // phase 4, first under More
    RoleTab('forms', 'Forms', Icons.assignment_outlined, native: true), // phase 7: permission slips
    RoleTab('activities', 'Clubs & Sports', Icons.emoji_events_outlined, native: true), // APP-02
    RoleTab('library', 'Library books', Icons.menu_book, native: true),
    RoleTab('meals', 'Meal accounts', Icons.restaurant, native: true),
    RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true),
    RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true),
    RoleTab('capsules', 'Time Capsules', Icons.hourglass_bottom, native: true),
    _schoolNotices,
  ],
  'pupil': [
    RoleTab('home', 'Home', Icons.home_outlined, native: true),
    RoleTab('work', 'My work', Icons.assignment_outlined, native: true),
    RoleTab('schedule', 'Schedule', Icons.calendar_today_outlined, native: true),
    RoleTab('courses', 'Courses', Icons.school_outlined, native: true),
    RoleTab('progress', 'Grades', Icons.grading_outlined, native: true),
    RoleTab('library', 'My library', Icons.menu_book, native: true),
    RoleTab('christie', 'Christie', Icons.auto_awesome, native: true),
    RoleTab('path', 'My path', Icons.route, native: true),
    RoleTab('news', 'News', Icons.newspaper, native: true),
    RoleTab('activities', 'Clubs & Sports', Icons.emoji_events_outlined, native: true),
    RoleTab('portfolio', 'My history', Icons.auto_stories_outlined, native: true),
    RoleTab('capsules', 'Time Capsules', Icons.hourglass_bottom, native: true),
    RoleTab('help', 'Help', Icons.help_outline, native: true),
    _schoolNotices,
  ],
  'teacher': [
    RoleTab('dashboard', 'Dashboard', Icons.dashboard_outlined, native: true),
    RoleTab('classes', 'Classes', Icons.grid_view, native: true),
    RoleTab('schoolday', 'School day', Icons.hub_outlined, native: true),
    RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true),
    RoleTab('courses', 'Courses', Icons.school_outlined, native: true),
    RoleTab('grading', 'Grading', Icons.check_circle_outline, native: true),
    RoleTab('copilot', 'Christie', Icons.auto_awesome, native: true),
    // APP-03: the school's clubs and teams, and the tools for the ones a teacher coaches.
    RoleTab('activities', 'Clubs & Sports', Icons.emoji_events_outlined, native: true),
    RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true),
    RoleTab('contributions', 'History items', Icons.auto_stories_outlined, native: true),
    _schoolNotices,
  ],
  'librarian': [RoleTab('library', 'Library desk', Icons.menu_book, native: true), RoleTab('mediacenter', 'Media center', Icons.how_to_reg_outlined, native: true), RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), _schoolNotices],
  'vice_principal': [
    RoleTab('operations', 'Operations', Icons.grid_view, native: true),
    RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true),
    RoleTab('attendance', 'Attendance', Icons.check_circle_outline, native: true),
    RoleTab('safety', 'Safety', Icons.shield_outlined, native: true),
    RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true),
    RoleTab('capsules', 'Time Capsules', Icons.hourglass_bottom, native: true),
    _schoolNotices,
  ],
  'counselor': [RoleTab('guidance', 'Counseling', Icons.favorite_border, native: true), RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true), RoleTab('crew', 'Dismissal', Icons.directions_car_outlined, native: true), RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), _schoolNotices],
  'nurse': [RoleTab('healthoffice', 'Health office', Icons.monitor_heart_outlined, native: true), RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true), RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true), _schoolNotices],
  'maintenance': [RoleTab('facilities', 'Facilities', Icons.build_outlined, native: true), RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true), RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), _schoolNotices],
  'lunch_staff': [RoleTab('meals', 'Meal service', Icons.restaurant, native: true), RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true), RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), _schoolNotices],
  'principal': [
    RoleTab('overview', 'School', Icons.grid_view, native: true),
    RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true),
    RoleTab('library', 'Library', Icons.menu_book, native: true),
    RoleTab('pickup', 'Pick-up', Icons.directions_car, native: true),
    RoleTab('apps', 'Apps', Icons.apps, native: true), // APP-04: first under More, so Pick-up stays in the bar
    RoleTab('courses', 'Courses', Icons.school_outlined, native: true), // APP-04: the school's courses and course setup
    RoleTab('transport', 'Transport', Icons.directions_bus, native: true),
    RoleTab('activities', 'Clubs & Sports', Icons.emoji_events_outlined, native: true), // APP-04
    _visitors,
    RoleTab('budgets', 'Budgets', Icons.balance_outlined, native: true),
    RoleTab('payables', 'Payables', Icons.receipt_long_outlined, native: true),
    RoleTab('grants', 'Grants', Icons.account_balance_outlined, native: true),
    RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true),
    RoleTab('network', 'Colleagues', Icons.people_outline, native: true), // APP-04
    RoleTab('devices', 'Rooms & devices', Icons.devices_outlined, native: true), // APP-04
    RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true),
    RoleTab('capsules', 'Time Capsules', Icons.hourglass_bottom, native: true),
    _schoolNotices,
    RoleTab('purchasing', 'Purchasing', Icons.shopping_cart_outlined, native: true),
    _mealCounts,
  ],
  'superintendent': [
    RoleTab('overview', 'District', Icons.grid_view, native: true),
    RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true),
    RoleTab('library', 'Library', Icons.menu_book, native: true),
    RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true),
    RoleTab('transport', 'Transport', Icons.directions_bus, native: true),
    RoleTab('budgets', 'Budgets', Icons.balance_outlined, native: true),
    RoleTab('payables', 'Payables', Icons.receipt_long_outlined, native: true),
    RoleTab('grants', 'Grants', Icons.account_balance_outlined, native: true),
    RoleTab('nodes', 'Nodes', Icons.dns_outlined, native: true),
    RoleTab('capsules', 'Time Capsules', Icons.hourglass_bottom, native: true),
    _schoolNotices,
    RoleTab('purchasing', 'Purchasing', Icons.shopping_cart_outlined, native: true),
    _mealCounts,
    // The second district lead for data links and classroom apps (IT admin screens).
    RoleTab('apps', 'Apps', Icons.apps, native: true),
    RoleTab('integrations', 'Data links', Icons.link, native: true),
  ],
  'driver': [RoleTab('route', 'Route', Icons.directions_bus, native: true), RoleTab('handoffs', 'Handoffs', Icons.diversity_3_outlined, native: true), RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true), _schoolNotices],
  'sro': [RoleTab('safety', 'Safety', Icons.shield_outlined, native: true), RoleTab('reunification', 'Handoffs', Icons.diversity_3_outlined, native: true), RoleTab('crew', 'Dismissal', Icons.directions_car_outlined, native: true), RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true), _schoolNotices],
  // COACH-01: a coach profile at a school where the person coaches but doesn't teach.
  'coach': [RoleTab('teams', 'My teams', Icons.emoji_events_outlined, native: true), RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true), _schoolNotices],
  // ATH-14 part C (db/347, db/349): closed by default; the traveling-team medical cards it is assigned (read-only) and its own notifications.
  'athletic_trainer': [RoleTab('travel', 'Traveling teams', Icons.medical_information_outlined, native: true), RoleTab('alerts', 'Alerts', Icons.notifications_none, native: true)],
  // TC-13 / TRN-08: the school office. Gift accounts (refunds and period sign-offs) stay on the web.
  'school_secretary': [RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true), RoleTab('crew', 'Dismissal', Icons.directions_car_outlined, native: true), _visitors, RoleTab('messages', 'Messages', Icons.chat_bubble_outline, native: true), _schoolNotices],
  // APP-14: district IT approves apps, classroom devices and data links on the phone; setup stays on the web.
  'it_admin': [RoleTab('apps', 'Apps', Icons.apps, native: true), RoleTab('devices', 'Classroom devices', Icons.devices_outlined, native: true), RoleTab('nodes', 'Nodes', Icons.dns_outlined, native: true), RoleTab('integrations', 'Data links', Icons.link, native: true), RoleTab('staffing', 'Staffing', Icons.groups_outlined, native: true), RoleTab('library', 'Library', Icons.menu_book, native: true), _mealCounts],
};

const roleNames = {
  'family_member': 'Homeschool',
  'private_school_member': 'Private school',
  'parent': 'Family',
  'pupil': 'Learner',
  'teacher': 'Teacher',
  'librarian': 'Librarian',
  'vice_principal': 'Vice principal',
  'counselor': 'Counselor',
  'nurse': 'Nurse',
  'maintenance': 'Facilities',
  'lunch_staff': 'Meal service',
  'principal': 'Principal',
  'superintendent': 'Superintendent',
  'driver': 'Bus driver',
  'sro': 'School resource officer',
  'school_secretary': 'School secretary',
  'it_admin': 'IT',
  // COS-01: no native screens yet, so the whole role opens the web app (like meal service).
  'chief_of_staff': 'Chief of Staff',
  'coach': 'Coach',
  'volunteer': 'Volunteer',
  'athletic_trainer': 'Athletic trainer',
};

/// Tabs a TV doesn't show: they are for doing work (registers, routes,
/// grading, pick-up releases, Christie chats) or hold records that shouldn't
/// be up on a shared living-room screen (counseling, health office). A TV
/// session is read-only on the server anyway.
const tvHiddenTabs = {'route', 'handoffs', 'reunification', 'pickup', 'grading', 'copilot', 'christie', 'attendance', 'guidance', 'healthoffice', 'facilities', 'meals', 'nodes', 'visitors'};

/// The role's tabs; on a TV, without [tvHiddenTabs]. A vice principal acts
/// with the principal's authority, so gets their own tabs and then the
/// principal's (as in the web app), each once. A nurse's alerts can name a
/// learner's sports physical (ATH-07), so a TV leaves those out too.
List<RoleTab> tabsFor(String role, {bool tv = false}) {
  final ids = <String>{};
  final all = role == 'vice_principal'
      ? [for (final t in [...roleTabs['vice_principal']!, ...roleTabs['principal']!]) if (ids.add(t.id)) t]
      : roleTabs[role] ?? const <RoleTab>[];
  return tv ? [for (final t in all) if (!tvHiddenTabs.contains(t.id) && !(role == 'nurse' && t.id == 'alerts')) t] : all;
}
