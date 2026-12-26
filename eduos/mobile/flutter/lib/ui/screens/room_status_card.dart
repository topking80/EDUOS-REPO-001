import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// Roles the server takes a room report from (REPORTER_ROLES in src/safety-rooms.js); a vice principal's session is 'principal'.
const roomReporterRoles = {'teacher', 'principal', 'sro', 'librarian', 'counselor', 'nurse', 'coach', 'maintenance', 'lunch_staff', 'school_secretary'};
const _statuses = {'secured': 'Secured', 'not_secured': 'Not secured', 'needs_help': 'Needs help', 'moved': 'We moved out'};
const _needs = {'medical': 'Medical', 'threat': 'Threat seen or heard', 'missing_student': 'Missing student', 'other': 'Other'};
const _tones = {'secured': ChipTone.good, 'not_secured': ChipTone.bad, 'needs_help': ChipTone.bad, 'moved': ChipTone.waiting};

String _roomName(Json r) => strOrNull(r['building']) == null ? str(r['name']) : '${str(r['name'])} (${str(r['building'])})';

/// SAFE-01: how my room stands during a live incident (GET my-room, POST room-status), as in the web app.
/// Like the roll call it is offline-safe: with no signal the report is kept on the phone and sent on reconnect,
/// and someone whose room list can't load can still say where they are.
class RoomStatusCard extends StatefulWidget {
  const RoomStatusCard({super.key, required this.incident});
  final Incident incident;

  @override
  State<RoomStatusCard> createState() => _RoomStatusCardState();
}

class _RoomStatusCardState extends State<RoomStatusCard> {
  Json? _data;
  bool _failed = false, _noList = false, _sending = false, _savedOnPhone = false;
  String _room = '';
  String? _status, _sentStatus;
  String _need = 'medical';
  DateTime? _sentAt;
  final _place = TextEditingController(), _students = TextEditingController(), _adults = TextEditingController(), _note = TextEditingController();

  String get _base => '/api/safety/incidents/${widget.incident.id}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in [_place, _students, _adults, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final d = obj((await AppScope.read(context).api.get('$_base/my-room'))['data']);
      if (!mounted) return;
      final last = obj(d['last']);
      setState(() {
        _data = d;
        _failed = _noList = false;
        final suggested = str(d['suggestedRoomId']);
        if (objs(d['rooms']).any((r) => str(r['id']) == suggested)) _room = suggested;
        _status ??= _statuses.containsKey(last['status']) ? str(last['status']) : null;
        if (_needs.containsKey(last['need'])) _need = str(last['need']);
        if (_place.text.isEmpty) _place.text = str(last['place']);
        _sentStatus = strOrNull(last['status']);
        _sentAt = date(last['at']);
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _failed = !e.isOffline;
        _noList = e.isOffline;
        if (e.isOffline) _data = const {};
      });
    }
  }

  Future<void> _send() async {
    final status = _status;
    if (status == null) return toast(context, 'Choose how your room stands.');
    if (_room.isEmpty && _place.text.trim().isEmpty) return toast(context, 'Say where you are.');
    final counts = <String, int>{};
    for (final (key, field, max) in [('students', _students, 500), ('adults', _adults, 50)]) {
      final text = field.text.trim();
      if (text.isEmpty) continue;
      final n = int.tryParse(text);
      if (n == null || n < 0 || n > max) return toast(context, 'Enter a number of $key from 0 to $max.');
      counts[key] = n;
    }
    setState(() => _sending = true);
    final app = AppScope.read(context);
    try {
      final sent = await app.api.post('$_base/room-status', {
        'status': status,
        if (status == 'needs_help') 'need': _need,
        ...counts,
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
        if (_room.isNotEmpty) 'roomId': _room else 'place': _place.text.trim(),
      });
      if (!mounted) return;
      setState(() {
        _sentStatus = status;
        _sentAt = DateTime.now();
        _savedOnPhone = sent.queued;
        _note.clear();
      });
      if (sent.queued) {
        await app.refreshStatus();
        if (mounted) toast(context, 'Room status saved on this phone. It sends as soon as you\'re back online.');
      } else {
        toast(context, status == 'needs_help' || status == 'not_secured' ? 'Sent. The office and the SRO were alerted.' : 'Sent.');
      }
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t send. Try again.');
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  /// The shelter area for this hazard: the chosen room's, or the school's default away from a room.
  String? _shelter(Json d) {
    if (strOrNull(d['hazard']) == null) return null;
    final a = obj(_room.isEmpty ? d['defaultArea'] : objs(d['rooms']).firstWhere((r) => str(r['id']) == _room)['shelter']);
    final label = str(d['hazardLabel']);
    if (strOrNull(a['area']) == null) return '$label: no shelter area is set for this room. Follow the school\'s plan.';
    return '$label: your shelter area is ${str(a['area'])}${strOrNull(a['route']) == null ? '' : '. ${str(a['route'])}'}.';
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    if (d == null) {
      return SectionCard(title: 'My room', children: [
        if (_failed) ...[
          const Text('Couldn\'t load your room.'),
          TextButton(onPressed: _load, child: const Text('Retry')),
        ] else
          const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator())),
      ]);
    }
    final sentStatus = _sentStatus, shelter = _shelter(d);
    return SectionCard(title: 'My room', children: [
      if (sentStatus != null) ...[
        StatusChip(sentStatus, text: _statuses[sentStatus] ?? sentStatus, tone: _tones[sentStatus]),
        const SizedBox(height: 4),
      ],
      Text(sentStatus == null
          ? 'Tell the office how your room stands. Send again whenever it changes.'
          : _savedOnPhone
              ? 'Saved on this phone ${fmtTime(_sentAt)}. It sends as soon as you\'re back online.'
              : 'Sent ${fmtTime(_sentAt)}. Send again whenever it changes.'),
      if (_noList) ...[
        const Notice('You\'re offline, so the room list can\'t load. Say where you are instead.'),
        TextButton(onPressed: _load, child: const Text('Retry')),
      ],
      if (shelter != null) Semantics(liveRegion: true, child: Notice(shelter)),
      if (objs(d['rooms']).isNotEmpty)
        DropdownButtonFormField<String>(
          initialValue: _room,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Room'),
          items: [
            for (final r in objs(d['rooms'])) DropdownMenuItem(value: str(r['id']), child: Text(_roomName(r))),
            const DropdownMenuItem(value: '', child: Text('Somewhere else')),
          ],
          onChanged: _sending ? null : (v) => setState(() => _room = v ?? ''),
        ),
      if (_room.isEmpty)
        TextField(controller: _place, maxLength: 80, decoration: const InputDecoration(labelText: 'Where are you?', hintText: 'Gym, hallway B, bus loop', counterText: '')),
      const SizedBox(height: 12),
      Semantics(
        container: true,
        label: 'Room status',
        child: Wrap(spacing: 8, runSpacing: 8, children: [
          for (final e in _statuses.entries)
            ChoiceChip(label: Text(e.value), selected: _status == e.key, onSelected: _sending ? null : (_) => setState(() => _status = e.key)),
        ]),
      ),
      if (_status == 'needs_help')
        DropdownButtonFormField<String>(
          initialValue: _need,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'What help?'),
          items: [for (final e in _needs.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
          onChanged: _sending ? null : (v) => setState(() => _need = v ?? _need),
        ),
      Row(children: [
        Expanded(child: TextField(controller: _students, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Students with me'))),
        const SizedBox(width: 12),
        Expanded(child: TextField(controller: _adults, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Adults'))),
      ]),
      TextField(controller: _note, maxLength: 200, decoration: const InputDecoration(labelText: 'Note (optional, no student names)', counterText: '')),
      const SizedBox(height: 12),
      FilledButton.icon(
        style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
        onPressed: _sending ? null : _send,
        icon: const Icon(Icons.check),
        label: const Text('Send room status'),
      ),
    ]);
  }
}

/// SAFE-01: every room's latest report, for leads and school resource officers (GET /api/safety/incidents/:id/rooms).
class RoomBoardCard extends StatefulWidget {
  const RoomBoardCard({super.key, required this.incidentId});
  final String incidentId;

  @override
  State<RoomBoardCard> createState() => _RoomBoardCardState();
}

class _RoomBoardCardState extends State<RoomBoardCard> {
  Key _key = UniqueKey();

  @override
  Widget build(BuildContext context) => InlineLoader<Json>(
        key: _key,
        load: () async => obj((await AppScope.read(context).api.get('/api/safety/incidents/${widget.incidentId}/rooms'))['data']),
        builder: (context, d) {
          final t = obj(d['totals']), rooms = objs(d['rooms']);
          return SectionCard(title: 'Rooms', children: [
            Row(children: [
              Expanded(child: Text('${integer(t['reported'])} of ${integer(t['rooms'])} rooms reported')),
              IconButton(tooltip: 'Refresh rooms', icon: const Icon(Icons.refresh), onPressed: () => setState(() => _key = UniqueKey())),
            ]),
            Wrap(runSpacing: 12, children: [
              for (final (k, label, warn) in [
                ('needs_help', 'need help', true),
                ('not_secured', 'not secured', true),
                ('secured', 'secured', false),
                ('moved', 'moved out', false),
                ('waiting', 'not heard from', true),
              ])
                SizedBox(width: 104, child: StatTile(integer(t[k]), label, warnWhenPositive: warn)),
            ]),
            if (rooms.isEmpty) const EmptyState('No rooms are set up for this school. Staff can still report where they are.'),
            for (final r in rooms) _row(context, r, obj(r['report'])),
            Text('Rooms report themselves; EduOS doesn\'t track anyone\'s location.', style: Theme.of(context).textTheme.bodySmall),
          ]);
        },
      );

  Widget _row(BuildContext context, Json room, Json report) {
    final status = strOrNull(report['status']);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(_roomName(room), style: const TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 4),
        if (status == null)
          const StatusChip('expected', text: 'Not heard from')
        else ...[
          StatusChip(status, text: status == 'needs_help' ? 'Needs help: ${_needs[report['need']] ?? 'Other'}' : _statuses[status] ?? status, tone: _tones[status]),
          Text([
            if (report['students'] != null) '${integer(report['students'])} students',
            if (report['adults'] != null) '${integer(report['adults'])} adults',
            str(report['by']),
            fmtTime(date(report['at'])),
            if (strOrNull(report['note']) != null) str(report['note']),
          ].join(' · '), style: Theme.of(context).textTheme.bodySmall),
        ],
      ]),
    );
  }
}
