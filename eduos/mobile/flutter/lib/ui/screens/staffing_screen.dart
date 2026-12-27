import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'substitute_coverage_screen.dart';
import 'student_support_screen.dart';
import 'reading_programs_screen.dart';
import 'reunification_screen.dart';
import 'access_reviews_screen.dart';
import 'employee_checklists_screen.dart';
import 'staff_credentials_screen.dart';
import 'staff_planning_screen.dart';
import 'continuing_education_screen.dart';
import 'cte_programs_screen.dart';
import 'facility_inspections_screen.dart';
import 'facility_parts_screen.dart';
import 'school_assets_screen.dart';
import 'school_supplies_screen.dart';
import 'workforce_credentials_screen.dart';

const _reasons = {'personal': 'Personal', 'professional_development': 'Professional development', 'other': 'Other'};
const _departments = ['instruction', 'transport', 'facilities', 'health_office', 'counseling', 'meal_service', 'library', 'administration', 'other'];
const staffLeadRoles = {'superintendent', 'it_admin', 'principal', 'vice_principal'};
const _districtRoles = {'superintendent', 'it_admin'};
const _interventionRoles = {
  'teacher', 'aide', 'nurse', 'driver', 'bus_driver', 'sro', 'librarian',
  'counselor', 'maintenance', 'lunch_staff', 'coach', 'school_secretary',
  'principal', 'superintendent',
};

/// Coverage statuses a lead can still decide (the server creates them 'pending').
const _decidable = {'pending', 'approved'};

String _words(Object? v) => str(v).replaceAll('_', ' ');
String _iso(DateTime day, int hour, int minute) => DateTime(day.year, day.month, day.day, hour, minute).toUtc().toIso8601String();

/// Staffing: request time away, see shifts and substitute coverage; leaders
/// approve absences and create or decide coverage. GET /api/staff-management.
class StaffingScreen extends StatefulWidget {
  const StaffingScreen({super.key});

  @override
  State<StaffingScreen> createState() => _StaffingScreenState();
}

class _StaffingScreenState extends State<StaffingScreen> {
  Key _key = UniqueKey();
  late DateTime _from = _today, _to = _today, _coverDay = _today;
  String _reason = 'personal', _dept = 'instruction';
  TimeOfDay _start = const TimeOfDay(hour: 8, minute: 0), _end = const TimeOfDay(hour: 15, minute: 0);
  final _role = TextEditingController(), _notes = TextEditingController();

  /// District-level memberships have no school: they pick one for each write.
  String? _school;
  bool _busy = false;

  DateTime get _today => DateUtils.dateOnly(DateTime.now());

  @override
  void dispose() {
    _role.dispose();
    _notes.dispose();
    super.dispose();
  }

  /// Sends one write; true only when the server accepted it. One at a time.
  Future<bool> _post(String path, Map<String, Object?> body, String done, String failed) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return true;
      toast(context, done);
      setState(() => _key = UniqueKey());
      return true;
    } on ApiException catch (e) {
      if (mounted) {
        toast(
            context,
            switch (e.error) {
              _ when e.isOffline => 'You\'re offline. This needs a connection.',
              'school_required' => 'Choose a school first.',
              'school_not_in_district' => 'That school isn\'t in your district.',
              _ => failed,
            });
      }
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Map<String, Object?> get _schoolField => _school == null ? const {} : {'schoolId': _school};

  Future<void> _pickDay(DateTime current, ValueChanged<DateTime> set) async {
    final d = await showDatePicker(context: context, initialDate: current, firstDate: _today.subtract(const Duration(days: 30)), lastDate: _today.add(const Duration(days: 365)));
    if (d != null) setState(() => set(d));
  }

  Future<void> _pickTime(TimeOfDay current, ValueChanged<TimeOfDay> set) async {
    final t = await showTimePicker(context: context, initialTime: current);
    if (t != null) setState(() => set(t));
  }

  Widget _dayButton(String label, DateTime value, ValueChanged<DateTime> set) =>
      OutlinedButton.icon(icon: const Icon(Icons.event), label: Text('$label: ${fmtDay(value)}'), onPressed: () => _pickDay(value, set));

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final lead = staffLeadRoles.contains(app.me?.role);
    final district = _districtRoles.contains(app.me?.role) && app.me?.schoolId == null;
    return Loader<(Json, List<Json>)>(
      key: _key,
      load: () async {
        final d = obj((await app.api.get('/api/staff-management'))['data']);
        final schools = district ? objs((await app.api.get('/api/schools'))['data']).where((x) => x['status'] != 'inactive').toList() : const <Json>[];
        return (d, schools);
      },
      builder: (context, loaded, _) {
        final (d, schools) = loaded;
        final schoolNames = {for (final x in schools) str(x['id']): str(x['name'])};
        final schoolPicker = district
            ? DropdownButtonFormField<String>(
                initialValue: _school,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'School'),
                items: [for (final x in schools) DropdownMenuItem(value: str(x['id']), child: Text(str(x['name'])))],
                onChanged: (v) => setState(() => _school = v),
              )
            : null;
        final needSchool = district && _school == null;
        final absences = objs(d['absences']), coverage = objs(d['coverage']), shifts = objs(d['shifts']);
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Semantics(header: true, child: Text('Staffing', style: Theme.of(context).textTheme.titleLarge)),
            const Text('Absence requests, substitute coverage and scheduled shifts.'),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: StatTile(absences.length, 'absence requests')),
              Expanded(child: StatTile(absences.where((a) => a['status'] == 'pending').length, 'awaiting review', warnWhenPositive: true)),
              Expanded(child: StatTile(coverage.length, 'coverage requests')),
              Expanded(child: StatTile(shifts.length, 'upcoming shifts')),
            ]),
          ]),
          if (_interventionRoles.contains(app.me?.role))
            SectionCard(title: 'Student support', children: [
            const Text('Manage referrals, teams and support plans.'),
            FilledButton.tonalIcon(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(builder: (_) => const StudentSupportScreen()),
              ),
              icon: const Icon(Icons.support_agent),
              label: const Text('Open student support'),
            ),
          ]),
          SectionCard(title: 'Staff credentials and certifications', children: [
            const Text('Review credential expiry dates and maintain certification records. Staff members can view their own records.'),
            FilledButton.tonalIcon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                builder: (_) => const StaffCredentialsScreen(),
              )),
              icon: const Icon(Icons.verified_user_outlined),
              label: const Text('Open staff credentials'),
            ),
          ]),
          if (const {'principal', 'vice_principal', 'maintenance', 'superintendent', 'it_admin'}.contains(app.me?.role))
            SectionCard(title: 'Facilities', children: [
              const Text('Equipment, inspections, maintenance schedules, parts and work orders.'),
              const SizedBox(height: 8),
              Wrap(spacing: 8, runSpacing: 8, children: [
                FilledButton.tonalIcon(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => const SchoolAssetsScreen(),
                  )),
                  icon: const Icon(Icons.inventory_2_outlined),
                  label: const Text('Open asset register'),
                ),
                FilledButton.tonalIcon(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => const FacilityInspectionsScreen(),
                  )),
                  icon: const Icon(Icons.fact_check_outlined),
                  label: const Text('Open inspections and maintenance'),
                ),
                if (facilityPartsRoles.contains(app.me?.role))
                  FilledButton.tonalIcon(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (_) => const FacilityPartsScreen(),
                    )),
                    icon: const Icon(Icons.handyman_outlined),
                    label: const Text('Open parts and work orders'),
                  ),
              ]),
            ]),
          // The web app leaves the checklists and access reviews to the principal, not a vice principal.
          if (canReviewAccess(app.me)) ...[
            SectionCard(title: 'Employee onboarding and offboarding', children: [
              const Text('Track staff account setup and departure steps. Account access is managed separately.'),
              FilledButton.tonalIcon(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                  builder: (_) => const EmployeeChecklistsScreen(),
                )),
                icon: const Icon(Icons.assignment_turned_in_outlined),
                label: const Text('Manage staff checklists'),
              ),
            ]),
            SectionCard(title: 'Staff access reviews', children: [
              const Text('See each staff account\'s standing, mark accounts up for review, and suspend or cancel access.'),
              FilledButton.tonalIcon(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                  builder: (_) => const AccessReviewsScreen(),
                )),
                icon: const Icon(Icons.manage_accounts_outlined),
                label: const Text('Open access reviews'),
              ),
            ]),
          ],
          SectionCard(title: 'Substitute coverage', children: [
            const Text('Request coverage, claim an open shift, or manage shift assignments.'),
            const SizedBox(height: 8),
            FilledButton.tonalIcon(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(builder: (_) => const SubstituteCoverageScreen()),
              ),
              icon: const Icon(Icons.swap_horiz),
              label: const Text('Open substitute coverage'),
            ),
          ]),
          SectionCard(title: 'Reunification and bus handoff', children: [
            const Text('Account for students and record school handoffs.'),
            FilledButton.tonalIcon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                builder: (_) => const ReunificationScreen(),
              )),
              icon: const Icon(Icons.diversity_3_outlined),
              label: const Text('Open handoff workspace'),
            ),
          ]),
          SectionCard(title: 'Request time away', children: [
            if (schoolPicker != null) schoolPicker,
            Wrap(spacing: 8, runSpacing: 8, children: [
              _dayButton('First day', _from, (v) => _from = v),
              _dayButton('Last day', _to, (v) => _to = v),
            ]),
            DropdownButtonFormField<String>(
              initialValue: _reason,
              decoration: const InputDecoration(labelText: 'Category'),
              items: [for (final e in _reasons.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (v) => setState(() => _reason = v ?? _reason),
            ),
            Text('Do not include medical details or sensitive personal information.', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: _busy || needSchool
                  ? null
                  : () {
                      if (_to.isBefore(_from)) return toast(context, 'The last day must be on or after the first day.');
                      _post('/api/staff-management/absences', {'startsAt': _iso(_from, 0, 0), 'endsAt': _iso(_to, 23, 59), 'reasonCategory': _reason, ..._schoolField},
                          'Absence request submitted.', 'Couldn\'t submit the absence request.');
                    },
              child: const Text('Submit absence'),
            ),
          ]),
          SectionCard(title: lead ? 'Absence requests' : 'My absence requests', children: [
            if (absences.isEmpty) const EmptyState('No absence requests.'),
            for (final a in absences)
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${fmtDay(date(a['starts_at']))} – ${fmtDay(date(a['ends_at']))}', style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text([
                    if (lead && strOrNull(a['display_name']) != null) str(a['display_name']),
                    if (district && schoolNames[str(a['school_id'])] != null) schoolNames[str(a['school_id'])]!,
                    _words(a['reason_category']),
                    'submitted ${fmtDay(date(a['created_at']))}',
                  ].join(' · ')),
                  trailing: StatusChip(str(a['status'])),
                ),
                if (lead && a['status'] == 'pending')
                  Wrap(spacing: 8, children: [
                    FilledButton(
                        onPressed: _busy
                            ? null
                            : () => _post('/api/staff-management/absences/${a['id']}/review', {'decision': 'approved'}, 'Absence approved.', 'Couldn\'t update the request.'),
                        child: const Text('Approve')),
                    OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _post('/api/staff-management/absences/${a['id']}/review', {'decision': 'denied'}, 'Absence denied.', 'Couldn\'t update the request.'),
                        child: const Text('Deny')),
                  ]),
              ]),
          ]),
          if (lead)
            SectionCard(title: 'Request substitute coverage', children: [
              if (schoolPicker != null) schoolPicker,
              Wrap(spacing: 8, runSpacing: 8, children: [
                _dayButton('Date', _coverDay, (v) => _coverDay = v),
                OutlinedButton(onPressed: () => _pickTime(_start, (v) => _start = v), child: Text('From ${_start.format(context)}')),
                OutlinedButton(onPressed: () => _pickTime(_end, (v) => _end = v), child: Text('To ${_end.format(context)}')),
              ]),
              TextField(controller: _role, maxLength: 100, decoration: const InputDecoration(labelText: 'Role needed (e.g. Substitute teacher)', counterText: '')),
              DropdownButtonFormField<String>(
                initialValue: _dept,
                decoration: const InputDecoration(labelText: 'Department'),
                items: [for (final v in _departments) DropdownMenuItem(value: v, child: Text(_words(v)))],
                onChanged: (v) => setState(() => _dept = v ?? _dept),
              ),
              TextField(controller: _notes, maxLength: 500, minLines: 2, maxLines: 4, decoration: const InputDecoration(labelText: 'Notes (non-sensitive)')),
              FilledButton(
                onPressed: _busy || needSchool
                    ? null
                    : () async {
                        if (_role.text.trim().isEmpty) return toast(context, 'Say which role is needed.');
                        if (_end.hour * 60 + _end.minute <= _start.hour * 60 + _start.minute) return toast(context, 'The end time must be after the start time.');
                        final ok = await _post(
                            '/api/staff-management/coverage',
                            {
                              'startsAt': _iso(_coverDay, _start.hour, _start.minute),
                              'endsAt': _iso(_coverDay, _end.hour, _end.minute),
                              'department': _dept,
                              'roleNeeded': _role.text.trim(),
                              'details': _notes.text.trim(),
                              ..._schoolField,
                            },
                            'Coverage request created.',
                            'Couldn\'t create the coverage request.');
                        // Keep what they typed unless the server accepted it.
                        if (ok) {
                          _role.clear();
                          _notes.clear();
                        }
                      },
                child: const Text('Create coverage request'),
              ),
            ]),
          SectionCard(title: 'Substitute coverage', children: [
            if (coverage.isEmpty) const EmptyState('No coverage requests.'),
            for (final c in coverage)
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(c['role_needed']), style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text([
                    if (district && schoolNames[str(c['school_id'])] != null) schoolNames[str(c['school_id'])]!,
                    _words(c['department']),
                    '${fmtDay(date(c['starts_at']))} · ${fmtTime(date(c['starts_at']))}–${fmtTime(date(c['ends_at']))}',
                  ].join(' · ')),
                  trailing: StatusChip(str(c['status'])),
                ),
                if (lead && _decidable.contains(c['status']))
                  Wrap(spacing: 8, children: [
                    if (c['status'] == 'pending')
                      FilledButton.tonal(
                          onPressed: _busy
                              ? null
                              : () => _post(
                                  '/api/staff-management/coverage/${c['id']}/decision', {'decision': 'approved'}, 'Coverage approved.', 'Couldn\'t update the coverage request.'),
                          child: const Text('Approve coverage')),
                    OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _post(
                                '/api/staff-management/coverage/${c['id']}/decision', {'decision': 'declined'}, 'Coverage declined.', 'Couldn\'t update the coverage request.'),
                        child: const Text('Decline')),
                  ]),
              ]),
          ]),
          SectionCard(title: 'Upcoming shifts', children: [
            if (shifts.isEmpty) const EmptyState('No shifts scheduled in the next 30 days.'),
            for (final x in shifts)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(x['display_name'], 'Staff member'), style: const TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Text(
                    '${fmtDay(date(x['shift_date']))} · ${fmtTime(date(x['starts_at']))}–${fmtTime(date(x['ends_at']))} · ${_words(x['department'])}\n${str(x['assignment'])}'),
                isThreeLine: true,
                trailing: StatusChip(str(x['status'])),
              ),
          ]),
          // LRN-13: last, so the staffing lists above keep their place.
          if (!const {'coach', 'volunteer', 'chief_of_staff'}.contains(app.me?.role))
            SectionCard(title: 'Continuing education', children: [
              const Text('Your verified continuing education credits by school year.'),
              FilledButton.tonalIcon(
                onPressed: () => ContinuingEducationScreen.open(context),
                icon: const Icon(Icons.school_outlined),
                label: const Text('Open my continuing education'),
              ),
            ]),
          const StaffPlanningEntry(),
          const ReadingProgramsEntry(),
          const WorkforceCredentialsEntry(),
          const CteProgramsEntry(),
          const SchoolSuppliesEntry(), // OPS-08: ask for supplies; leaders decide
        ]);
      },
    );
  }
}
