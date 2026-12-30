import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'activity_ops_screens.dart' show PhysicalTeamsSection;
import 'operations_screen.dart';

/// HO-01 (docs/HEALTH-OFFICE-ARCHITECTURE.md): the nurse's Health office.
/// Visits are clinical records: nothing here is kept on the device, and a
/// save that can't reach the server says so instead of waiting in the
/// offline queue. The supplies and logistics queue (no student health
/// details) is one tap away.
class HealthOfficeScreen extends StatefulWidget {
  const HealthOfficeScreen({super.key});

  @override
  State<HealthOfficeScreen> createState() => _HealthOfficeScreenState();
}

const hoOutcomes = {'returned_to_class': 'Back to class', 'sent_home': 'Sent home', 'emergency_services': 'Emergency services', 'other': 'Other'};
String hoWords(String k) => k.isEmpty ? k : (k[0].toUpperCase() + k.substring(1)).replaceAll('_', ' ');
const _offline = 'You\'re offline, so this wasn\'t saved. Write it down and enter it when you\'re back online.';

class _HealthOfficeScreenState extends State<HealthOfficeScreen> {
  int _round = 0;
  final _q = TextEditingController();
  List<Json>? _found;
  String? _reason;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<(Json, Json)> _load() async {
    final api = AppScope.read(context).api;
    final r = await Future.wait([api.get('/api/health/settings'), api.get('/api/health/visits')]);
    return (obj(r[0]['data']), obj(r[1]['data']));
  }

  Future<void> _find() async {
    if (_q.text.trim().length < 2) return;
    try {
      final r = await AppScope.read(context).api.get('/api/health/students?q=${Uri.encodeQueryComponent(_q.text.trim())}');
      setState(() => _found = objs(r['data']));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : 'Couldn\'t search.');
    }
  }

  Future<void> _checkIn(Json s, String reason) async {
    try {
      await AppScope.read(context).api.post('/api/health/visits', {'studentId': s['id'], 'reasonCategory': reason});
      if (!mounted) return;
      toast(context, '${str(s['name'])} checked in.');
      setState(() { _found = null; _q.clear(); _round++; });
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : e.error == 'already_in_the_health_office' ? 'Already checked in.' : 'Couldn\'t check in.');
    }
  }

  @override
  Widget build(BuildContext context) => Loader<(Json, Json)>(
        key: ValueKey(_round),
        load: _load,
        builder: (context, d, reload) {
          final (st, day) = d;
          final cats = (st['reasonCategories'] as List? ?? const []).map((e) => '$e').toList();
          final reason = _reason != null && cats.contains(_reason) ? _reason! : (cats.isEmpty ? 'other' : cats.first);
          final visits = objs(day['visits']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (st['retentionSet'] != true)
              const SectionCard(title: 'Health office visits', children: [
                Notice('Your district hasn\'t set how long health records are kept, so visits can\'t be recorded yet. Ask your superintendent to set it.'),
              ])
            else ...[
              SectionCard(title: 'Check a learner in', children: [
                TextField(controller: _q, decoration: const InputDecoration(labelText: 'Name or student number'), onSubmitted: (_) => _find()),
                const SizedBox(height: 8),
                Row(children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      initialValue: reason,
                      decoration: const InputDecoration(labelText: 'Reason'),
                      items: [for (final c in cats) DropdownMenuItem(value: c, child: Text(hoWords(c)))],
                      onChanged: (v) => setState(() => _reason = v),
                    ),
                  ),
                  const SizedBox(width: 8),
                  OutlinedButton(onPressed: _find, child: const Text('Find')),
                ]),
                if (_found != null && _found!.isEmpty) const Padding(padding: EdgeInsets.only(top: 8), child: Text('Nobody at your school matches.')),
                for (final s in _found ?? const <Json>[])
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(s['name'])),
                    subtitle: Text('Grade ${str(s['grade'])} · ${str(s['studentNumber'])}'),
                    trailing: Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                      TextButton(
                        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                            builder: (_) => CarePlansScreen(studentId: str(s['id']), student: str(s['name'])))),
                        child: Text('Care plans', semanticsLabel: 'Care plans for ${str(s['name'])}'),
                      ),
                      if (s['openVisitId'] != null)
                        const StatusChip('expected', text: 'In the health office')
                      else
                        FilledButton(onPressed: () => _checkIn(s, reason), child: Text('Check in', semanticsLabel: 'Check in ${str(s['name'])}')),
                    ]),
                  ),
              ]),
              SectionCard(title: 'Today (${visits.length})', children: [
                if (visits.isEmpty) const EmptyState('No visits yet today.'),
                for (final v in visits)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(v['student'])),
                    subtitle: Text('${hoWords(str(v['reasonCategory']))} · arrived ${fmtTime(date(v['arrivedAt']))}'),
                    trailing: StatusChip(v['leftAt'] != null ? 'present' : 'expected',
                        text: v['leftAt'] != null ? hoOutcomes[str(v['outcome'])] ?? 'Done' : 'In the health office'),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => HealthVisitScreen(visitId: str(v['id']), student: str(v['student']))));
                      if (mounted) setState(() => _round++);
                    },
                  ),
              ]),
            ],
            const EmergencyReviewSection(), // HO-03
            const PhysicalTeamsSection(), // ATH-07 slice 5: physicals and return-to-play holds
            SectionCard(title: 'Supplies and logistics', children: [
              const Text('The health office\'s work queue: supplies, screening logistics, room cover. No student health details go there.'),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => Scaffold(appBar: AppBar(title: const Text('Health office queue')), body: const OperationsScreen(domain: 'health_office')))),
                child: const Text('Open the work queue'),
              ),
            ]),
          ]);
        },
      );
}

/// One visit: the nurse's notes, what the family sees, and check-out.
class HealthVisitScreen extends StatefulWidget {
  const HealthVisitScreen({super.key, required this.visitId, required this.student});
  final String visitId, student;

  @override
  State<HealthVisitScreen> createState() => _HealthVisitScreenState();
}

class _HealthVisitScreenState extends State<HealthVisitScreen> {
  final _notes = TextEditingController(), _care = TextEditingController(), _family = TextEditingController();
  Json? _v;
  String? _problem;
  String _outcome = 'returned_to_class';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    _notes.dispose();
    _care.dispose();
    _family.dispose();
    super.dispose();
  }

  /// Only runs until the visit is open: it fills the notes, so it must never
  /// run over what the nurse typed.
  Future<void> _load() async {
    if (_problem != null) setState(() => _problem = null);
    try {
      final v = obj((await AppScope.read(context).api.get('/api/health/visits/${widget.visitId}'))['data']);
      if (!mounted) return;
      setState(() {
        _v = v;
        _notes.text = str(v['assessment']);
        _care.text = str(v['careGiven']);
        _family.text = str(v['familyNote']);
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _problem = e.isOffline ? 'You\'re offline. Health records need a connection.'
          : e.status == 403 ? 'You don\'t have access to this visit.' : 'Couldn\'t open the visit.');
    } on FormatException {
      // An answer that can't be read (a sign-in page from a network, say) must not spin forever.
      if (mounted) setState(() => _problem = 'Couldn\'t open the visit.');
    }
  }

  Future<bool> _save() async {
    try {
      // IMP-05: only what changed, with the version opened; a save that crossed
      // another nurse's is refused (visit_changed_since_opened), not overwritten.
      final Json v = _v ?? const {};
      final body = <String, Object?>{};
      if (v['updatedAt'] != null) body['updatedAt'] = v['updatedAt'];
      if (_notes.text != str(v['assessment'])) body['assessment'] = _notes.text;
      if (_care.text != str(v['careGiven'])) body['careGiven'] = _care.text;
      if (_family.text != str(v['familyNote'])) body['familyNote'] = _family.text;
      if (body.length == 1) return true;
      final saved = obj((await AppScope.read(context).api.patch('/api/health/visits/${widget.visitId}', body))['data']);
      if (mounted) setState(() => _v = saved);
      return true;
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, e.isOffline ? _offline : e.error == 'visit_locked_after_24_hours' ? 'This visit is locked: it ended more than a day ago.'
            : e.error == 'visit_changed_since_opened' ? 'Another nurse saved this visit after you opened it. Reopen it to see their changes.' : 'Couldn\'t save.');
      }
      return false;
    }
  }

  Future<void> _checkOut() async {
    setState(() => _busy = true);
    try {
      if (!await _save()) return;
      if (!mounted) return;
      await AppScope.read(context).api.post('/api/health/visits/${widget.visitId}/checkout', {'outcome': _outcome});
      if (!mounted) return;
      toast(context, 'Checked out.');
      Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : 'Couldn\'t check out.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = _v;
    return Scaffold(
      appBar: AppBar(title: Text(widget.student)),
      body: v == null
          ? _problem == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.all(16), children: [
                  SectionCard(children: [
                    Semantics(liveRegion: true, child: Text(_problem!)),
                    const SizedBox(height: 12),
                    FilledButton.tonal(onPressed: _load, child: const Text('Retry')),
                  ]),
                ])
          : ListView(padding: const EdgeInsets.all(16), children: [
              Text('${hoWords(str(v['reasonCategory']))} · arrived ${fmtTime(date(v['arrivedAt']))}'),
              const SizedBox(height: 12),
              TextField(controller: _notes, maxLength: 4000, maxLines: 4, decoration: const InputDecoration(labelText: 'Nurse notes (only nurses see these)')),
              TextField(controller: _care, maxLength: 2000, maxLines: 3, decoration: const InputDecoration(labelText: 'Care given (the family sees this)')),
              TextField(controller: _family, maxLength: 1000, maxLines: 3, decoration: const InputDecoration(labelText: 'Note to the family')),
              OutlinedButton(
                onPressed: _busy ? null : () async { if (await _save() && context.mounted) toast(context, 'Saved.'); },
                child: const Text('Save notes'),
              ),
              const SizedBox(height: 16),
              if (v['leftAt'] != null)
                Text('${hoOutcomes[str(v['outcome'])] ?? 'Done'} at ${fmtTime(date(v['leftAt']))}')
              else ...[
                DropdownButtonFormField<String>(
                  initialValue: _outcome,
                  decoration: const InputDecoration(labelText: 'Outcome'),
                  items: [for (final e in hoOutcomes.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                  onChanged: (o) => setState(() => _outcome = o ?? _outcome),
                ),
                const SizedBox(height: 8),
                FilledButton(onPressed: _busy ? null : _checkOut, child: const Text('Check out')),
              ],
            ]),
    );
  }
}

/// HO-01: a child's health office visits, as the nurse shares them with families.
class FamilyHealthVisits extends StatelessWidget {
  const FamilyHealthVisits({super.key, required this.studentId});
  final String studentId;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return FutureBuilder<List<Json>>(
      future: () async {
        try {
          return objs((await api.get('/api/health/family/visits?studentId=$studentId'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
          return const <Json>[];
        }
      }(),
      builder: (context, snap) {
        final visits = snap.data ?? const <Json>[];
        if (visits.isEmpty) return const SizedBox.shrink();
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const SizedBox(height: 12),
          Text('Health office', style: Theme.of(context).textTheme.titleSmall),
          for (final v in visits.take(5))
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${fmtDay(date(v['arrivedAt']))} · ${hoWords(str(v['reasonCategory']))}'),
              subtitle: Text([
                if (str(v['careGiven']).isNotEmpty) 'Care: ${str(v['careGiven'])}',
                if (str(v['familyNote']).isNotEmpty) 'From ${str(v['nurse'])}: ${str(v['familyNote'])}',
              ].join('\n')),
              trailing: StatusChip(v['leftAt'] != null ? 'present' : 'expected',
                  text: v['leftAt'] != null ? hoOutcomes[str(v['outcome'])] ?? 'Done' : 'In the health office'),
            ),
        ]);
      },
    );
  }
}

// ---------------- HO-02: care plans and action cards ----------------
const hoPlanTypes = ['allergy', 'asthma', 'diabetes', 'seizure', 'cardiac', 'other'];

/// The nurse's care plans for one learner: write, activate (the family is
/// asked to review it), retire.
class CarePlansScreen extends StatefulWidget {
  const CarePlansScreen({super.key, required this.studentId, required this.student});
  final String studentId, student;

  @override
  State<CarePlansScreen> createState() => _CarePlansScreenState();
}

class _CarePlansScreenState extends State<CarePlansScreen> {
  int _round = 0;

  Future<void> _status(Json p, String to) async {
    try {
      await AppScope.read(context).api.post('/api/health/care-plans/${p['id']}/status', {'status': to});
      if (!mounted) return;
      toast(context, to == 'active' ? 'Active. The family is asked to review it.' : 'Retired.');
      setState(() => _round++);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : 'Couldn\'t change it.');
    }
  }

  Future<void> _edit([Json? p]) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => CarePlanEditor(studentId: widget.studentId, plan: p)));
    if (saved == true && mounted) setState(() => _round++);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Care plans · ${widget.student}')),
        body: Loader<List<Json>>(
          key: ValueKey(_round),
          load: () async => objs((await AppScope.read(context).api.get('/api/health/students/${widget.studentId}/care-plans'))['data']),
          builder: (context, plans, _) => ListView(padding: const EdgeInsets.all(16), children: [
            if (plans.isEmpty) const EmptyState('No care plans yet.'),
            for (final p in plans)
              SectionCard(title: '${str(p['conditionName'])} (${hoWords(str(p['planType']))})', children: [
                StatusChip(p['status'] == 'active' ? (p['sharedWithStaff'] == true ? 'present' : 'expected') : 'absent',
                    text: p['status'] == 'active' ? (p['sharedWithStaff'] == true ? 'Shared with staff' : 'Waiting for the family') : hoWords(str(p['status']))),
                const SizedBox(height: 6),
                Text(str(p['whatToDo'])),
                Wrap(spacing: 8, children: [
                  if (p['status'] != 'retired') OutlinedButton(onPressed: () => _edit(p), child: Text('Edit', semanticsLabel: 'Edit ${str(p['conditionName'])}')),
                  if (p['status'] == 'draft') FilledButton(onPressed: () => _status(p, 'active'), child: Text('Activate', semanticsLabel: 'Activate ${str(p['conditionName'])}')),
                  if (p['status'] != 'retired') TextButton(onPressed: () => _status(p, 'retired'), child: Text('Retire', semanticsLabel: 'Retire ${str(p['conditionName'])}')),
                ]),
              ]),
            FilledButton.icon(onPressed: () => _edit(), icon: const Icon(Icons.add), label: const Text('New care plan')),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                  builder: (_) => HealthReadsScreen(studentId: widget.studentId, student: widget.student))),
              child: const Text('Who read these records'),
            ),
          ]),
        ),
      );
}

class CarePlanEditor extends StatefulWidget {
  const CarePlanEditor({super.key, required this.studentId, this.plan});
  final String studentId;
  final Json? plan;

  @override
  State<CarePlanEditor> createState() => _CarePlanEditorState();
}

class _CarePlanEditorState extends State<CarePlanEditor> {
  late final Map<String, TextEditingController> _f = {
    for (final k in ['conditionName', 'whatToDo', 'medicineLocation', 'whoToCall', 'clinicalText']) k: TextEditingController(text: str(widget.plan?[k])),
  };
  late String _type = hoPlanTypes.contains(str(widget.plan?['planType'])) ? str(widget.plan?['planType']) : 'allergy';

  @override
  void dispose() {
    for (final c in _f.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final api = AppScope.read(context).api;
    final body = {'planType': _type, for (final e in _f.entries) e.key: e.value.text};
    try {
      if (widget.plan == null) {
        await api.post('/api/health/students/${widget.studentId}/care-plans', body);
      } else {
        await api.patch('/api/health/care-plans/${widget.plan!['id']}', body);
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.isOffline ? _offline : {'whatToDo_required': 'Say what to do.', 'conditionName_required': 'Name the condition.'}[e.error] ?? 'Couldn\'t save.');
    }
  }

  Widget _field(String k, String label, int max, {int lines = 2}) =>
      TextField(controller: _f[k], maxLength: max, maxLines: lines, decoration: InputDecoration(labelText: label));

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.plan == null ? 'New care plan' : 'Edit care plan')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          DropdownButtonFormField<String>(
            initialValue: _type,
            decoration: const InputDecoration(labelText: 'Plan type'),
            items: [for (final t in hoPlanTypes) DropdownMenuItem(value: t, child: Text(hoWords(t)))],
            onChanged: (v) => setState(() => _type = v ?? _type),
          ),
          const Notice('The action card (the four fields below) is what teachers and school leaders see, once the family approves. Changing it asks the family again.'),
          _field('conditionName', 'Condition, in plain words', 80, lines: 1),
          _field('whatToDo', 'What to do', 1500, lines: 4),
          _field('medicineLocation', 'Where the medicine is', 200, lines: 1),
          _field('whoToCall', 'Who to call', 200, lines: 1),
          _field('clinicalText', 'Clinical details (nurses and the family only)', 4000, lines: 4),
          FilledButton(onPressed: _save, child: const Text('Save plan')),
        ]),
      );
}

/// A child's care plans for the family: the whole plan, and whether staff see its card.
class FamilyCarePlans extends StatefulWidget {
  const FamilyCarePlans({super.key, required this.studentId});
  final String studentId;

  @override
  State<FamilyCarePlans> createState() => _FamilyCarePlansState();
}

class _FamilyCarePlansState extends State<FamilyCarePlans> {
  int _round = 0;

  Future<List<Json>> _load() async {
    try {
      return objs((await AppScope.read(context).api.get('/api/health/family/care-plans?studentId=${widget.studentId}'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      return const <Json>[];
    }
  }

  Future<void> _share(Json p, bool on) async {
    try {
      await AppScope.read(context).api.post('/api/health/family/care-plans/${p['id']}/sharing', {'share': on});
      if (!mounted) return;
      toast(context, on ? 'Shared with your child\'s teachers and school leaders.' : 'No longer shared with staff.');
      setState(() => _round++);
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t change it.');
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<List<Json>>(
        key: ValueKey(_round),
        future: _load(),
        builder: (context, snap) {
          final plans = snap.data ?? const <Json>[];
          if (plans.isEmpty) return const SizedBox.shrink();
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const SizedBox(height: 12),
            Text('Care plans', style: Theme.of(context).textTheme.titleSmall),
            for (final p in plans) ...[
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${str(p['conditionName'])} (${hoWords(str(p['planType']))})'),
                subtitle: Text([if (str(p['clinicalText']).isNotEmpty) str(p['clinicalText']), 'What staff are told to do: ${str(p['whatToDo'])}'].join('\n')),
                trailing: StatusChip(p['sharedWithStaff'] == true ? 'present' : 'expected', text: p['sharedWithStaff'] == true ? 'Shared with staff' : 'Not shared'),
              ),
              Align(
                alignment: Alignment.centerLeft,
                child: p['sharedWithStaff'] == true
                    ? OutlinedButton(onPressed: () => _share(p, false), child: Text('Stop sharing', semanticsLabel: 'Stop sharing ${str(p['conditionName'])}'))
                    : FilledButton(onPressed: () => _share(p, true), child: Text('Share with staff', semanticsLabel: 'Share ${str(p['conditionName'])} with staff')),
              ),
            ],
          ]);
        },
      );
}

/// Health action cards for a course's learners: what to do, never why.
class CourseHealthCards extends StatelessWidget {
  const CourseHealthCards({super.key, required this.courseId});
  final String courseId;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return FutureBuilder<List<Json>>(
      future: () async {
        try {
          return objs((await api.get('/api/health/courses/$courseId/cards'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
          return const <Json>[];
        }
      }(),
      builder: (context, snap) {
        final cards = snap.data ?? const <Json>[];
        if (cards.isEmpty) return const SizedBox.shrink();
        return SectionCard(title: 'Health action cards', children: [
          const Text('What to do if something happens. The school nurse has the full plan.'),
          for (final k in cards)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${str(k['student'])}: ${str(k['conditionName'])}'),
              subtitle: Text([
                str(k['whatToDo']),
                if (str(k['medicineLocation']).isNotEmpty) 'Medicine: ${str(k['medicineLocation'])}',
                if (str(k['whoToCall']).isNotEmpty) 'Call: ${str(k['whoToCall'])}',
              ].join('\n')),
            ),
        ]);
      },
    );
  }
}

// ---------------- HO-03: emergency access ----------------
/// For a teacher, principal or VP on a course: open a learner's action cards
/// and emergency contacts when the nurse isn't there. The nurse and school
/// leaders are told, and someone else reviews it.
class EmergencyAccessButton extends StatelessWidget {
  const EmergencyAccessButton({super.key, required this.courseId});
  final String courseId;

  Future<void> _open(BuildContext context) async {
    final app = AppScope.read(context);
    List<Json> learners;
    try {
      learners = objs((await app.api.get('/api/health/courses/$courseId/learners'))['data']);
    } on ApiException {
      if (context.mounted) toast(context, 'Couldn\'t load the class.');
      return;
    }
    if (!context.mounted || learners.isEmpty) return;
    var why = '';
    String who = str(learners.first['id']);
    final go = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, set) => AlertDialog(
          title: const Text('Emergency health access'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('Only when the nurse isn\'t there. You\'ll see what to do and who to call for 30 minutes. The nurse and your school leaders are told.'),
            DropdownButtonFormField<String>(
              initialValue: who,
              decoration: const InputDecoration(labelText: 'Learner'),
              items: [for (final l in learners) DropdownMenuItem(value: str(l['id']), child: Text(str(l['name'])))],
              onChanged: (v) => set(() => who = v ?? who),
            ),
            TextField(maxLength: 200, onChanged: (v) => why = v.trim(), decoration: const InputDecoration(labelText: 'What\'s happening')),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Open emergency access')),
          ],
        ),
      ),
    );
    if (go != true || !context.mounted) return;
    if (why.length < 3) return toast(context, 'Say briefly what\'s happening.');
    try {
      final g = obj((await app.api.post('/api/health/students/$who/emergency-access', {'reason': why})).data);
      final e = obj((await app.api.get('/api/health/students/$who/emergency'))['data']);
      if (!context.mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => EmergencyInfoScreen(info: e, until: str(g['expiresAt']))));
    } on ApiException catch (e) {
      if (context.mounted) toast(context, e.isOffline ? 'You\'re offline. Call 911 in an emergency.' : 'Couldn\'t open emergency access.');
    }
  }

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Emergency health access', children: [
        const Text('When the nurse isn\'t there: what to do and who to call for a learner in this class.'),
        const SizedBox(height: 8),
        OutlinedButton.icon(onPressed: () => _open(context), icon: const Icon(Icons.health_and_safety_outlined), label: const Text('Open emergency access')),
      ]);
}

class EmergencyInfoScreen extends StatelessWidget {
  const EmergencyInfoScreen({super.key, required this.info, required this.until});
  final Json info;
  final String until;

  @override
  Widget build(BuildContext context) {
    final cards = objs(info['cards']), contacts = objs(info['contacts']);
    return Scaffold(
      appBar: AppBar(title: const Text('Emergency health information')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Notice('Emergency access until ${fmtTime(date(until))}. Call 911 first in an emergency.'),
        if (cards.isEmpty) const Text('No active care plan. Use your school\'s first-aid steps and call 911 if needed.'),
        for (final k in cards)
          SectionCard(title: '${str(k['student'])}: ${str(k['conditionName'])}', children: [
            Text(str(k['whatToDo'])),
            if (str(k['medicineLocation']).isNotEmpty) Text('Medicine: ${str(k['medicineLocation'])}'),
            if (str(k['whoToCall']).isNotEmpty) Text('Call: ${str(k['whoToCall'])}'),
          ]),
        SectionCard(title: 'Who to call', children: [
          if (contacts.isEmpty) const EmptyState('No contacts on file.'),
          for (final c in contacts)
            ListTile(contentPadding: EdgeInsets.zero, title: Text(str(c['name'])), subtitle: Text(str(c['relationship'])),
                trailing: str(c['phone']).isEmpty ? null : SelectableText(str(c['phone']))),
        ]),
      ]),
    );
  }
}

/// The school's emergency access to review (nurse; principal/VP see it on the web safety page).
class EmergencyReviewSection extends StatefulWidget {
  const EmergencyReviewSection({super.key});

  @override
  State<EmergencyReviewSection> createState() => _EmergencyReviewSectionState();
}

class _EmergencyReviewSectionState extends State<EmergencyReviewSection> {
  int _round = 0;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return FutureBuilder<List<Json>>(
      key: ValueKey(_round),
      future: () async {
        try {
          return objs((await api.get('/api/health/emergency-access?pending=1'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
          return const <Json>[];
        }
      }(),
      builder: (context, snap) {
        final q = snap.data ?? const <Json>[];
        if (q.isEmpty) return const SizedBox.shrink();
        return SectionCard(title: 'Emergency access to review (${q.length})', children: [
          for (final g in q)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${str(g['student'])}: opened by ${str(g['openedBy'])}'),
              subtitle: Text('${fmtTime(date(g['openedAt']))} · ${str(g['reason'])}'
                  '${((g['openerUses30d'] as num?) ?? 0) > 2 ? ' · ${g['openerUses30d']} times in 30 days' : ''}'),
              trailing: TextButton(
                onPressed: () async {
                  try {
                    await api.post('/api/health/emergency-access/${g['id']}/review', const {});
                    if (mounted) setState(() => _round++);
                  } on ApiException catch (e) {
                    if (context.mounted) toast(context, e.error == 'someone_else_reviews_your_own' ? 'Someone else reviews your own.' : 'Couldn\'t review it.');
                  }
                },
                child: Text('Reviewed', semanticsLabel: 'Mark ${str(g['student'])} reviewed'),
              ),
            ),
        ]);
      },
    );
  }
}

/// The family's record of emergency access to their child's health card.
class FamilyEmergencyAccess extends StatelessWidget {
  const FamilyEmergencyAccess({super.key, required this.studentId});
  final String studentId;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return FutureBuilder<List<Json>>(
      future: () async {
        try {
          return objs((await api.get('/api/health/family/emergency-access?studentId=$studentId'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
          return const <Json>[];
        }
      }(),
      builder: (context, snap) {
        final list = snap.data ?? const <Json>[];
        if (list.isEmpty) return const SizedBox.shrink();
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const SizedBox(height: 12),
          Text('Emergency health access', style: Theme.of(context).textTheme.titleSmall),
          for (final g in list.take(5))
            Text('${fmtDay(date(g['openedAt']))} · ${str(g['openedBy'])}: ${str(g['reason'])}${g['reviewed'] == true ? ' · reviewed' : ''}'),
        ]);
      },
    );
  }
}

/// Who read a learner's health records (GET /api/health/students/:id/reads), newest first.
class HealthReadsScreen extends StatelessWidget {
  const HealthReadsScreen({super.key, required this.studentId, required this.student});
  final String studentId, student;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Who read records · $student')),
        body: Loader<List<Json>>(
          load: () async => objs((await AppScope.read(context).api.get('/api/health/students/$studentId/reads'))['data']),
          builder: (context, reads, _) => ListView(padding: const EdgeInsets.all(16), children: [
            if (reads.isEmpty) const EmptyState('Nobody has opened them yet.'),
            for (final r in reads)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${str(r['user'])} (${hoWords(str(r['role']))})'),
                subtitle: Text('${hoWords(str(r['recordType']).replaceFirst('rtp_', 'return_to_play_'))} · ${fmtDay(date(r['readAt']))} ${fmtTime(date(r['readAt']))}'),
              ),
          ]),
        ),
      );
}
