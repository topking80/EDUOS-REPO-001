import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

// Other staff may have a personal list. This screen is only for the district office.
bool canReadDistrictFollowups(Me? me) =>
    me != null && me.inDistrict && me.districtId.isNotEmpty && me.userId.isNotEmpty &&
    me.schoolId == null && me.role == 'superintendent' && me.membershipRole == 'superintendent';

class DistrictFollowupsScreen extends StatelessWidget {
  const DistrictFollowupsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    return Scaffold(
      appBar: AppBar(title: const Text('District follow-ups')),
      body: me != null && canReadDistrictFollowups(me)
          ? _Followups(key: ValueKey((me.userId, me.districtId, app.currentContextMembershipId)))
          : const Center(child: Text('Choose a district superintendent profile to view follow-ups.')),
    );
  }
}

const _states = {'open': 'Open', 'in_progress': 'In progress', 'done': 'Done', 'cancelled': 'Cancelled'};

const _filters = {'active': 'Active', ..._states, 'all': 'All statuses'};

String _failure(Object e) => switch (e is ApiException ? e.error : null) {
  'follow_up_names_a_student' => "Leave students' names and numbers out of follow-ups.",
  'owner_must_be_district_staff' => 'Choose a staff member as the owner.',
  _ => "That didn't save. Check your connection and try again.",
};

class _Followups extends StatefulWidget {
  const _Followups({super.key});

  @override
  State<_Followups> createState() => _FollowupsState();
}

class _FollowupsState extends State<_Followups> {
  String _filter = 'active';
  int _added = 0;
  bool _saving = false;

  // The same moves as the web tracker. Never queued offline.
  Future<void> _set(String id, Map<String, Object?> body, String message, Future<void> Function() reload) async {
    if (_saving) return;
    _saving = true;
    final api = AppScope.of(context).api;
    try {
      await api.patch('/api/cos/followups/$id', body);
      if (mounted) toast(context, message);
      await reload();
    } on Object catch (e) {
      if (mounted) toast(context, _failure(e));
    } finally {
      _saving = false;
    }
  }

  List<Widget> _actions(Json row, Future<void> Function() reload) {
    final id = row['id'];
    if (id is! String || id.isEmpty) return const [];
    final status = row['status'];
    final active = status == 'open' || status == 'in_progress';
    Future<void> close(String to, String title, String label, String message) async {
      final note = await promptText(context, title: title, label: label, action: 'Save');
      if (note != null && mounted) await _set(id, {'status': to, 'closeNote': note}, message, reload);
    }
    Widget button(String text, VoidCallback onPressed) => OutlinedButton(
        style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)), onPressed: onPressed, child: Text(text));
    return [
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (status == 'open') button('Start', () => _set(id, {'status': 'in_progress'}, 'Marked in progress.', reload)),
        if (active) button('Done', () => close('done', 'What was done: ${row['title']}', 'What was done', 'Marked done.')),
        if (active) button('Cancel', () => close('cancelled', 'Why cancel: ${row['title']}', 'Reason', 'Cancelled.')),
        if (!active) button('Reopen', () => _set(id, {'status': 'open', 'closeNote': null}, 'Reopened.', reload)),
      ]),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).api;
    final filter = _filter;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.all(16),
        child: DropdownButtonFormField<String>(
          initialValue: filter,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Follow-up status'),
          items: [
            for (final option in _filters.entries)
              DropdownMenuItem(value: option.key, child: Text(option.value)),
          ],
          onChanged: (value) {
            if (value != null) setState(() => _filter = value);
          },
        ),
      ),
      FilledButton.icon(
        style: FilledButton.styleFrom(minimumSize: const Size(48, 48)),
        icon: const Icon(Icons.add),
        label: const Text('Add follow-up'),
        onPressed: () async {
          final added = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const _NewFollowup()));
          if (added == true && mounted) setState(() => _added++);
        },
      ),
      Expanded(child: Loader<({List<Json> rows, bool incomplete})>(
        key: ValueKey((filter, _added)),
        load: () async {
          final rows = <Json>[];
          int? offset;
          // Follows page.nextOffset; a later page that fails keeps what arrived and says so.
          while (true) {
            final query = {if (filter != 'all') 'status': filter, if (offset != null) 'offset': '$offset'};
            Map<String, Object?> body;
            try {
              body = await api.get(Uri(path: '/api/cos/followups', queryParameters: query.isEmpty ? null : query).toString());
            } on ApiException catch (e) {
              if (offset == null || e.isUnauthorized) rethrow;
              return (rows: rows, incomplete: true);
            }
            final data = body['data'];
            if (data is! List || data.any((row) => row is! Json || row['title'] is! String || !_states.containsKey(row['status']))) {
              throw const FormatException('Invalid follow-up list');
            }
            rows.addAll(objs(data));
            final next = obj(body['page'])['nextOffset'];
            if (next == null) return (rows: rows, incomplete: false);
            // A next page that can't be followed means this list isn't the whole one.
            if (next is! int || next <= (offset ?? 0)) return (rows: rows, incomplete: true);
            offset = next;
          }
        },
        builder: (context, found, reload) {
          final rows = found.rows;
          return ListView.builder(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: rows.length + 1,
          itemBuilder: (context, index) {
            if (index == 0) {
              return SectionCard(children: [
                if (filter == 'active') const Text('Active includes open and in-progress work.'),
                const Text("District coordination only. Leave students' names and numbers out."),
                Semantics(liveRegion: true, child: Text(rows.isEmpty
                    ? 'No follow-ups match this status.'
                    : found.incomplete
                        ? 'Showing the first ${rows.length} results. The rest didn’t load.'
                        : 'Results shown: ${rows.length}')),
                TextButton.icon(
                  style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
                  onPressed: reload, icon: const Icon(Icons.refresh), label: const Text('Refresh'),
                ),
              ]);
            }
            final row = rows[index - 1];
            return SectionCard(children: [
              Semantics(header: true, child: Text(str(row['title']), style: Theme.of(context).textTheme.titleMedium)),
              Text(_states[row['status']]!),
              Text(row['schoolId'] == null ? 'District-wide' : str(row['schoolName'], 'School name unavailable')),
              Text('Owner: ${str(row['ownerName'], 'Name unavailable')}'),
              // Calendar dates and overdue flags are already district-local.
              Text(row['dueOn'] == null ? 'No due date' : 'Due ${row['dueOn']}${row['overdue'] == true ? ' · Overdue' : ''}'),
              if (str(row['detail']).trim().isNotEmpty) Text(str(row['detail'])),
              if (str(row['closeNote']).trim().isNotEmpty) Text('Closing note: ${row['closeNote']}'),
              ..._actions(row, reload),
            ]);
          },
        );
        },
      )),
    ]);
  }
}

class _NewFollowup extends StatefulWidget {
  const _NewFollowup();

  @override
  State<_NewFollowup> createState() => _NewFollowupState();
}

class _NewFollowupState extends State<_NewFollowup> {
  final _title = TextEditingController();
  final _detail = TextEditingController();
  String? _owner;
  String _school = '';
  DateTime? _due;
  bool _saving = false;

  @override
  void dispose() {
    _title.dispose();
    _detail.dispose();
    super.dispose();
  }

  String? get _day => _due == null
      ? null
      : '${_due!.year}-${'${_due!.month}'.padLeft(2, '0')}-${'${_due!.day}'.padLeft(2, '0')}';

  Future<void> _save() async {
    if (_saving) return;
    if (_title.text.trim().length < 3 || _owner == null) {
      toast(context, 'Say what needs to happen and choose an owner.');
      return;
    }
    setState(() => _saving = true);
    try {
      await AppScope.of(context).api.post('/api/cos/followups', {
        'title': _title.text.trim(),
        'detail': _detail.text.trim().isEmpty ? null : _detail.text.trim(),
        'ownerUserId': _owner,
        'schoolId': _school.isEmpty ? null : _school,
        'dueOn': _day,
      });
      if (mounted) {
        toast(context, 'Follow-up added.');
        Navigator.pop(context, true);
      }
    } on Object catch (e) {
      if (mounted) {
        setState(() => _saving = false);
        toast(context, _failure(e));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('New follow-up')),
      // A switched profile must not keep the last district's people on screen.
      body: !canReadDistrictFollowups(app.me)
          ? const Center(child: Text('Choose a district superintendent profile to view follow-ups.'))
          : Loader<(List<Json>, List<Json>)>(
              key: ValueKey(app.currentContextMembershipId),
              load: () async {
                final staff = objs((await app.api.get('/api/cos/staff'))['data']);
                final schools = objs((await app.api.get('/api/schools'))['data']);
                return (staff, schools.where((s) => s['status'] != 'inactive').toList());
              },
              builder: (context, data, _) => ListView(padding: const EdgeInsets.all(16), children: [
                const Text("For coordination: leave students' names and numbers out."),
                TextField(controller: _title, maxLength: 160, decoration: const InputDecoration(labelText: 'What needs to happen')),
                TextField(controller: _detail, maxLength: 2000, minLines: 2, maxLines: 5, decoration: const InputDecoration(labelText: 'Details (optional)')),
                DropdownButtonFormField<String>(
                  initialValue: _owner,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Owner'),
                  items: [
                    for (final p in data.$1)
                      DropdownMenuItem(value: str(p['userId']), child: Text(
                        '${str(p['name'])} (${str(p['role']).replaceAll('_', ' ')}${p['schoolName'] == null ? '' : ', ${p['schoolName']}'})',
                        overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => _owner = v,
                ),
                DropdownButtonFormField<String>(
                  initialValue: _school,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'School'),
                  items: [
                    const DropdownMenuItem(value: '', child: Text('District-wide')),
                    for (final s in data.$2) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name']))),
                  ],
                  onChanged: (v) => _school = v ?? '',
                ),
                TextButton.icon(
                  style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
                  icon: const Icon(Icons.event),
                  label: Text(_day == null ? 'Due date (optional)' : 'Due $_day'),
                  onPressed: () async {
                    final now = DateTime.now();
                    final d = await showDatePicker(context: context, initialDate: _due ?? now,
                        firstDate: DateTime(now.year - 1), lastDate: DateTime(now.year + 5));
                    if (d != null && mounted) setState(() => _due = d);
                  },
                ),
                FilledButton(
                  style: FilledButton.styleFrom(minimumSize: const Size(48, 48)),
                  onPressed: _saving ? null : _save,
                  child: const Text('Save follow-up'),
                ),
              ]),
            ),
    );
  }
}
