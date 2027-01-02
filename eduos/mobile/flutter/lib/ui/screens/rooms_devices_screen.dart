// APP-04: the school leader's Rooms & devices tab on the phone, with what the
// web's Rooms & devices view gives a principal (DEV-01, DEV-02, ROOM-01,
// SAFE-03): ask district IT for a classroom device, put approved ones in rooms,
// edit or retire them, keep rooms and their timetables, see who is paired with
// a room and end it, read a room's roll, and set shelter areas. Only district
// IT approves devices or makes device keys, so neither is here. The server
// decides every write; a vice principal sees timetables read-only, as on the
// web. A door QR poster is shown on the phone once, to screenshot and print:
// the phone has no print step.
import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/paging.dart';
import '../widgets.dart';
import 'it_admin_screens.dart' show deviceCapText, deviceKindCaps, deviceKindText;
import 'media_center_screen.dart';

const _views = {'all': 'All devices', 'rooms': 'Rooms', 'paired': 'Paired now', 'shelter': 'Shelter areas'};
const _status = {
  'pending': ('expected', 'Waiting for district IT'),
  'approved': ('approved', 'Approved'),
  'rejected': ('rejected', 'Not approved'),
  'retired': ('rejected', 'Retired'),
};
const _events = {
  'requested': 'Asked for', 'registered': 'Registered', 'approved': 'Approved', 'rejected': 'Not approved',
  'changed': 'Changed', 'placed': 'Put in', 'removed': 'Taken out of', 'retired': 'Retired',
};
const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

String _enc(Object? id) => Uri.encodeComponent(str(id));
List<String> _list(Object? v) => [for (final x in (v is List ? v : const [])) str(x)];
String _caps(Json d) => _list(d['capabilities']).map((c) => deviceCapText[c] ?? c).join(', ');
String _days(List<String> ds) => ds.length == 5 && ['1', '2', '3', '4', '5'].every(ds.contains)
    ? 'Weekdays'
    : ds.length == 7
        ? 'Every day'
        : [for (final d in ds) if ((int.tryParse(d) ?? 0) >= 1 && (int.tryParse(d) ?? 0) <= 7) _weekdays[int.parse(d) - 1]].join(', ');
String _slot(Json x) => [
      '${_days(_list(x['weekdays']))} · ${str(x['starts'])}–${str(x['ends'])}',
      if (x['course'] != null) str(x['course']),
      if (x['label'] != null) str(x['label']),
    ].join(' · ');

enum _Saved { yes, unsure, no }

/// Sends one write and says how it went. An answer that never came (offline,
/// a timeout or a server error) may still have been saved, and a 409 or 404
/// means someone changed it first: both read the data again.
Future<_Saved> _send(BuildContext context, Future<Json> Function() call, String Function(Json data) done, String failure,
    [Map<String, String> errors = const {}]) async {
  try {
    final data = await call();
    if (context.mounted) toast(context, done(data));
    return _Saved.yes;
  } on ApiException catch (e) {
    if (!context.mounted) return _Saved.no;
    final known = errors[e.error];
    if (known != null) {
      toast(context, known);
      return _Saved.no;
    }
    if (e.isOffline || e.status >= 500) {
      toast(context, 'We couldn\'t confirm whether that was saved. Check before trying again.');
      return _Saved.unsure;
    }
    if (e.status == 409 || e.status == 404) {
      toast(context, e.status == 409 ? 'Someone changed this at the same time. Here\'s the latest.' : 'That isn\'t on the list any more. Here\'s the latest.');
      return _Saved.unsure;
    }
    toast(context, e.status == 403 ? 'Your role can\'t make this change.' : failure);
    return _Saved.no;
  }
}

class RoomsDevicesScreen extends StatefulWidget {
  const RoomsDevicesScreen({super.key});

  @override
  State<RoomsDevicesScreen> createState() => _RoomsDevicesScreenState();
}

class _RoomsDevicesScreenState extends State<RoomsDevicesScreen> {
  String _view = 'all';
  int _reloads = 0;
  bool _busy = false;
  String _hazard = 'tornado';

  void _reload() => setState(() => _reloads++);

  Future<Json> _load() async {
    final api = AppScope.read(context).api;
    switch (_view) {
      case 'paired':
        return {'pairings': objs((await api.get('/api/pairings'))['data'])};
      case 'shelter':
        return obj((await api.get('/api/safety/shelter-areas'))['data']);
      case 'rooms':
        return {'rooms': objs((await api.get('/api/rooms'))['data'])};
      default:
        final (rooms, devices) = await (api.get('/api/rooms'), allPages(api, Uri.parse('/api/devices'), serverCap: 2000)).wait;
        return {'rooms': objs(rooms['data']), 'devices': devices.rows, 'devicesIncomplete': devices.incomplete};
    }
  }

  Future<void> _write(Future<Json> Function() call, String Function(Json data) done, String failure, [Map<String, String> errors = const {}]) async {
    if (_busy) return;
    setState(() => _busy = true);
    final saved = await _send(context, call, done, failure, errors);
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (saved != _Saved.no) _reloads++;
    });
  }

  Future<void> _post(String path, String done, String failure, [Map<String, Object?> body = const {}]) =>
      _write(() async => obj((await AppScope.read(context).api.post(path, body)).json?['data']), (_) => done, failure);

  Future<void> _open(Widget page) async {
    final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => page));
    if (changed == true && mounted) _reload();
  }

  // ---- devices ----

  Future<void> _place(Json d, List<Json> rooms) async {
    final mine = rooms.where((r) => str(r['schoolId']) == str(d['schoolId'])).toList();
    var pick = mine.any((r) => str(r['id']) == str(d['roomId'])) ? str(d['roomId']) : '';
    final roomId = await showDialog<String>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, set) => AlertDialog(
          title: Text('Room for ${str(d['name'])}'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (mine.isEmpty) const Text('Add a room first (Rooms).'),
            DropdownButtonFormField<String>(
              initialValue: pick,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Room'),
              items: [
                const DropdownMenuItem(value: '', child: Text('Not in a room')),
                for (final r in mine) DropdownMenuItem(value: str(r['id']), child: Text(str(r['name']))),
              ],
              onChanged: (v) => set(() => pick = v ?? ''),
            ),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, pick), child: const Text('Save')),
          ],
        ),
      ),
    );
    if (roomId == null || !mounted) return;
    await _post('/api/devices/${_enc(d['id'])}/place', roomId.isEmpty ? 'Taken out of the room.' : 'Placed.', 'Couldn\'t move it.', {'roomId': roomId.isEmpty ? null : roomId});
  }

  Future<void> _history(Json d) async {
    List<Json> events;
    try {
      events = objs((await AppScope.read(context).api.get('/api/devices/${_enc(d['id'])}/events'))['data']);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. EduOS needs a connection to show school data.' : 'Couldn\'t load its history.');
      return;
    }
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('History: ${str(d['name'])}'),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (events.isEmpty) const Text('Nothing yet.'),
              for (final e in events)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(const {'placed', 'removed'}.contains(e['event'])
                      ? '${_events[e['event']]} ${str(e['detail'], 'a room')}'
                      : _events[e['event']] ?? str(e['event'])),
                  subtitle: Text([
                    '${str(e['by'])} · ${fmtDay(date(e['at']))} ${fmtTime(date(e['at']))}',
                    if (e['detail'] != null && !const {'placed', 'removed'}.contains(e['event'])) str(e['detail']),
                  ].join('\n')),
                ),
            ]),
          ),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close'))],
      ),
    );
  }

  Future<void> _retire(Json d) async {
    final name = str(d['name']);
    if (!await confirm(context, title: 'Retire $name?', text: 'It leaves its room and can\'t be controlled. Its history is kept.', action: 'Retire', danger: true)) return;
    if (!mounted) return;
    await _post('/api/devices/${_enc(d['id'])}/retire', 'Retired.', 'Couldn\'t retire it.');
  }

  Widget _device(Json d, List<Json> rooms) {
    final name = str(d['name']);
    final s = _status[d['status']];
    final approved = d['status'] == 'approved';
    final placeLabel = d['room'] == null ? 'Put in a room' : 'Move';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(name, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text([
          [
            deviceKindText[d['kind']] ?? str(d['kind']),
            [str(d['maker']), str(d['model'])].where((x) => x.isNotEmpty).join(' '),
            if (d['serial'] != null) 'SN ${d['serial']}',
            if (d['room'] != null) 'in ${d['room']}',
          ].where((x) => x.isNotEmpty).join(' · '),
          'Can: ${_caps(d)}',
          if (d['note'] != null) 'District IT: ${d['note']}',
        ].join('\n')),
        trailing: s == null ? null : StatusChip(s.$1, text: s.$2),
      ),
      Wrap(spacing: 8, runSpacing: 4, children: [
        if (approved) OutlinedButton(onPressed: _busy ? null : () => _place(d, rooms), child: Text(placeLabel, semanticsLabel: '$placeLabel: $name')),
        OutlinedButton(onPressed: _busy ? null : () => _open(_DeviceForm(device: d)), child: Text('Edit', semanticsLabel: 'Edit: $name')),
        OutlinedButton(onPressed: _busy ? null : () => _history(d), child: Text('History', semanticsLabel: 'History: $name')),
        OutlinedButton(onPressed: _busy ? null : () => _retire(d), child: Text('Retire', semanticsLabel: 'Retire: $name')),
      ]),
      const Divider(),
    ]);
  }

  List<Widget> _devicesView(Json data) {
    final devices = objs(data['devices']), rooms = objs(data['rooms']);
    return [
      SectionCard(title: 'Devices', children: [
        if (data['devicesIncomplete'] == true) Notice('Showing ${devices.length} devices. The rest didn’t load.'),
        if (devices.isEmpty) const EmptyState('No devices yet. Ask district IT for one below.'),
        for (final d in devices) _device(d, rooms),
        FilledButton.icon(
          icon: const Icon(Icons.add),
          label: const Text('Ask for a device'),
          onPressed: _busy ? null : () => _open(const _DeviceForm()),
        ),
      ]),
    ];
  }

  // ---- rooms ----

  Future<void> _archive(Json r) async {
    final name = str(r['name']);
    final ok = await confirm(context,
        title: 'Archive $name?', text: objs(r['devices']).isNotEmpty ? 'Its devices leave the room and stay approved.' : 'It leaves the list.', action: 'Archive', danger: true);
    if (!ok || !mounted) return;
    await _post('/api/rooms/${_enc(r['id'])}/archive', 'Archived.', 'Couldn\'t archive it.');
  }

  // The server shows a door QR once and keeps only its fingerprint, so the poster opens straight after it's made.
  Future<void> _doorQr(Json r) async {
    final name = str(r['name']);
    if (r['doorQr'] == true &&
        !await confirm(context, title: 'New door QR for $name?', text: 'The old poster stops working. Print the new one.', action: 'Make a new one', danger: true)) {
      return;
    }
    if (!mounted) return;
    Json? poster;
    await _write(() async => obj((await AppScope.read(context).api.post('/api/rooms/${_enc(r['id'])}/door-qr', const {})).json?['data']), (d) {
      poster = d;
      return 'Door QR made.';
    }, 'Couldn\'t make it.');
    final made = poster;
    if (made == null || !mounted) return;
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _DoorPosterPage(room: name, data: made)));
  }

  Widget _room(Json r) {
    final name = str(r['name']);
    final doorLabel = r['doorQr'] == true ? 'New door QR' : 'Door QR';
    final devices = objs(r['devices']);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(name, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text([
          [
            if (r['kind'] == 'media_center') 'Media center',
            if (r['building'] != null) str(r['building']),
            if (r['capacity'] != null) '${r['capacity']} seats',
          ].join(' · '),
          devices.isEmpty ? 'No devices yet.' : devices.map((d) => str(d['name'])).join(', '),
        ].where((x) => x.isNotEmpty).join('\n')),
      ),
      Wrap(spacing: 8, runSpacing: 4, children: [
        OutlinedButton(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _TimetablePage(room: r))),
          child: Text('Timetable', semanticsLabel: 'Timetable: $name')),
        OutlinedButton(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
            builder: (_) => Scaffold(appBar: AppBar(title: Text('$name: roll')), body: MediaCenterScreen(roomId: str(r['id']))),
          )),
          child: Text('Roll', semanticsLabel: 'Roll: $name'),
        ),
        OutlinedButton(onPressed: _busy ? null : () => _doorQr(r), child: Text(doorLabel, semanticsLabel: '$doorLabel: $name')),
        OutlinedButton(onPressed: _busy ? null : () => _open(_RoomForm(room: r)), child: Text('Edit', semanticsLabel: 'Edit room: $name')),
        OutlinedButton(onPressed: _busy ? null : () => _archive(r), child: Text('Archive', semanticsLabel: 'Archive room: $name')),
      ]),
      const Divider(),
    ]);
  }

  List<Widget> _roomsView(Json data) {
    final rooms = objs(data['rooms']);
    return [
      SectionCard(title: 'Rooms', children: [
        if (rooms.isEmpty) const EmptyState('No rooms yet. Add one below.'),
        for (final r in rooms) _room(r),
        FilledButton.icon(icon: const Icon(Icons.add), label: const Text('Add a room'), onPressed: _busy ? null : () => _open(const _RoomForm())),
      ]),
    ];
  }

  // ---- paired now ----

  Future<void> _endPairing(Json p) async {
    final who = '${str(p['room'])}: ${str(p['teacher'])}';
    if (!await confirm(context, title: 'End the pairing for $who?', text: 'Their device stops controlling the room until they pair again.', action: 'End pairing')) return;
    if (!mounted) return;
    await _post('/api/pairings/${_enc(p['id'])}/end', 'Ended.', 'Couldn\'t end it.');
  }

  List<Widget> _pairedView(Json data) {
    final list = objs(data['pairings']);
    return [
      SectionCard(title: 'Paired now', children: [
        if (list.isEmpty) const EmptyState('No one is paired with a room right now.'),
        for (final p in list)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${str(p['room'])}: ${str(p['teacher'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
            subtitle: Text('${str(p['controller'])} · paired at ${fmtTime(date(p['pairedAt']))} · until ${fmtTime(date(p['until']))}'),
            trailing: OutlinedButton(
              onPressed: _busy ? null : () => _endPairing(p),
              child: Text('End pairing', semanticsLabel: 'End pairing: ${str(p['room'])}, ${str(p['teacher'])}'),
            ),
          ),
      ]),
    ];
  }

  // ---- shelter areas ----

  List<Widget> _shelterView(Json d) {
    final hazards = objs(d['hazards']);
    if (hazards.isNotEmpty && !hazards.any((x) => str(x['key']) == _hazard)) _hazard = str(hazards.first['key']);
    final canEdit = d['canEdit'] == true;
    final me = AppScope.read(context).me;
    Widget row(String label, String? roomId, Json areas) {
      final cur = obj(areas[_hazard]);
      return _ShelterRow(
        key: ValueKey('$_hazard/${roomId ?? 'default'}/$_reloads'),
        label: label,
        current: cur,
        placeholder: roomId == null ? 'e.g. Interior hallway, ground floor' : 'Use the school default',
        canEdit: canEdit,
        draftId: 'shelter/${me?.userId}/${me?.schoolId}/$_hazard/${roomId ?? 'default'}',
        onSave: !canEdit || _busy
            ? null
            : (draft, area) => _write(
                  () async {
                    final saved = obj((await AppScope.read(context).api.put('/api/safety/shelter-areas', {'roomId': roomId, 'hazard': _hazard, 'area': area}))['data']);
                    draft.values['from'] = area; // so words typed after this save outlive the reload
                    return saved;
                  },
                  (_) => area.isEmpty ? 'Cleared.' : 'Saved.',
                  'Couldn\'t save it (2 to 120 characters).',
                ),
      );
    }

    return [
      SectionCard(title: 'Shelter areas', children: [
        const Text('Where each room goes for each hazard. During a shelter, staff see their room\'s area and the room\'s screen shows it. A room without its own area uses the school default.'),
        const SizedBox(height: 8),
        DropdownButtonFormField<String>(
          initialValue: hazards.any((x) => str(x['key']) == _hazard) ? _hazard : null,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Hazard'),
          items: [for (final x in hazards) DropdownMenuItem(value: str(x['key']), child: Text(str(x['label'])))],
          onChanged: (v) => setState(() => _hazard = v ?? _hazard),
        ),
        const SizedBox(height: 8),
        row('School default', null, obj(d['defaults'])),
        for (final r in objs(d['rooms'])) row(r['building'] == null ? str(r['name']) : '${r['name']} (${r['building']})', str(r['id']), obj(r['areas'])),
      ]),
    ];
  }

  @override
  // The drafts sit above the Loader, which is new after every save and view change.
  Widget build(BuildContext context) => KeepDrafts(
          child: Loader<Json>(
        key: ValueKey('$_view/$_reloads'),
        load: _load,
        builder: (context, data, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          const Text('Ask district IT to approve a classroom device, then put it in a room. Changing what a device can do needs approving again. '
              'Student devices can be locked or pointed at a link; no one can view their screens.'),
          const SizedBox(height: 8),
          Semantics(
            container: true,
            label: 'Show',
            child: Wrap(spacing: 8, runSpacing: 4, children: [
              for (final e in _views.entries)
                ChoiceChip(label: Text(e.value), selected: _view == e.key, onSelected: (_) => setState(() => _view = e.key)),
            ]),
          ),
          const SizedBox(height: 12),
          ...switch (_view) {
            'rooms' => _roomsView(data),
            'paired' => _pairedView(data),
            'shelter' => _shelterView(data),
            _ => _devicesView(data),
          },
        ]),
      ));
}

/// A door QR poster, shown once. The web prints it; a phone can't, so it says to screenshot it now.
class _DoorPosterPage extends StatelessWidget {
  const _DoorPosterPage({required this.room, required this.data});
  final String room;
  final Json data;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Door QR: $room')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Semantics(header: true, child: Text('Scan in: $room', style: Theme.of(context).textTheme.headlineSmall, textAlign: TextAlign.center)),
          const SizedBox(height: 12),
          Center(child: QrMatrix([for (final x in (data['qr'] is List ? data['qr'] as List : const [])) '$x'], semanticLabel: 'QR code to scan into $room', size: 280)),
          const SizedBox(height: 12),
          const Text('Students and staff scan this with the EduOS app or the phone camera.', textAlign: TextAlign.center),
          if (data['note'] != null) Notice(str(data['note'])),
          const Notice('EduOS can\'t print from a phone. Take a screenshot now and print it. To print from a computer instead, make a new door QR on the web: this one then stops working.'),
        ]),
      );
}

/// One shelter-area line. What is typed is kept in a draft, so it outlives a reload.
class _ShelterRow extends StatefulWidget {
  const _ShelterRow({super.key, required this.label, required this.current, required this.placeholder, required this.canEdit, required this.draftId, required this.onSave});

  final String label, placeholder, draftId;
  final Json current;
  final bool canEdit;
  final Future<void> Function(Draft draft, String area)? onSave;

  @override
  State<_ShelterRow> createState() => _ShelterRowState();
}

class _ShelterRowState extends State<_ShelterRow> {
  late final Draft _draft;
  late final String _field;
  TextEditingController get _area => _draft.text(_field);

  @override
  void initState() {
    super.initState();
    _draft = Draft.of(context, widget.draftId);
    // An area changed on the server replaces what was typed, so old words don't overwrite it.
    // A read-only row only ever shows the server's words.
    final from = str(widget.current['area']);
    var version = _draft.values['version'] as int? ?? 0;
    final replace = !widget.canEdit || _draft.values['from'] != from;
    // A new box rather than new words in the old one, which the row being replaced may still be listening to.
    if (replace) version++;
    _field = 'area/$version';
    if (replace) {
      _draft.values['version'] = version;
      _draft.values['from'] = from;
      _area.text = from;
    }
  }

  @override
  Widget build(BuildContext context) {
    final save = widget.onSave;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: TextField(
              controller: _area,
              enabled: save != null,
              maxLength: 120,
              decoration: InputDecoration(labelText: widget.label, hintText: widget.placeholder),
            ),
          ),
          if (save != null) ...[
            const SizedBox(width: 8),
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: OutlinedButton(onPressed: () => save(_draft, _area.text.trim()), child: Text('Save', semanticsLabel: 'Save: ${widget.label}')),
            ),
          ],
        ]),
        // Staff act on the saved area during a shelter, so typed words must not pass for it.
        ListenableBuilder(
          listenable: _area,
          builder: (context, _) {
            final saved = str(widget.current['area']);
            if (_area.text.trim() == saved) return const SizedBox.shrink();
            return Text(saved.isEmpty ? 'Not saved yet.' : 'Not saved yet. Staff see: $saved',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error));
          },
        ),
        if (widget.current['setBy'] != null)
          Text('Set by ${widget.current['setBy']} · ${fmtDay(date(widget.current['setAt']))}', style: Theme.of(context).textTheme.bodySmall),
      ]),
    );
  }
}

/// Asking district IT for a device, or changing one. Pops true once the server has (or may have) it.
class _DeviceForm extends StatefulWidget {
  const _DeviceForm({this.device});
  final Json? device;

  @override
  State<_DeviceForm> createState() => _DeviceFormState();
}

class _DeviceFormState extends State<_DeviceForm> {
  late final Json? _d = widget.device;
  late String _kind = deviceKindCaps.containsKey(_d?['kind']) ? str(_d!['kind']) : 'display';
  late final Set<String> _caps = _d == null ? {...deviceKindCaps[_kind]!} : {..._list(_d['capabilities'])};
  late final _name = TextEditingController(text: str(_d?['name']));
  late final _maker = TextEditingController(text: str(_d?['maker']));
  late final _model = TextEditingController(text: str(_d?['model']));
  late final _serial = TextEditingController(text: str(_d?['serial']));
  final _form = GlobalKey<FormState>();
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _maker, _model, _serial]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();

  Future<void> _submit() async {
    if (_busy || !(_form.currentState?.validate() ?? false)) return;
    final caps = [for (final c in deviceKindCaps[_kind]!) if (_caps.contains(c)) c];
    if (caps.isEmpty) {
      toast(context, 'Choose at least one thing teachers can do.');
      return;
    }
    // A school's own request: the server files it under the leader's school, so no schoolId is sent.
    final body = {'kind': _kind, 'name': _name.text.trim(), 'maker': _opt(_maker), 'model': _opt(_model), 'serial': _opt(_serial), 'capabilities': caps};
    setState(() => _busy = true);
    final api = AppScope.read(context).api;
    final saved = await _send(
      context,
      () async => _d == null ? obj((await api.post('/api/devices', body)).json?['data']) : obj((await api.put('/api/devices/${_enc(_d['id'])}', body))['data']),
      (r) => r['status'] == 'pending' ? 'Sent to district IT for approval.' : 'Saved.',
      'Couldn\'t save the device.',
      const {'already_exists': 'That serial number is already registered.'},
    );
    if (!mounted) return;
    if (saved == _Saved.no) {
      setState(() => _busy = false);
    } else {
      Navigator.pop(context, true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final editing = _d != null;
    Widget field(TextEditingController c, String label, {bool required = false, String? hint}) => TextFormField(
          controller: c,
          maxLength: 80,
          decoration: InputDecoration(labelText: label, hintText: hint),
          validator: required ? (v) => (v ?? '').trim().isEmpty ? 'Enter a name.' : null : null,
        );
    return Scaffold(
      appBar: AppBar(title: Text(editing ? 'Edit ${str(_d['name'])}' : 'Ask for a device')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          DropdownButtonFormField<String>(
            initialValue: _kind,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Kind'),
            items: [for (final e in deviceKindText.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            // The kind can't change once asked for, as on the web.
            onChanged: editing
                ? null
                : (v) => setState(() {
                      _kind = v ?? _kind;
                      _caps
                        ..clear()
                        ..addAll(deviceKindCaps[_kind]!);
                    }),
          ),
          const SizedBox(height: 8),
          field(_name, 'Name', required: true, hint: 'e.g. Front board'),
          field(_maker, 'Maker (optional)'),
          field(_model, 'Model (optional)'),
          field(_serial, 'Serial number (optional)'),
          Semantics(header: true, child: Text('What teachers can do with it', style: Theme.of(context).textTheme.titleSmall)),
          for (final c in deviceKindCaps[_kind]!)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              title: Text(deviceCapText[c] ?? c),
              value: _caps.contains(c),
              onChanged: (v) => setState(() => v == true ? _caps.add(c) : _caps.remove(c)),
            ),
          if (_d?['status'] == 'approved') const Notice('Changing anything but the name sends it back to district IT and out of its room.'),
          const SizedBox(height: 12),
          FilledButton(onPressed: _busy ? null : _submit, child: Text(editing ? 'Save' : 'Ask district IT')),
        ]),
      ),
    );
  }
}

/// Adding or changing a room. Pops true once the server has (or may have) it.
class _RoomForm extends StatefulWidget {
  const _RoomForm({this.room});
  final Json? room;

  @override
  State<_RoomForm> createState() => _RoomFormState();
}

class _RoomFormState extends State<_RoomForm> {
  late final Json? _r = widget.room;
  late String _kind = _r?['kind'] == 'media_center' ? 'media_center' : 'classroom';
  late final _name = TextEditingController(text: str(_r?['name']));
  late final _building = TextEditingController(text: str(_r?['building']));
  late final _seats = TextEditingController(text: str(_r?['capacity']));
  final _form = GlobalKey<FormState>();
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _building, _seats]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || !(_form.currentState?.validate() ?? false)) return;
    final seats = _seats.text.trim();
    final body = {
      'name': _name.text.trim(),
      'kind': _kind,
      'building': _building.text.trim().isEmpty ? null : _building.text.trim(),
      'capacity': seats.isEmpty ? null : int.parse(seats),
    };
    setState(() => _busy = true);
    final api = AppScope.read(context).api;
    final saved = await _send(
      context,
      () async => _r == null ? obj((await api.post('/api/rooms', body)).json?['data']) : obj((await api.put('/api/rooms/${_enc(_r['id'])}', body))['data']),
      (_) => 'Saved.',
      'Couldn\'t save the room.',
      const {'already_exists': 'There\'s already a room with that name.'},
    );
    if (!mounted) return;
    if (saved == _Saved.no) {
      setState(() => _busy = false);
    } else {
      Navigator.pop(context, true);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(_r == null ? 'Add a room' : 'Edit ${str(_r['name'])}')),
        body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            TextFormField(
              controller: _name,
              maxLength: 80,
              decoration: const InputDecoration(labelText: 'Room name or number'),
              validator: (v) => (v ?? '').trim().isEmpty ? 'Enter a room name or number.' : null,
            ),
            DropdownButtonFormField<String>(
              initialValue: _kind,
              decoration: const InputDecoration(labelText: 'Kind of room'),
              items: const [DropdownMenuItem(value: 'classroom', child: Text('Classroom')), DropdownMenuItem(value: 'media_center', child: Text('Media center'))],
              onChanged: (v) => setState(() => _kind = v ?? _kind),
            ),
            const SizedBox(height: 8),
            TextFormField(controller: _building, maxLength: 80, decoration: const InputDecoration(labelText: 'Building (optional)')),
            TextFormField(
              controller: _seats,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Seats (optional)'),
              validator: (v) {
                final t = (v ?? '').trim();
                final n = int.tryParse(t);
                return t.isEmpty || (n != null && n >= 1 && n <= 1000) ? null : 'Enter a number from 1 to 1000.';
              },
            ),
            const SizedBox(height: 12),
            FilledButton(onPressed: _busy ? null : _submit, child: Text(_r == null ? 'Add' : 'Save')),
          ]),
        ),
      );
}

/// Who is timetabled in a room. A teacher can pair their own phone or laptop
/// with the room's devices only then. Only the principal changes it.
class _TimetablePage extends StatefulWidget {
  const _TimetablePage({required this.room});
  final Json room;

  @override
  State<_TimetablePage> createState() => _TimetablePageState();
}

class _TimetablePageState extends State<_TimetablePage> {
  int _reloads = 0;
  bool _busy = false;
  String? _teacher;
  String _course = '';
  final Set<int> _daysOn = {1, 2, 3, 4, 5};
  TimeOfDay _starts = const TimeOfDay(hour: 8, minute: 0), _ends = const TimeOfDay(hour: 9, minute: 0);
  final _label = TextEditingController();

  String get _id => _enc(widget.room['id']);

  @override
  void dispose() {
    _label.dispose();
    super.dispose();
  }

  static String _hhmm(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

  Future<(List<Json>, List<Json>)> _load(bool vp) async {
    final api = AppScope.read(context).api;
    if (vp) return (objs((await api.get('/api/rooms/$_id/timetable'))['data']), const <Json>[]);
    final (slots, teachers) = await (api.get('/api/rooms/$_id/timetable'), api.get('/api/rooms/$_id/teachers')).wait;
    return (objs(slots['data']), objs(teachers['data']));
  }

  Future<void> _write(Future<Json> Function() call, String done, String failure, [Map<String, String> errors = const {}]) async {
    if (_busy) return;
    setState(() => _busy = true);
    final saved = await _send(context, call, (_) => done, failure, errors);
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (saved != _Saved.no) _reloads++;
      if (saved == _Saved.yes) _label.clear();
    });
  }

  Future<void> _remove(Json x) async {
    if (!await confirm(context, title: 'Remove ${str(x['teacher'])} at ${str(x['starts'])}?', text: 'Any pairing from this time ends too.', action: 'Remove', danger: true)) return;
    if (!mounted) return;
    await _write(() async => obj((await AppScope.read(context).api.post('/api/room-timetable/${_enc(x['id'])}/end')).json?['data']), 'Removed.', 'Couldn\'t remove it.');
  }

  Future<void> _add() async {
    if (_teacher == null) return toast(context, 'Choose a teacher.');
    if (_daysOn.isEmpty) return toast(context, 'Choose at least one day.');
    if (_hhmm(_ends).compareTo(_hhmm(_starts)) <= 0) return toast(context, 'The end has to be after the start.');
    final body = {
      'teacherId': _teacher,
      'courseId': _course.isEmpty ? null : _course,
      'weekdays': (_daysOn.toList()..sort()),
      'starts': _hhmm(_starts),
      'ends': _hhmm(_ends),
      'label': _label.text.trim().isEmpty ? null : _label.text.trim(),
    };
    await _write(() async => obj((await AppScope.read(context).api.post('/api/rooms/$_id/timetable', body)).json?['data']), 'Added.', 'Couldn\'t add it.', const {
      'invalid_slot': 'Check the days and times.',
      'teacher_at_this_school_required': 'Choose a teacher at this school.',
      'course_of_this_teacher_required': 'Choose one of this teacher\'s courses, or no course.',
      'principal_only': 'Only the principal sets room timetables.',
    });
  }

  Future<void> _pickTime(bool start) async {
    final t = await showTimePicker(context: context, initialTime: start ? _starts : _ends, helpText: start ? 'Starts' : 'Ends');
    if (t != null && mounted) setState(() => start ? _starts = t : _ends = t);
  }

  Widget _addForm(List<Json> teachers) {
    final courses = objs(teachers.where((t) => str(t['id']) == _teacher).firstOrNull?['courses']);
    return SectionCard(title: 'Add a time', children: [
      if (teachers.isEmpty) const Text('No teachers at this school yet.'),
      DropdownButtonFormField<String>(
        initialValue: _teacher,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Teacher'),
        hint: const Text('Choose a teacher…'),
        items: [for (final t in teachers) DropdownMenuItem(value: str(t['id']), child: Text(str(t['name'])))],
        onChanged: (v) => setState(() {
          _teacher = v;
          _course = '';
        }),
      ),
      DropdownButtonFormField<String>(
        key: ValueKey('course/$_teacher'),
        initialValue: _course,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Course (its class list is the room\'s roll)'),
        items: [
          const DropdownMenuItem(value: '', child: Text('No course')),
          for (final c in courses) DropdownMenuItem(value: str(c['id']), child: Text(str(c['title']))),
        ],
        onChanged: (v) => setState(() => _course = v ?? ''),
      ),
      const SizedBox(height: 8),
      Semantics(header: true, child: Text('Days', style: Theme.of(context).textTheme.titleSmall)),
      Wrap(spacing: 8, runSpacing: 4, children: [
        for (var d = 1; d <= 7; d++)
          FilterChip(
            label: Text(_weekdays[d - 1]),
            selected: _daysOn.contains(d),
            onSelected: (on) => setState(() => on ? _daysOn.add(d) : _daysOn.remove(d)),
          ),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 4, children: [
        OutlinedButton.icon(icon: const Icon(Icons.schedule), onPressed: () => _pickTime(true), label: Text('Starts ${_hhmm(_starts)}')),
        OutlinedButton.icon(icon: const Icon(Icons.schedule), onPressed: () => _pickTime(false), label: Text('Ends ${_hhmm(_ends)}')),
      ]),
      TextField(controller: _label, maxLength: 80, decoration: const InputDecoration(labelText: 'Class or period (optional)', hintText: 'e.g. Period 1 · Math 3')),
      FilledButton(onPressed: _busy || teachers.isEmpty ? null : _add, child: const Text('Add')),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final vp = AppScope.of(context).me?.isVicePrincipal ?? false;
    return Scaffold(
        appBar: AppBar(title: Text('Timetable: ${str(widget.room['name'])}')),
        body: Loader<(List<Json>, List<Json>)>(
          key: ValueKey(_reloads),
          load: () => _load(vp),
          builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(children: [
              Text(vp
                  ? 'Only the principal sets room timetables.'
                  : 'A teacher can pair their own phone or laptop with this room\'s devices only while they\'re timetabled here (from ten minutes before).'),
              if (d.$1.isEmpty) const EmptyState('No one is timetabled here yet.'),
              for (final x in d.$1)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(x['teacher']), style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text(_slot(x)),
                  trailing: vp
                      ? null
                      : OutlinedButton(
                          onPressed: _busy ? null : () => _remove(x),
                          child: Text('Remove', semanticsLabel: 'Remove: ${str(x['teacher'])} ${str(x['starts'])}'),
                        ),
                ),
            ]),
            if (!vp) _addForm(d.$2),
          ]),
        ),
    );
  }
}
