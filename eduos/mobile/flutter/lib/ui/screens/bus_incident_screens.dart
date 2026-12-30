// TRN-05 (4.3): operational bus incident reports (db/268). A driver reports a
// collision, breakdown, delay or road hazard on their route, with no student
// named and no place kept, only how many riders were on board. The principal
// or superintendent follows each report up with a note and then closes it.
// The server screens the text (db/248) and decides who may do what.
import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/paging.dart';
import '../widgets.dart';

const busIncidentKinds = {'collision': 'Collision', 'breakdown': 'Breakdown', 'delay': 'Delay', 'road_hazard': 'Road hazard', 'other': 'Other'};
const _status = {
  'open': (ChipTone.waiting, 'Open'),
  'followed_up': (ChipTone.info, 'Followed up'),
  'closed': (ChipTone.good, 'Closed'),
};
const _errors = {
  'route_not_found': 'That route isn\'t active any more.',
  'wrong_status': 'That report has already moved on. Pull down to refresh.',
  'report_not_found': 'That report isn\'t there any more.',
};

typedef _Reports = ({List<Json> rows, bool incomplete});

// 200: a server from before paging sent the newest 200 and no page.
Future<_Reports> _reports(ApiClient api) => allPages(api, Uri.parse('/api/transport/incident-reports'), serverCap: 200);

Widget _incomplete(int count) => Semantics(liveRegion: true, child: Notice('Showing $count reports. The rest didn\'t load.'));

String _error(ApiException e, String fallback) => e.isOffline
    ? 'Incident reports need a connection. Nothing was sent.'
    : e.error == 'note_not_allowed'
        ? 'Leave out student names and health, IEP or discipline details.'
        : _errors[e.error] ?? fallback;

/// The driver's report for one route, and the reports they've filed.
class BusIncidentReportScreen extends StatefulWidget {
  const BusIncidentReportScreen({super.key, required this.routeId, required this.routeLabel, this.runId, this.ridersOnBoard});

  final String routeId, routeLabel;
  final String? runId;
  final int? ridersOnBoard;

  @override
  State<BusIncidentReportScreen> createState() => _BusIncidentReportScreenState();
}

class _BusIncidentReportScreenState extends State<BusIncidentReportScreen> {
  final _summary = TextEditingController();
  late final _riders = TextEditingController(text: widget.ridersOnBoard?.toString() ?? '');
  String _kind = 'breakdown';
  bool _busy = false;
  Key _listKey = UniqueKey();

  @override
  void dispose() {
    _summary.dispose();
    _riders.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final summary = _summary.text.trim();
    final riders = _riders.text.trim().isEmpty ? null : int.tryParse(_riders.text.trim());
    if (summary.isEmpty) {
      toast(context, 'Say what happened.');
      return;
    }
    if (_riders.text.trim().isNotEmpty && (riders == null || riders < 0 || riders > 200)) {
      toast(context, 'Riders on board is a number from 0 to 200.');
      return;
    }
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/transport/incident-reports', {
        'routeId': widget.routeId,
        if (widget.runId != null) 'runId': widget.runId,
        'kind': _kind,
        'summary': summary,
        if (riders != null) 'ridersOnBoard': riders,
        // A minute back: the server refuses a time in the future, and phone clocks drift.
        'occurredAt': DateTime.now().subtract(const Duration(minutes: 1)).toUtc().toIso8601String(),
      });
      if (!mounted) return;
      toast(context, 'Report sent to your school.');
      _summary.clear();
      setState(() => _listKey = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, 'Couldn\'t send the report. Your text is still here.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Report an incident')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: widget.routeLabel, children: [
            const Notice('Say what happened to the bus. Leave out student names, injuries and behaviour: tell your school about those directly.'),
            DropdownButtonFormField<String>(
              initialValue: _kind,
              decoration: const InputDecoration(labelText: 'What kind of incident'),
              items: [for (final e in busIncidentKinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (v) => setState(() => _kind = v ?? _kind),
            ),
            TextField(controller: _summary, maxLength: 1000, minLines: 2, maxLines: 5, decoration: const InputDecoration(labelText: 'What happened')),
            TextField(controller: _riders, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Riders on board (optional)')),
            const SizedBox(height: 12),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
              onPressed: _busy ? null : _send,
              child: const Text('Send report'),
            ),
          ]),
          InlineLoader<_Reports>(
            key: _listKey,
            load: () => _reports(AppScope.read(context).api),
            builder: (context, list) => SectionCard(title: 'Your reports', children: [
              if (list.incomplete) _incomplete(list.rows.length),
              if (list.rows.isEmpty) const EmptyState('You haven\'t sent any reports.'),
              for (final r in list.rows) _ReportTile(r),
            ]),
          ),
        ]),
      );
}

class _ReportTile extends StatelessWidget {
  const _ReportTile(this.r, {this.route});
  final Json r;
  final String? route;

  @override
  Widget build(BuildContext context) {
    final s = _status[r['status']];
    return ListTile(
      contentPadding: EdgeInsets.zero,
      isThreeLine: r['followUpNote'] != null,
      title: Text('${busIncidentKinds[r['kind']] ?? str(r['kind'])}${route == null ? '' : ' · $route'}', style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text([
        '${str(r['summary'])} · ${fmtDay(date(r['occurredAt']))} ${fmtTime(date(r['occurredAt']))}${r['ridersOnBoard'] == null ? '' : ' · ${r['ridersOnBoard']} on board'}',
        if (r['followUpNote'] != null) 'Follow-up: ${r['followUpNote']}',
      ].join('\n')),
      trailing: s == null ? null : StatusChip(str(r['status']), text: s.$2, tone: s.$1),
    );
  }
}

/// The school's reports, for the principal or the superintendent: follow up, then close.
class BusIncidentsScreen extends StatefulWidget {
  const BusIncidentsScreen({super.key});

  @override
  State<BusIncidentsScreen> createState() => _BusIncidentsScreenState();
}

class _BusIncidentsScreenState extends State<BusIncidentsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<void> _step(String path, Map<String, Object?> body, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, 'Couldn\'t save that. Try again.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<(_Reports, Map<String, String>)> _load() async {
    final api = AppScope.read(context).api;
    // Future.wait passes on the ApiException itself, so Loader can say "offline".
    final r = await Future.wait([_reports(api), api.get('/api/transport/routes').then((d) => (rows: objs(d['data']), incomplete: false))]);
    return (r[0], {for (final x in r[1].rows) str(x['id']): '${str(x['bus_label'])} · ${str(x['name'])}'});
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Bus incident reports')),
        body: Loader<(_Reports, Map<String, String>)>(
          key: _key,
          load: _load,
          builder: (context, d, _) {
            final open = d.$1.rows.where((r) => r['status'] != 'closed').toList(), closed = d.$1.rows.where((r) => r['status'] == 'closed').toList();
            Widget item(Json r) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  _ReportTile(r, route: d.$2[r['routeId']] ?? 'A route'),
                  if (r['status'] == 'open')
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () async {
                                final note = await promptText(context,
                                    title: 'Follow up', text: 'Say what was done. Leave out student names and health details.', label: 'Follow-up note', action: 'Save follow-up', maxLength: 1000);
                                if (note == null || !mounted) return;
                                await _step('/api/transport/incident-reports/${r['id']}/follow-up', {'note': note}, 'Follow-up saved.');
                              },
                        child: const Text('Follow up'),
                      ),
                    ),
                  if (r['status'] == 'followed_up')
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () async {
                                if (!await confirm(context, title: 'Close this report?', text: 'It stays in the list as closed.', action: 'Close report')) return;
                                if (mounted) await _step('/api/transport/incident-reports/${r['id']}/close', const {}, 'Report closed.');
                              },
                        child: const Text('Close'),
                      ),
                    ),
                  const Divider(),
                ]);
            return ListView(padding: const EdgeInsets.all(16), children: [
                const Notice('Drivers report breakdowns, delays, collisions and road hazards. No student is named and no place is kept.'),
                if (d.$1.incomplete) _incomplete(d.$1.rows.length),
                SectionCard(title: 'Open', children: [
                  if (open.isEmpty) const EmptyState('No open reports.'),
                  for (final r in open) item(r),
                ]),
                SectionCard(title: 'Closed', children: [
                  if (closed.isEmpty) const EmptyState('No closed reports.'),
                  for (final r in closed) item(r),
                ]),
              ]);
          },
        ),
      );
}
