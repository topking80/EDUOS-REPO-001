import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// TRN-06 slice 5 (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md): bus
// eligibility on the phone, matching the web's familyBusCard and
// busEligibilityPanel (public/app/app.js). The API (db/386 to db/389) decides who
// reads and writes what; these screens only ask. The guardian asks for the bus,
// sees Received and then the answer in plain words, and asks one second look at
// a "not eligible" answer. Managers (the principal, vice principal and
// superintendent) only read here; decisions, rules, addresses and riders stay on
// the web. No map and no location. Never queued offline: the address and note
// are a family's personal data, so a failed save says nothing was saved.

const _errors = {
  'invalid_school_year': 'Pick this school year or the next.',
  'invalid_address': 'Check the address: a street, a town or city and a postal code, without symbols like < or >.',
  'invalid_request': 'Check the program and the note. A note is up to 500 characters.',
  'program_not_listed': 'That program isn\'t on the district\'s list. Leave it blank, or ask the school for the program\'s name.',
  'request_open': 'A request for that school year is already waiting for an answer.',
  'invalid_note': 'Write a short note, up to 500 characters.',
  'second_look_taken': 'A second look was already asked for this answer.',
  'not_eligible_only': 'A second look is only for a “not eligible” answer.',
  'decision_replaced': 'The school has made a newer decision. Pull down to see it.',
  'answer_stands': 'The superintendent\'s answer stands. It can\'t have another second look.',
};

String _error(ApiException e, String fallback) => e.isOffline ? 'You\'re offline. Nothing was saved.' : _errors[e.error] ?? fallback;

/// "2026-2027" is said "2026-27".
String eligYear(String y) => y.length == 9 ? '${y.substring(0, 5)}${y.substring(7)}' : y;

String _nextYear(String y) {
  final start = int.parse(y.substring(0, 4)) + 1;
  return '$start-${start + 1}';
}

/// The school year a day falls in: July starts a new one (as the web's schoolYearOf).
String _schoolYearOf(DateTime d) => d.month >= 7 ? '${d.year}-${d.year + 1}' : '${d.year - 1}-${d.year}';

String _miles(Object? v) {
  final n = number(v) ?? 0;
  final shown = n == n.truncateToDouble() ? '${n.toInt()}' : '$n';
  return '$shown mile${n == 1 ? '' : 's'}';
}

/// The managers' words for a decision (the web's eligWords). The family's come from the API, which knows the district's limit.
String _managerWords(Json d) {
  final name = str(d['name']);
  final words = switch ((str(d['outcome']), str(d['basis']))) {
    ('not_eligible', _) => 'Not eligible for the bus',
    (_, 'distance') => 'Eligible for the bus: lives too far to walk',
    (_, 'hazard') => 'Eligible for the bus: the walk crosses $name',
    (_, 'program') => 'Eligible for the bus: attends $name',
    _ => 'Courtesy seat for ${eligYear(str(d['schoolYear']))}',
  };
  return d['distanceMiles'] == null ? words : '$words · walk measured at ${_miles(d['distanceMiles'])}';
}

Widget _chip(Json x) => str(x['status']) == 'received'
    ? const StatusChip('expected', text: 'Received')
    : str(obj(x['answer'])['outcome']) == 'eligible'
        ? const StatusChip('present', text: 'Eligible')
        : const StatusChip('absent', text: 'Not eligible');

/// The family's side, one card per child in Arrival: Ask for the bus, Received, the answer and
/// "Ask for a second look". A child the API refuses (a custody restriction, no district bus) gets no card.
class FamilyBusCard extends StatefulWidget {
  const FamilyBusCard({super.key, required this.studentId, required this.name});
  final String studentId;
  final String name;

  @override
  State<FamilyBusCard> createState() => _FamilyBusCardState();
}

class _FamilyBusCardState extends State<FamilyBusCard> {
  Key _key = UniqueKey();
  bool _busy = false, _filled = false;
  late final _draft = Draft.of(context, 'bus/${widget.studentId}');
  String? get _year => _draft.values['year'] as String?;
  TextEditingController get _street => _draft.text('street');
  TextEditingController get _unit => _draft.text('unit');
  TextEditingController get _city => _draft.text('city');
  TextEditingController get _postal => _draft.text('postal');
  TextEditingController get _program => _draft.text('program');
  TextEditingController get _note => _draft.text('note');

  String get _base => '/api/transport/eligibility/students/${Uri.encodeComponent(widget.studentId)}';

  /// Fills a field from the address on file, unless the family has changed it, even to empty.
  void _onFile(String field, Object? saved) {
    final box = _draft.text(field), was = _draft.values['onFile/$field'];
    if (was == null ? box.text.isEmpty : box.text == was) box.text = str(saved);
    _draft.values['onFile/$field'] = str(saved);
  }

  /// The child's requests and second looks, or null when the API won't show them to this account.
  Future<Json?> _load() async {
    final api = AppScope.read(context).api;
    final Json r;
    try {
      r = obj((await api.get('$_base/requests'))['data']);
    } on ApiException catch (e) {
      if (e.status == 403 || e.status == 404) return null;
      rethrow;
    }
    if (!_filled && mounted) {
      _filled = true;
      try {
        // The address on file fills the form; the family can change it.
        final a = obj(obj((await api.get('$_base/home-address'))['data'])['address']);
        if (!mounted) return r;
        _onFile('street', a['street']);
        _onFile('unit', a['unit']);
        _onFile('city', a['city']);
        _onFile('postal', a['postalCode']);
      } on ApiException {
        // Empty fields; the request still carries the address typed.
      }
    }
    return r;
  }

  void _reload() {
    setState(() {
      _key = UniqueKey();
    });
  }

  /// Sends one write and reloads; never queued, so a failure says nothing was saved.
  Future<bool> _send(Future<Object?> Function(ApiClient api) call, String fallback) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await call(AppScope.read(context).api);
      if (!mounted) return true;
      toast(context, 'Received.');
      _reload();
      return true;
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, fallback));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _ask(String year) async {
    final street = _street.text.trim(), unit = _unit.text.trim(), city = _city.text.trim(), postal = _postal.text.trim();
    if (street.isEmpty || city.isEmpty || postal.isEmpty) {
      toast(context, _errors['invalid_address']!);
      return;
    }
    final program = _program.text.trim(), note = _note.text.trim();
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    try {
      final sent = await _send(
          (api) => api.post('$_base/requests', {
                'schoolYear': year,
                'address': {'street': street, if (unit.isNotEmpty) 'unit': unit, 'city': city, 'postalCode': postal},
                if (program.isNotEmpty) 'program': program,
                if (note.isNotEmpty) 'note': note,
              }),
          'Couldn\'t send the request. Nothing was saved. Try again.');
      // Cleared even if the screen has reloaded since, so it isn't sent twice.
      if (sent) draft.clear(['program', 'note']);
    } finally {
      draft.sending = false;
    }
  }

  Future<void> _secondLook(String decisionId) async {
    final text = await promptText(context,
        title: 'Ask for a second look',
        text: 'Why should the district look again? The superintendent decides, and their answer stands.',
        label: 'Your note',
        action: 'Ask for a second look');
    if (text == null || !mounted) return;
    await _send((api) => api.post('$_base/decisions/${Uri.encodeComponent(decisionId)}/second-look', {'note': text}),
        'Couldn\'t send it. Nothing was saved. Try again.');
  }

  @override
  Widget build(BuildContext context) => InlineLoader<Json?>(
        key: _key,
        load: _load,
        builder: (context, r) => r == null ? const SizedBox.shrink() : _card(context, r),
      );

  Widget _card(BuildContext context, Json r) {
    final requests = objs(r['requests']), looks = objs(r['secondLooks']);
    final now = _schoolYearOf(DateTime.now());
    final years = [now, _nextYear(now)].where((y) => !requests.any((x) => x['schoolYear'] == y && x['status'] == 'received')).toList();
    final year = years.contains(_year) ? _year! : years.firstOrNull;
    final text = Theme.of(context).textTheme;
    return SectionCard(title: 'Bus for ${widget.name}', children: [
      if (requests.isEmpty && looks.isEmpty) Text('No bus request yet.', style: text.bodySmall),
      for (final x in looks) _item(context, x, 'Second look', x['askedAt']),
      for (final x in requests) _item(context, x, 'Request', x['requestedAt']),
      if (year != null) ...[
        const Divider(),
        Semantics(header: true, child: Text('Ask for the bus', style: text.titleSmall)),
        DropdownButtonFormField<String>(
          key: ValueKey(years.join()),
          initialValue: year,
          decoration: const InputDecoration(labelText: 'School year'),
          items: [
            for (final y in years) DropdownMenuItem(value: y, child: Text('${y == now ? 'This' : 'Next'} school year (${eligYear(y)})')),
          ],
          onChanged: (y) => setState(() => _draft.values['year'] = y),
        ),
        TextField(
            controller: _street,
            maxLength: 120,
            autofillHints: const [AutofillHints.streetAddressLine1],
            decoration: const InputDecoration(labelText: 'Street')),
        TextField(
            controller: _unit,
            maxLength: 40,
            autofillHints: const [AutofillHints.streetAddressLine2],
            decoration: const InputDecoration(labelText: 'Apartment or unit (optional)')),
        TextField(
            controller: _city, maxLength: 80, autofillHints: const [AutofillHints.addressCity], decoration: const InputDecoration(labelText: 'Town or city')),
        TextField(
            controller: _postal, maxLength: 12, autofillHints: const [AutofillHints.postalCode], decoration: const InputDecoration(labelText: 'Postal code')),
        TextField(
          controller: _program,
          maxLength: 80,
          decoration: const InputDecoration(
              labelText: 'Program at another site (optional)',
              helperText: 'Only if your child attends a district program at another school, like a career center. Use the name the school gives it.',
              helperMaxLines: 3),
        ),
        TextField(controller: _note, maxLength: 500, minLines: 2, maxLines: 4, decoration: const InputDecoration(labelText: 'Note for the school (optional)')),
        Text(
            'The address is used only to decide the bus. Your school\'s principal and vice principal and the superintendent see it. '
            'It\'s never sent outside EduOS, and EduOS never uses your location.',
            style: text.bodySmall),
        const SizedBox(height: 8),
        FilledButton(
          onPressed: _busy ? null : () => _ask(year),
          child: Text('Ask for the bus', semanticsLabel: 'Ask for the bus for ${widget.name}'),
        ),
      ],
    ]);
  }

  Widget _item(BuildContext context, Json x, String what, Object? at) {
    final text = Theme.of(context).textTheme;
    final answer = obj(x['answer']);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Divider(),
      Row(children: [
        Expanded(child: Text('$what for ${eligYear(str(x['schoolYear']))}', style: text.titleSmall)),
        _chip(x),
      ]),
      Text('${fmtDay(date(at))}${boolean(x['enteredBySchool']) ? ' · entered by the school' : ''}', style: text.bodySmall),
      const SizedBox(height: 4),
      Text(x['status'] == 'answered' ? str(x['words']) : 'Received. The school will answer here.'),
      if (answer['distanceMiles'] != null) Text('The school measured the walk at ${_miles(answer['distanceMiles'])}.', style: text.bodySmall),
      if (x['program'] != null) Text('Program: ${str(x['program'])}', style: text.bodySmall),
      if (x['note'] != null) Text('Your note: ${str(x['note'])}', style: text.bodySmall),
      if (boolean(x['secondLookAllowed']) && answer['decisionId'] != null) ...[
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : () => _secondLook(str(answer['decisionId'])),
          child: Text('Ask for a second look', semanticsLabel: 'Ask for a second look for ${widget.name}'),
        ),
      ],
    ]);
  }
}

const _managers = {'principal', 'superintendent'}; // a vice principal's session runs as 'principal'

/// The way in from the Transport tab, for the school's transport managers only.
class BusEligibilityEntry extends StatelessWidget {
  const BusEligibilityEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!_managers.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Transport eligibility', children: [
      const Text('Who rides the bus and why: requests waiting, each learner\'s decision, and riders without a current one. Read only here.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const BusEligibilityScreen())),
        icon: const Icon(Icons.fact_check_outlined),
        label: const Text('Open transport eligibility'),
      ),
    ]);
  }
}

/// The managers' read view: requests waiting, and riding without current eligibility (the superintendent
/// sees counts per school, then one school's list). A tap opens the learner's decisions.
// shortcut: no second looks list on the phone, so the superintendent sees and decides them on the web; add a read list here if superintendents ask for it.
class BusEligibilityScreen extends StatefulWidget {
  const BusEligibilityScreen({super.key});

  @override
  State<BusEligibilityScreen> createState() => _BusEligibilityScreenState();
}

class _BusEligibilityScreenState extends State<BusEligibilityScreen> {
  String? _school;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    // One section's failure leaves the other showing.
    Future<Json?> data(String path) async {
      try {
        return obj((await api.get(path))['data']);
      } on ApiException {
        return null;
      }
    }

    return Scaffold(
      appBar: AppBar(title: const Text('Transport eligibility')),
      body: Loader<List<Json?>>(
        load: () => Future.wait([data('/api/transport/eligibility/requests'), data('/api/transport/eligibility/riders-without-current')]),
        builder: (context, d, _) {
          final waiting = d[0], unmatched = d[1];
          final counts = unmatched == null ? null : unmatched['counts'] is List ? objs(unmatched['counts']) : null;
          final schoolName = {for (final c in counts ?? const <Json>[]) str(c['schoolId']): str(c['schoolName'])};
          final text = Theme.of(context).textTheme;
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text('Who rides the bus and why, one school year at a time. A decision never puts a learner on a bus or takes one off.', style: text.bodySmall),
            const SizedBox(height: 8),
            SectionCard(title: 'Requests waiting', children: [
              if (waiting == null)
                const EmptyState('Couldn\'t load the requests. Pull down to try again.')
              else if (objs(waiting['requests']).isEmpty)
                const EmptyState('No requests waiting. A family\'s request stays here until a decision is recorded for that school year.')
              else
                for (final r in objs(waiting['requests']))
                  _learner(context, r, [
                    if (r['grade'] != null) 'Grade ${str(r['grade'])}',
                    if (schoolName[str(r['schoolId'])] != null) schoolName[str(r['schoolId'])]!,
                    'for ${eligYear(str(r['schoolYear']))}',
                    if (r['program'] != null) 'program: ${str(r['program'])}',
                    boolean(r['enteredBySchool']) ? 'paper request' : 'from the family',
                    fmtDay(date(r['requestedAt'])),
                  ], note: strOrNull(r['note'])),
            ]),
            SectionCard(title: 'Riding without current eligibility', children: [
              Text('Riders with no decision for this school year, or a “not eligible” one. They stay on the bus until someone acts on the web.', style: text.bodySmall),
              if (unmatched == null)
                const EmptyState('Couldn\'t load the list. Pull down to try again.')
              else if (counts == null)
                ..._riders(context, objs(unmatched['riders']))
              else ...[
                if (counts.isEmpty) const EmptyState('No schools to show.'),
                for (final c in counts)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('${str(c['schoolName'])}: ${integer(c['riders'])} rider${integer(c['riders']) == 1 ? '' : 's'}'),
                    selected: _school == str(c['schoolId']),
                    trailing: integer(c['riders']) > 0 ? Icon(_school == str(c['schoolId']) ? Icons.expand_less : Icons.expand_more) : null,
                    onTap: integer(c['riders']) == 0
                        ? null
                        : () => setState(() {
                              _school = _school == str(c['schoolId']) ? null : str(c['schoolId']);
                            }),
                  ),
                if (_school != null)
                  InlineLoader<List<Json>>(
                    key: ValueKey(_school),
                    load: () async => objs(obj((await api.get('/api/transport/eligibility/riders-without-current?schoolId=${Uri.encodeQueryComponent(_school!)}'))['data'])['riders']),
                    builder: (context, list) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const Divider(),
                      Semantics(header: true, child: Text(schoolName[_school] ?? 'School', style: text.titleSmall)),
                      ..._riders(context, list),
                    ]),
                  ),
              ],
            ]),
            const Notice('Read only on the phone. Record decisions, change the rules or an address, enter a paper request, and put a learner on a bus or take them off on the web.'),
          ]);
        },
      ),
    );
  }

  List<Widget> _riders(BuildContext context, List<Json> list) => list.isEmpty
      ? const [EmptyState('Every rider has a current “eligible” decision.')]
      : [
          for (final r in list)
            _learner(context, r, [
              if (r['grade'] != null) 'Grade ${str(r['grade'])}',
              str(r['routeName']),
              '${r['status'] == 'not_eligible' ? 'not eligible' : 'no decision'} for ${eligYear(str(r['schoolYear']))}',
            ]),
        ];

  Widget _learner(BuildContext context, Json r, List<String> meta, {String? note}) => ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(str(r['name'])),
        subtitle: Text([meta.where((m) => m.isNotEmpty).join(' · '), if (note != null) 'Note: $note'].join('\n')),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
            builder: (_) => BusEligibilityLearnerScreen(studentId: str(r['studentId']), name: str(r['name'])))),
      );
}

/// One learner's decisions, read only: this school year's, then every one kept, newest first.
class BusEligibilityLearnerScreen extends StatelessWidget {
  const BusEligibilityLearnerScreen({super.key, required this.studentId, required this.name});
  final String studentId;
  final String name;

  String get _decisions => '/api/transport/eligibility/students/${Uri.encodeComponent(studentId)}/decisions';

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Scaffold(
      appBar: AppBar(title: Text('$name: the bus')),
      body: Loader<Json>(
        load: () async => obj((await api.get(_decisions))['data']),
        builder: (context, d, _) {
          final year = eligYear(str(d['schoolYear']));
          final current = d['current'] is Map ? obj(d['current']) : null;
          final all = objs(d['decisions']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'This school year ($year)', children: [
              Text(current == null ? 'No decision for $year yet.' : _managerWords(current)),
            ]),
            SectionCard(title: 'Decisions', children: [
              if (all.isEmpty) const EmptyState('No decisions yet. Record one on the web.'),
              for (final x in all)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${eligYear(str(x['schoolYear']))}: ${_managerWords(x)}'),
                  subtitle: Text('${str(x['decidedBy'], 'EduOS')}, ${fmtDay(date(x['decidedAt']))}'),
                ),
            ]),
            const Notice('Read only on the phone. Record a decision, see the home address or put a learner on a bus on the web.'),
          ]);
        },
      ),
    );
  }
}
