import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _managers = {'principal', 'superintendent'}; // a vice principal's session acts as 'principal'
final _time = RegExp(r'^([01]\d|2[0-3]):[0-5]\d$');
const _errors = {
  'route_name_taken': 'Another route at this school already has that name.',
  'run_in_progress': 'Today\'s run is under way. Make changes after it ends.',
  'route_change_refused': 'The route changed or today\'s run started while you were saving. Reload and try again.',
  'stop_change_refused': 'That change was refused. The stop may still have riders, today\'s run may be under way, or the route changed. Reload and try again.',
  'invalid_stop_change': 'The route\'s stops changed while you were saving. Reload and try again.',
  'stop_change_forbidden': 'You can\'t change this route\'s stops.',
  'route_not_found': 'That route isn\'t active any more.',
  'stop_not_found': 'That stop isn\'t on the route any more.',
  'route_has_riders': 'This route still has riders. Move them to another route first.',
  'invalid_route': 'Check the route\'s name and bus, then try again.',
  'invalid_stop': 'Check the stop\'s name, time and location, then try again.',
  'invalid_stop_order': 'The route\'s stops changed while you were saving. Reload and try again.',
  'retire_reason_required': 'Say why the route is being retired, in up to 500 characters.',
};
const _commentHint = 'A note for staff about the route. Don\'t name riders or students.';
const _placeHint = 'Type the stop\'s latitude and longitude, for example from a map app. Arrival notices for this stop start once it has a location.';

/// A stop's typed location (TRN-ETA); both null means none.
typedef _Place = ({double? lat, double? lng});

/// Both blank clears the location; otherwise both must be numbers in range. Returns the place or what to fix.
(_Place?, String?) _readPlace(String latText, String lngText) {
  final la = latText.trim(), lo = lngText.trim();
  if (la.isEmpty && lo.isEmpty) return ((lat: null, lng: null), null);
  if (la.isEmpty || lo.isEmpty) return (null, 'Type both the latitude and the longitude, or clear both.');
  final lat = double.tryParse(la), lng = double.tryParse(lo);
  if (lat == null || lng == null || !lat.isFinite || !lng.isFinite || lat.abs() > 90 || lng.abs() > 180) {
    return (null, 'Type a latitude from -90 to 90 and a longitude from -180 to 180.');
  }
  return ((lat: lat, lng: lng), null);
}

/// The optional comment for a change body (db/352): sent only when one is typed.
Map<String, Object?> _comment(String c) => c.isEmpty ? const {} : {'comment': c};

String _label(Json r) => '${str(r['bus_label'])} · ${str(r['name'])}';
String _when(Object? direction) => direction == 'am' ? 'Morning' : 'Afternoon';
String _hhmm(Object? t) => t == null ? 'no time' : (str(t).length > 5 ? str(t).substring(0, 5) : str(t)); // '07:20:00' -> '07:20'

/// What one history row says. Changes carry names, times, positions and a location's set/changed/cleared only (db/265, db/285, db/403).
String _changeText(Json c, String? stopName) {
  final x = obj(c['changes']);
  final stop = stopName == null ? 'A stop' : 'Stop $stopName';
  final name = obj(x['name']), bus = obj(x['bus_label']), time = obj(x['time']), position = obj(x['position']);
  final parts = [
    if (x.containsKey('name')) '${c['stopId'] == null ? 'Route' : 'Stop'} renamed from ${str(name['from'])} to ${str(name['to'])}',
    if (x.containsKey('bus_label')) 'Bus changed from ${str(bus['from'])} to ${str(bus['to'])}',
    if (x.containsKey('time')) '$stop time changed from ${_hhmm(time['from'])} to ${_hhmm(time['to'])}',
    if (x.containsKey('location')) '$stop location ${str(x['location'])}', // set, changed or cleared; never the numbers (db/403)
    if (c['kind'] == 'retired') 'Route retired',
    if (c['kind'] == 'stop_added') '$stop added at position ${str(position['to'])}',
    if (c['kind'] == 'stop_retired') '$stop retired from position ${str(position['from'])}',
    if (c['kind'] == 'stops_reordered') '$stop moved from position ${str(position['from'])} to ${str(position['to'])}',
  ];
  return parts.isEmpty ? 'Route changed' : parts.join('. ');
}

Future<void> _write(BuildContext context, Future<Object?> Function() call, String done, String fallback, VoidCallback refresh) async {
  try {
    await call();
    if (!context.mounted) return;
    toast(context, done);
    refresh();
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _errors[e.error] ?? fallback);
  }
}

/// A name, a second field (a bus, or an optional time) and an optional comment in one dialog. Returns null when cancelled.
/// With [location] (the stop editor) it also asks for the stop's latitude and longitude and returns them fourth.
Future<(String, String, String, _Place?)?> _twoFields(BuildContext context,
    {required String title, required String first, String firstValue = '', int firstMax = 120,
    required String second, String secondValue = '', int secondMax = 40, bool secondIsTime = false, _Place? location, required String action}) {
  final a = TextEditingController(text: firstValue), b = TextEditingController(text: secondValue), note = TextEditingController();
  final lat = TextEditingController(text: location?.lat?.toString() ?? ''), lng = TextEditingController(text: location?.lng?.toString() ?? '');
  String? error, placeError;
  return showDialog<(String, String, String, _Place?)>(
    context: context,
    builder: (context) => StatefulBuilder(
      builder: (context, setState) => AlertDialog(
        title: Text(title),
        scrollable: true,
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: a, maxLength: firstMax, decoration: InputDecoration(labelText: first)),
          TextField(
            controller: b,
            maxLength: secondMax,
            keyboardType: secondIsTime ? TextInputType.datetime : null,
            decoration: InputDecoration(labelText: second, helperText: secondIsTime ? '24-hour, like 07:30' : null, errorText: error),
          ),
          if (location != null) ...[
            TextField(
              controller: lat,
              keyboardType: const TextInputType.numberWithOptions(signed: true, decimal: true),
              decoration: const InputDecoration(labelText: 'Latitude (optional)'),
            ),
            TextField(
              controller: lng,
              keyboardType: const TextInputType.numberWithOptions(signed: true, decimal: true),
              decoration: InputDecoration(labelText: 'Longitude (optional)', errorText: placeError, errorMaxLines: 2),
            ),
            const Text(_placeHint),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () {
                  lat.clear();
                  lng.clear();
                  setState(() => placeError = null);
                },
                child: const Text('Clear location'),
              ),
            ),
          ],
          TextField(
            controller: note,
            maxLength: 500,
            minLines: 1,
            maxLines: 4,
            decoration: const InputDecoration(labelText: 'Comment (optional)', helperText: _commentHint, helperMaxLines: 2),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () {
              final x = a.text.trim(), y = b.text.trim();
              if (x.isEmpty) return;
              final (place, placeProblem) = location == null ? (null, null) : _readPlace(lat.text, lng.text);
              if (!secondIsTime && y.isEmpty) {
                setState(() => error = 'Enter a bus.');
              } else if (secondIsTime && y.isNotEmpty && !_time.hasMatch(y)) {
                setState(() => error = 'Enter a time like 07:30, or leave it blank.');
              } else if (placeProblem != null) {
                setState(() {
                  error = null;
                  placeError = placeProblem;
                });
              } else {
                Navigator.pop(context, (x, y, note.text.trim(), place));
              }
            },
            child: Text(action),
          ),
        ],
      ),
    ),
  );
}

/// TRN-01 (4.1): the way in to route and stop editing, on the Transport tab, for
/// principals (a vice principal acts as one) and the superintendent. Hidden for
/// everyone else, such as a dismissal crew member reading bus status.
class RouteStopsEntry extends StatelessWidget {
  const RouteStopsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!_managers.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Routes and stops', children: [
      const Text('Add and rename routes, put their stops in order, and retire what\'s no longer used.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const RouteStopsScreen())),
        icon: const Icon(Icons.alt_route),
        label: const Text('Manage routes and stops'),
      ),
    ]);
  }
}

/// Every route at the school (the district, for the superintendent), and a way to add one.
/// Stops carry place names, times and a location typed by hand for arrival notices (TRN-ETA): no rider is named.
/// Lists say only whether a stop has a location; the numbers show in the stop's edit dialog.
/// The API and the database decide every rule; this screen only asks.
class RouteStopsScreen extends StatefulWidget {
  const RouteStopsScreen({super.key});

  @override
  State<RouteStopsScreen> createState() => _RouteStopsScreenState();
}

class _RouteStopsScreenState extends State<RouteStopsScreen> {
  Key _key = UniqueKey();
  final _name = TextEditingController(), _bus = TextEditingController(), _stop = TextEditingController(), _stopTime = TextEditingController();
  String _direction = 'am';
  String? _school;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _bus, _stop, _stopTime]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<(List<Json>, List<Json>)> _load() async {
    final app = AppScope.read(context);
    final routes = objs((await app.api.get('/api/transport/routes'))['data']);
    final schools = app.me?.role == 'superintendent'
        ? objs((await app.api.get('/api/schools'))['data']).where((s) => s['status'] != 'inactive').toList()
        : <Json>[];
    return (routes, schools);
  }

  void _refresh() {
    if (mounted) setState(() => _key = UniqueKey());
  }

  Future<void> _add(String? schoolId) async {
    final time = _stopTime.text.trim();
    if (_name.text.trim().isEmpty || _bus.text.trim().isEmpty || _stop.text.trim().isEmpty) {
      toast(context, 'Enter the route name, the bus and the first stop.');
      return;
    }
    if (time.isNotEmpty && !_time.hasMatch(time)) {
      toast(context, 'Enter the first stop\'s time like 07:30, or leave it blank.');
      return;
    }
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    await _write(context, () => api.post('/api/transport/routes', {
          'name': _name.text.trim(),
          'busLabel': _bus.text.trim(),
          'direction': _direction,
          'stops': [{'name': _stop.text.trim(), if (time.isNotEmpty) 'time': time}],
          if (schoolId != null) 'schoolId': schoolId,
        }), 'Route added.', 'Couldn\'t add the route. Try again.', () {
      for (final c in [_name, _bus, _stop, _stopTime]) {
        c.clear();
      }
      _refresh();
    });
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _open(Json route) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RouteEditScreen(routeId: str(route['id']), title: _label(route))));
    _refresh();
  }

  @override
  Widget build(BuildContext context) {
    final superintendent = AppScope.of(context).me?.role == 'superintendent';
    return Scaffold(
      appBar: AppBar(title: const Text('Routes and stops')),
      body: Loader<(List<Json>, List<Json>)>(
        key: _key,
        load: _load,
        builder: (context, d, _) {
          final (routes, schools) = d;
          final names = {for (final s in schools) str(s['id']): str(s['name'])};
          final school = schools.any((s) => s['id'] == _school) ? _school : strOrNull(schools.firstOrNull?['id']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Routes', children: [
              const Text('Nothing changes while today\'s run is under way. Stops show place names, times and whether a location is set.'),
              if (routes.isEmpty) EmptyState(superintendent ? 'No routes are set up yet.' : 'No routes yet. Add one below.'),
              for (final r in routes)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(_label(r)),
                  subtitle: Text([
                    _when(r['direction']),
                    '${objs(r['stops']).length} stop${objs(r['stops']).length == 1 ? '' : 's'}',
                    if (superintendent) names[str(r['school_id'])] ?? 'School',
                  ].join(' · ')),
                  trailing: r['status'] == 'active' ? const Icon(Icons.chevron_right) : const StatusChip('retired', text: 'Retired', tone: ChipTone.info),
                  onTap: () => _open(r),
                ),
            ]),
            if (!superintendent || school != null)
              SectionCard(title: 'Add a route', children: [
                if (superintendent)
                  DropdownButtonFormField<String>(
                    initialValue: school,
                    decoration: const InputDecoration(labelText: 'School'),
                    items: [for (final s in schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name'])))],
                    onChanged: _busy ? null : (v) => setState(() => _school = v),
                  ),
                TextField(controller: _name, maxLength: 80, decoration: const InputDecoration(labelText: 'Route name')),
                TextField(controller: _bus, maxLength: 40, decoration: const InputDecoration(labelText: 'Bus')),
                DropdownButtonFormField<String>(
                  initialValue: _direction,
                  decoration: const InputDecoration(labelText: 'Time of day'),
                  items: const [DropdownMenuItem(value: 'am', child: Text('Morning')), DropdownMenuItem(value: 'pm', child: Text('Afternoon'))],
                  onChanged: _busy ? null : (v) => setState(() => _direction = v ?? _direction),
                ),
                TextField(controller: _stop, maxLength: 120, decoration: const InputDecoration(labelText: 'First stop')),
                TextField(
                  controller: _stopTime,
                  maxLength: 5,
                  keyboardType: TextInputType.datetime,
                  decoration: const InputDecoration(labelText: 'First stop time (optional)', helperText: '24-hour, like 07:30'),
                ),
                const Text('Choose the driver under Bus drivers once the route is added.'),
                const SizedBox(height: 8),
                FilledButton(onPressed: _busy ? null : () => _add(superintendent ? school : null), child: const Text('Add route')),
              ]),
          ]);
        },
      ),
    );
  }
}

/// One route: rename it, change its bus, add, edit, reorder and retire stops,
/// read its history and retire it. A retired route shows its history only.
class RouteEditScreen extends StatefulWidget {
  const RouteEditScreen({super.key, required this.routeId, required this.title});
  final String routeId;
  final String title;

  @override
  State<RouteEditScreen> createState() => _RouteEditScreenState();
}

class _RouteEditScreenState extends State<RouteEditScreen> {
  Key _key = UniqueKey();
  List<Json>? _history;
  bool _historyFailed = false;

  String get _base => '/api/transport/routes/${widget.routeId}';

  Future<Json?> _load() async {
    final routes = objs((await AppScope.read(context).api.get('/api/transport/routes'))['data']);
    return routes.where((r) => r['id'] == widget.routeId).firstOrNull;
  }

  void _refresh() {
    if (mounted) setState(() => _key = UniqueKey());
  }

  ApiClient get _api => AppScope.read(context).api;

  Future<void> _loadHistory() async {
    try {
      final list = objs((await _api.get('$_base/history'))['data']);
      if (!mounted) return;
      setState(() {
        _history = list;
        _historyFailed = false;
      });
    } on ApiException {
      if (!mounted) return;
      setState(() {
        _history = null;
        _historyFailed = true;
      });
    }
  }

  Future<void> _rename(Json route) async {
    final got = await _twoFields(context,
        title: 'Rename the route', first: 'Route name', firstValue: str(route['name']), firstMax: 80,
        second: 'Bus', secondValue: str(route['bus_label']), action: 'Save route');
    if (got == null || !mounted) return;
    await _write(context, () => _api.patch(_base, {'name': got.$1, 'busLabel': got.$2, ..._comment(got.$3)}), 'Route saved.', 'Couldn\'t save the route. Try again.', _refresh);
  }

  Future<void> _addStop() async {
    final got = await _twoFields(context, title: 'Add a stop', first: 'Stop name', second: 'Time (optional)', secondMax: 5, secondIsTime: true, action: 'Add stop');
    if (got == null || !mounted) return;
    await _write(context, () => _api.post('$_base/stops', {'name': got.$1, if (got.$2.isNotEmpty) 'time': got.$2, ..._comment(got.$3)}), 'Stop added.',
        'Couldn\'t add the stop. Try again.', _refresh);
  }

  Future<void> _editStop(Json stop) async {
    final _Place cur = (lat: (stop['lat'] as num?)?.toDouble(), lng: (stop['lng'] as num?)?.toDouble());
    final got = await _twoFields(context,
        title: 'Edit the stop', first: 'Stop name', firstValue: str(stop['name']),
        second: 'Time (optional)', secondValue: str(stop['time']), secondMax: 5, secondIsTime: true, location: cur, action: 'Save stop');
    if (got == null || !mounted) return;
    final place = got.$4 ?? cur;
    // The location goes only when it changed: both numbers, or both null to clear it.
    final moved = place.lat != cur.lat || place.lng != cur.lng;
    await _write(context, () => _api.patch('$_base/stops/${stop['id']}', {
          'name': got.$1,
          'time': got.$2.isEmpty ? null : got.$2,
          if (moved) ...{'lat': place.lat, 'lng': place.lng},
          ..._comment(got.$3),
        }), 'Stop saved.', 'Couldn\'t save the stop. Try again.', _refresh);
  }

  Future<void> _move(List<Json> stops, int i, int by) async {
    final ids = [for (final s in stops) str(s['id'])];
    final moved = ids[i];
    ids[i] = ids[i + by];
    ids[i + by] = moved;
    await _write(context, () => _api.put('$_base/stops/order', {'stopIds': ids}), 'Stop moved.', 'Couldn\'t move the stop. Try again.', _refresh);
  }

  Future<void> _retireStop(Json stop) async {
    if (!await confirm(context,
        title: 'Retire the stop ${str(stop['name'])}?',
        text: 'It leaves the route and the stops after it move up one place. A stop that still has riders can\'t be retired.',
        action: 'Retire stop',
        danger: true)) {
      return;
    }
    if (!mounted) return;
    await _write(context, () => _api.post('$_base/stops/${stop['id']}/retire'), 'Stop retired.', 'Couldn\'t retire the stop. Try again.', _refresh);
  }

  /// Retiring needs a reason, kept as the change's comment (db/352).
  Future<void> _retireRoute(Json route) async {
    final reason = await promptText(context,
        title: 'Retire ${_label(route)}?',
        text: 'The route stops running and can\'t be changed again. Its history stays. A route that still has riders can\'t be retired. $_commentHint',
        label: 'Why is it being retired?',
        action: 'Retire route');
    if (reason == null || !mounted) return;
    await _write(context, () => _api.post('$_base/retire', {'comment': reason}), 'Route retired.', 'Couldn\'t retire the route. Try again.', () {
      _history = null;
      _refresh();
    });
  }

  Widget _historyCard(List<Json> stops) {
    final names = {for (final s in stops) str(s['id']): str(s['name'])};
    return SectionCard(title: 'History', children: [
      OutlinedButton(onPressed: _loadHistory, child: Text(_history == null ? 'Show history' : 'Reload history')),
      if (_historyFailed) const Text('Couldn\'t load the history. Try again.'),
      if (_history != null)
        Semantics(
          liveRegion: true,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (_history!.isEmpty) const EmptyState('No changes yet.'),
            for (final c in _history!)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(_changeText(c, names[str(c['stopId'])])),
                subtitle: Text(() {
                  final at = DateTime.tryParse(str(c['changedAt']))?.toLocal();
                  final comment = strOrNull(c['comment']);
                  return '${comment == null ? '' : 'Comment: $comment\n'}${fmtDay(at)} ${fmtTime(at)} · ${str(c['changedBy'], 'EduOS')}';
                }()),
              ),
          ]),
        ),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: Loader<Json?>(
        key: _key,
        load: _load,
        builder: (context, route, _) {
          if (route == null) return ListView(children: const [EmptyState('That route isn\'t there any more.')]);
          final stops = objs(route['stops']); // active stops in position order, from the API
          if (route['status'] != 'active') {
            return ListView(padding: const EdgeInsets.all(16), children: [
              const Notice('This route is retired. A retired route can\'t be changed. Its history stays.'),
              _historyCard(stops),
            ]);
          }
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: _label(route), children: [
              Text('${_when(route['direction'])} · nothing changes while today\'s run is under way.'),
              const SizedBox(height: 8),
              OutlinedButton(onPressed: () => _rename(route), child: const Text('Rename or change bus')),
            ]),
            SectionCard(title: 'Stops', children: [
              if (stops.isEmpty) const EmptyState('This route has no stops. Add one below.'),
              for (final (i, s) in stops.indexed) ...[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${i + 1}. ${str(s['name'])}'),
                  subtitle: Text([strOrNull(s['time']) ?? 'No time', if (s['is_school'] == true) 'School', s['lat'] == null ? 'No location' : 'Location set'].join(' · ')),
                ),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  Semantics(
                    label: 'Move up: ${str(s['name'])}',
                    container: true,
                    excludeSemantics: true,
                    button: true,
                    enabled: i > 0,
                    child: TextButton(onPressed: i == 0 ? null : () => _move(stops, i, -1), child: const Text('Move up')),
                  ),
                  Semantics(
                    label: 'Move down: ${str(s['name'])}',
                    container: true,
                    excludeSemantics: true,
                    button: true,
                    enabled: i < stops.length - 1,
                    child: TextButton(onPressed: i == stops.length - 1 ? null : () => _move(stops, i, 1), child: const Text('Move down')),
                  ),
                  Semantics(
                    label: 'Edit stop ${str(s['name'])}',
                    container: true,
                    excludeSemantics: true,
                    button: true,
                    child: TextButton(onPressed: () => _editStop(s), child: const Text('Edit')),
                  ),
                  Semantics(
                    label: 'Retire stop ${str(s['name'])}',
                    container: true,
                    excludeSemantics: true,
                    button: true,
                    child: TextButton(onPressed: () => _retireStop(s), child: const Text('Retire')),
                  ),
                ]),
                const Divider(),
              ],
              FilledButton.tonal(onPressed: _addStop, child: const Text('Add a stop')),
              const Text('A new stop goes at the end. Move it up after adding it.'),
            ]),
            _historyCard(stops),
            SectionCard(title: 'Retire this route', children: [
              OutlinedButton(
                style: OutlinedButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
                onPressed: () => _retireRoute(route),
                child: const Text('Retire route'),
              ),
            ]),
          ]);
        },
      ),
    );
  }
}
