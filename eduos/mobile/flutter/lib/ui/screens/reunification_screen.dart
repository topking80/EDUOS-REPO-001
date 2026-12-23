import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _staff = {'superintendent', 'principal', 'vice_principal', 'teacher', 'nurse', 'counselor', 'sro'};
const _leads = {'superintendent', 'principal', 'vice_principal'};
const _methods = {'photo_id', 'pickup_pass', 'known_to_staff'};

class ReunificationScreen extends StatefulWidget {
  const ReunificationScreen({super.key});

  @override
  State<ReunificationScreen> createState() => _ReunificationScreenState();
}

class _ReunificationScreenState extends State<ReunificationScreen> {
  Key _key = UniqueKey();
  String? _eventId;
  String? _schoolId;
  String? _studentId;
  String? _runId;
  bool _busy = false;
  final _site = TextEditingController();
  final _returnNote = TextEditingController();
  final Map<String, TextEditingController> _recordNotes = {};
  final Map<String, String> _adultIds = {};
  final Map<String, String> _verificationMethods = {};
  final Set<String> _idCheckedRecords = {};
  final Set<String> _custodyAcknowledgedRecords = {};

  @override
  void dispose() {
    _site.dispose();
    _returnNote.dispose();
    for (final controller in _recordNotes.values) {
      controller.dispose();
    }
    super.dispose();
  }

  void _reload() => setState(() => _key = UniqueKey());

  Future<void> _post(String path, Map<String, Object?> values, String success) async {
    if (_busy) return;
    final body = Map<String, Object?>.fromEntries(values.entries.where((entry) =>
        entry.value != null && entry.value != ''));
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, success);
      _reload();
    } on ApiException catch (error) {
      if (!mounted) return;
      toast(context, switch (error.error) {
        'custody_order_acknowledgement_required' => 'Acknowledge the custody order first.',
        'records_still_open' => 'Resolve open records before closing.',
        'adult_not_eligible' => 'Choose another authorized adult.',
        'invalid_note' => 'Enter a note of 500 characters or fewer.',
        'invalid_transition' => 'This record has already changed.',
        'forbidden' => 'Your role cannot make this change.',
        'not_found' => 'That record is no longer available.',
        _ when error.isOffline => 'You’re offline. This needs a connection.',
        _ => 'Could not save this handoff.',
      });
      _reload();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final role = app.me?.role ?? '';
    final lead = _leads.contains(role);
    if (!_staff.contains(role) && role != 'driver') {
      return const Scaffold(body: EmptyState('This workspace is not available for your role.'));
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Reunification and bus handoff')),
      body: role == 'driver' ? _driverBody(app.api) : _staffBody(app.api, role, lead),
    );
  }

  Widget _staffBody(ApiClient api, String role, bool lead) => Loader<List<Json>>(
        key: _key,
        load: () async {
          if (role == 'superintendent' && _schoolId == null) return <Json>[];
          final response = role == 'superintendent'
              ? await api.get('/api/reunification/events?schoolId=$_schoolId')
              : await api.get('/api/reunification/events');
          return objs(response['data']);
        },
        builder: (context, events, _) => ListView(padding: const EdgeInsets.all(16), children: [
          if (lead) SectionCard(title: 'Open a reunification event', children: [
            if (role == 'superintendent') _schoolPicker(api),
            TextField(controller: _site, maxLength: 120, onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'Site label')),
            FilledButton(onPressed: _busy || _site.text.trim().isEmpty ||
                (role == 'superintendent' && _schoolId == null) ? null : () =>
                _post('/api/reunification/events', {'siteLabel': _site.text.trim(), if (role == 'superintendent') 'schoolId': _schoolId}, 'Event opened.'), child: const Text('Open event')),
          ]),
          SectionCard(title: 'Reunification events', children: [
            if (events.isEmpty) const EmptyState('No events to display.'),
            for (final event in events) ListTile(
              title: Text(str(event['site_label'])),
              subtitle: Text('${str(event['status'])} · ${integer(event['record_count'])} students'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => setState(() => _eventId = str(event['id'])),
            ),
          ]),
          if (_eventId != null) _eventDetail(api, lead),
          _busStaff(api),
        ]),
      );

  Widget _schoolPicker(ApiClient api) => FutureBuilder<Map<String, Object?>>(
        future: api.get('/api/schools'),
        builder: (context, snapshot) {
          final schools = objs(snapshot.data?['data']).where((school) => school['status'] != 'inactive').toList();
          return DropdownButtonFormField<String>(initialValue: _schoolId,
            decoration: const InputDecoration(labelText: 'School'),
            items: [for (final school in schools) DropdownMenuItem(value: str(school['id']), child: Text(str(school['name'])))],
            onChanged: (value) => setState(() {
              _schoolId = value;
              _eventId = null;
              _studentId = null;
              _key = UniqueKey();
            }));
        },
      );

  Widget _eventDetail(ApiClient api, bool lead) => Loader<Json>(
        key: ValueKey('$_key-$_eventId'),
        load: () async => obj((await api.get('/api/reunification/events/$_eventId'))['data']),
        builder: (context, event, _) {
          final records = objs(event['records']);
          final active = event['status'] == 'active';
          final open = records.any((r) => {'accounted', 'guardian_verified'}.contains(r['status']));
          return SectionCard(title: str(event['site_label']), children: [
            if (active) ...[
              _studentPicker(api, str(event['school_id'])),
              FilledButton.tonal(onPressed: _busy || _studentId == null ? null : () =>
                  _post('/api/reunification/events/$_eventId/records', {'studentId': _studentId}, 'Student accounted.'), child: const Text('Account student')),
            ],
            for (final record in records) _recordActions(record, api),
            if (lead && active) FilledButton.tonal(onPressed: _busy || open ? null : () =>
                _post('/api/reunification/events/$_eventId/close', const {}, 'Event closed.'), child: const Text('Close event')),
            if (lead && open) const Text('Resolve accounted and verified records before closing.'),
          ]);
        },
      );

  Widget _recordActions(Json record, ApiClient api) {
    final id = str(record['id']);
    final status = str(record['status']);
    final note = _recordNotes.putIfAbsent(id, TextEditingController.new);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ListTile(title: Text(str(record['display_name'], 'Student')), subtitle: Text(status)),
      if (status == 'accounted') _adultChoices(api, str(record['student_id']), id, false),
      if (status == 'guardian_verified') _releaseControl(api, str(record['student_id']), id),
      if (status == 'accounted' || status == 'guardian_verified') ...[
        TextField(controller: note, maxLength: 500, onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'Exception or transfer note')),
        Wrap(spacing: 8, children: [for (final action in ['exception', 'transfer']) OutlinedButton(
          onPressed: _busy || note.text.trim().isEmpty ? null : () => _post('/api/reunification/records/$id/$action', {'note': note.text.trim()}, 'Record updated.'),
          child: Text('Record $action'))]),
      ],
    ]);
  }

  Widget _studentPicker(ApiClient api, String schoolId) => FutureBuilder<Map<String, Object?>>(
        future: api.get('/api/students?schoolId=$schoolId&limit=200'),
        builder: (context, snapshot) {
          final students = objs(snapshot.data?['data']);
          final studentIds = students.map((student) => str(student['id'])).toSet();
          final selected = studentIds.contains(_studentId) ? _studentId : null;
          return DropdownButtonFormField<String>(initialValue: selected,
            decoration: const InputDecoration(labelText: 'Student'),
            items: [for (final student in students) DropdownMenuItem(value: str(student['id']), child: Text(str(student['display_name'])))],
            onChanged: (value) => setState(() => _studentId = value));
        },
      );

  Widget _busStaff(ApiClient api) => Loader<List<Json>>(
        key: ValueKey('$_key-bus'),
        load: () async {
          final data = obj((await api.get('/api/transport/today'))['data']);
          final routes = objs(data['routes']).where((route) => obj(route['run'])['status'] == 'in_progress').toList();
          final riders = objs(data['riders']).where((rider) => rider['run_id'] != null && rider['run_status'] == 'in_progress').toList();
          if (routes.isNotEmpty) return routes;
          final runIds = riders.map((rider) => str(rider['run_id'])).toSet();
          return [for (final id in runIds) {
            'run': {'id': id, 'status': 'in_progress'},
            'name': riders.firstWhere((rider) => rider['run_id'] == id)['route_name'],
            'riders': riders.where((rider) => rider['run_id'] == id).toList(),
          }];
        },
        builder: (context, routes, _) {
          final route = routes.where((item) => str(obj(item['run'])['id']) == _runId).firstOrNull ??
              (routes.isEmpty ? null : routes.first);
          if (route == null) return const SectionCard(title: 'Bus handoff', children: [EmptyState('No active runs available.')]);
          final run = obj(route['run']);
          return SectionCard(title: 'Bus handoff', children: [
            DropdownButtonFormField<String>(initialValue: str(run['id']), decoration: const InputDecoration(labelText: 'Active run'),
              items: [for (final item in routes) DropdownMenuItem(value: str(obj(item['run'])['id']), child: Text('${str(item['school_name'])} · ${str(item['name'])}'))],
              onChanged: (value) => setState(() {
                _runId = value;
                _studentId = null;
              })),
            if (objs(route['riders']).isNotEmpty)
              DropdownButtonFormField<String>(decoration: const InputDecoration(labelText: 'Student'),
                items: [for (final rider in objs(route['riders'])) DropdownMenuItem(value: str(rider['id']), child: Text(str(rider['display_name'])))],
                onChanged: (value) => setState(() => _studentId = value))
            else
              _studentPicker(api, str(route['school_id'])),
            FilledButton.tonal(onPressed: _busy || _studentId == null ? null : () => _post(
              '/api/transport/handoffs', {'runId': run['id'], 'studentId': _studentId}, 'Student boarded.'), child: const Text('Board student')),
            FutureBuilder<Map<String, Object?>>(
              future: api.get('/api/transport/handoffs?runId=${str(run['id'])}'),
              builder: (context, snapshot) {
                final handoffs = objs(snapshot.data?['data']);
                return Column(children: [
                  for (final handoff in handoffs.where((row) => row['status'] == 'boarded'))
                    ListTile(title: Text(str(handoff['display_name'], 'Student')), subtitle: const Text('Boarded'),
                      trailing: TextButton(onPressed: _busy ? null : () => _post(
                        '/api/transport/handoffs/${str(handoff['id'])}/return',
                        {'note': _returnNote.text.trim()}, 'Student returned to school.'), child: const Text('Return'))),
                  TextField(controller: _returnNote, maxLength: 500, onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'Return note (optional)')),
                ]);
              },
            ),
          ]);
        },
      );

  Widget _releaseControl(ApiClient api, String studentId, String recordId) => FutureBuilder<Json>(
        future: api.get('/api/reunification/events/$_eventId/adults?studentId=$studentId'),
        builder: (context, snapshot) {
          final data = obj(snapshot.data?['data']);
          final custodyRequired = data['custodyOrderOnFile'] == true;
          final custodyAcknowledged = _custodyAcknowledgedRecords.contains(recordId);
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (snapshot.connectionState != ConnectionState.done) const LinearProgressIndicator(),
            if (custodyRequired) CheckboxListTile(value: custodyAcknowledged,
              onChanged: (value) => setState(() {
                if (value == true) {
                  _custodyAcknowledgedRecords.add(recordId);
                } else {
                  _custodyAcknowledgedRecords.remove(recordId);
                }
              }),
              title: const Text('Custody order acknowledged')),
            FilledButton(onPressed: _busy || snapshot.hasError ||
                (custodyRequired && !custodyAcknowledged) ? null : () => _post(
              '/api/reunification/records/$recordId/release',
              custodyRequired ? {'custodyAcknowledged': true} : const {}, 'Student released.'),
              child: const Text('Release to adult')),
          ]);
        },
      );

  Widget _adultChoices(ApiClient api, String studentId, String recordId, bool transport) => FutureBuilder<Json>(
        future: api.get(transport
            ? '/api/transport/handoffs/$recordId/adults'
            : '/api/reunification/events/$_eventId/adults?studentId=$studentId'),
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) return const LinearProgressIndicator();
          if (snapshot.hasError) return const Text('Could not load authorized adults.');
          final data = obj(snapshot.data?['data']);
          final adults = objs(data['adults']).where((adult) => adult['eligible'] == true).toList();
          final choices = adults.map((adult) => str(adult['id'])).toSet();
          final adultId = _adultIds[recordId];
          final selected = choices.contains(adultId) ? adultId : null;
          final method = _verificationMethods[recordId];
          final idChecked = _idCheckedRecords.contains(recordId);
          final custodyAcknowledged = _custodyAcknowledgedRecords.contains(recordId);
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            DropdownButtonFormField<String>(initialValue: selected, decoration: const InputDecoration(labelText: 'Authorized adult'),
              items: [for (final adult in adults) DropdownMenuItem(value: str(adult['id']), child: Text('${str(adult['name'])} · ${str(adult['relationship'])}'))],
              onChanged: (value) => setState(() {
                if (value == null) {
                  _adultIds.remove(recordId);
                } else {
                  _adultIds[recordId] = value;
                }
              })),
            if (!transport) ...[
              DropdownButtonFormField<String>(initialValue: method, decoration: const InputDecoration(labelText: 'Verification method'),
                items: [for (final method in _methods) DropdownMenuItem(value: method, child: Text(method.replaceAll('_', ' ')))],
                onChanged: (value) => setState(() {
                  if (value == null) {
                    _verificationMethods.remove(recordId);
                  } else {
                    _verificationMethods[recordId] = value;
                  }
                })),
              CheckboxListTile(value: idChecked, onChanged: (value) => setState(() {
                if (value == true) {
                  _idCheckedRecords.add(recordId);
                } else {
                  _idCheckedRecords.remove(recordId);
                }
              }), title: const Text('ID checked')),
              if (data['custodyOrderOnFile'] == true)
                CheckboxListTile(value: custodyAcknowledged, onChanged: (value) => setState(() {
                  if (value == true) {
                    _custodyAcknowledgedRecords.add(recordId);
                  } else {
                    _custodyAcknowledgedRecords.remove(recordId);
                  }
                }), title: const Text('Custody order acknowledged')),
              FilledButton(onPressed: _busy || selected == null || method == null || !idChecked ||
                  (data['custodyOrderOnFile'] == true && !custodyAcknowledged) ? null : () => _post(
                '/api/reunification/records/$recordId/verify', {
                  'pickupAdultId': selected, 'verificationMethod': method, 'idChecked': true,
                  if (data['custodyOrderOnFile'] == true) 'custodyAcknowledged': true,
                }, 'Adult verified.'), child: const Text('Verify adult')),
            ] else ...[
              DropdownButtonFormField<String>(decoration: const InputDecoration(labelText: 'Verification method'),
                items: [for (final method in _methods) DropdownMenuItem(value: method, child: Text(method.replaceAll('_', ' ')))],
                onChanged: (value) => setState(() {
                  if (value == null) {
                    _verificationMethods.remove(recordId);
                  } else {
                    _verificationMethods[recordId] = value;
                  }
                })),
              CheckboxListTile(value: idChecked, onChanged: (value) => setState(() {
                if (value == true) {
                  _idCheckedRecords.add(recordId);
                } else {
                  _idCheckedRecords.remove(recordId);
                }
              }), title: const Text('ID checked')),
              if (data['custodyOrderOnFile'] == true)
                CheckboxListTile(value: custodyAcknowledged, onChanged: (value) => setState(() {
                  if (value == true) {
                    _custodyAcknowledgedRecords.add(recordId);
                  } else {
                    _custodyAcknowledgedRecords.remove(recordId);
                  }
                }), title: const Text('Custody order acknowledged')),
              FilledButton(onPressed: _busy || selected == null || method == null || !idChecked ||
                  (data['custodyOrderOnFile'] == true && !custodyAcknowledged) ? null : () => _post(
                '/api/transport/handoffs/$recordId/release', {
                  'pickupAdultId': selected, 'verificationMethod': method, 'idChecked': true,
                  if (data['custodyOrderOnFile'] == true) 'custodyAcknowledged': true,
                }, 'Student released.'), child: const Text('Release to adult')),
            ],
          ]);
        },
      );

  Widget _driverBody(ApiClient api) => Loader<List<Json>>(
        key: _key,
        load: () async {
          final routes = objs(obj((await api.get('/api/transport/today'))['data'])['routes']);
          final runs = routes.where((r) => obj(r['run'])['status'] == 'in_progress').toList();
          final handoffs = <Json>[];
          for (final route in runs) {
            handoffs.addAll(objs((await api.get('/api/transport/handoffs?runId=${obj(route['run'])['id']}'))['data']));
          }
          return handoffs;
        },
        builder: (context, handoffs, _) => ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Bus handoffs', children: [
            if (handoffs.isEmpty) const EmptyState('No handoffs on active runs.'),
            for (final handoff in handoffs) Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              ListTile(title: Text(str(handoff['display_name'], 'Student')), subtitle: Text(str(handoff['status']))),
              if (handoff['status'] == 'boarded') _adultChoices(api, str(handoff['student_id']), str(handoff['id']), true),
            ]),
          ]),
        ]),
      );
}
