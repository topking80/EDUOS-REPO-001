// APP-14 (1.11): district IT's Apps, Classroom devices and Data links tabs on
// the phone. Each shows what's waiting and the quick decisions; registering,
// keys, rooms, sync and secrets stay on the web, where there's room to read
// what each step does. The server decides who may approve (a second district
// lead for apps and data links).
import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/paging.dart';
import '../widgets.dart';
import 'state_associations_screen.dart';
import 'web_fallback_screen.dart';

const _offline = 'You\'re offline. Nothing was changed.';

/// Shared reload and write handling for the three tabs.
mixin _ItWrites<T extends StatefulWidget> on State<T> {
  Key loadKey = UniqueKey();
  bool busy = false;

  Future<void> write(Future<void> Function() call, String success, String failure, [Map<String, String> errors = const {}]) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await call();
      if (!mounted) return;
      toast(context, success);
      setState(() => loadKey = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : errors[e.error] ?? failure);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget webLink(String label, String tab) => Align(
        alignment: Alignment.centerLeft,
        child: OutlinedButton.icon(icon: const Icon(Icons.open_in_new), label: Text(label), onPressed: () => openWebApp(context, path: '/app/#/$tab')),
      );
}

class ItAppsScreen extends StatefulWidget {
  const ItAppsScreen({super.key});

  @override
  State<ItAppsScreen> createState() => _ItAppsScreenState();
}

class _ItAppsScreenState extends State<ItAppsScreen> with _ItWrites<ItAppsScreen> {
  static const _ltiErrors = {
    'lti_second_approver_required': 'A different district administrator from the one who registered this tool must approve it.',
    'lti_configuration_invalid': 'This registration is incomplete; fix it on the web.',
  };

  Future<(List<Json>, List<Json>)> _load() async {
    final api = AppScope.read(context).api;
    Future<List<Json>> pendingApps() async {
      final lti = <Json>[];
      var offset = 0;
      for (var page = 0; page < 20; page++) {
        final result = await api.get('/api/apps?integrationType=lti13&registrationStatus=pending&limit=100&offset=$offset');
        final apps = objs(result['data']);
        if (apps.isEmpty) break;
        lti.addAll(apps.where((a) => a['integrationType'] == 'lti13' && a['registrationStatus'] == 'pending'));
        final next = obj(result['page'])['nextOffset'];
        if (next is int && next > offset) {
          offset = next;
        } else if (obj(result['pagination'])['hasMore'] == true) {
          offset += 100;
        } else {
          break;
        }
      }
      return lti;
    }

    final (lti, requests) = await (pendingApps(), api.get('/api/app-requests?status=pending')).wait;
    return (lti, objs(requests['data']));
  }

  // A school's request for an app: the same two answers as the web.
  Widget _request(Json r) {
    final name = str(r['app_name'], str(r['requested_name']));
    Future<void> decide(String decision, String verb, String done) async {
      final ok = await confirm(context, title: '$verb $name for ${str(r['school_name'])}?', action: verb, danger: decision == 'denied');
      if (!ok || !mounted) return;
      await write(() => AppScope.read(context).api.patch('/api/app-requests/${Uri.encodeComponent(str(r['id']))}', {'decision': decision}), done, 'Couldn\'t save it.',
          const {'request_not_pending': 'This was already answered.', 'use_marketplace_approval': 'This one needs its privacy review: approve it in the marketplace on the web.'});
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(name, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(['${str(r['school_name'])} · asked by ${str(r['requested_by_name'])}', str(r['reason'])].where((t) => t.isNotEmpty).join('\n')),
      ),
      Wrap(spacing: 8, children: [
        FilledButton(onPressed: busy ? null : () => decide('approved', 'Approve', 'Request approved.'), child: Text('Approve', semanticsLabel: 'Approve request for $name')),
        TextButton(onPressed: busy ? null : () => decide('denied', 'Deny', 'Request denied.'), child: Text('Deny', semanticsLabel: 'Deny request for $name')),
      ]),
    ]);
  }

  @override
  Widget build(BuildContext context) => Loader<(List<Json>, List<Json>)>(
        key: loadKey,
        load: _load,
        builder: (context, d, reload) => RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Waiting for you', children: [
              if (d.$1.isEmpty && d.$2.isEmpty) const EmptyState('Nothing is waiting.'),
              for (final a in d.$1)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(a['name']), style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text('${str(a['vendor'])} · LTI tool waiting for district approval'),
                  trailing: FilledButton(
                    onPressed: busy
                        ? null
                        : () async {
                            final ok = await confirm(context,
                                title: 'Approve ${a['name']}?',
                                text: 'People given access can then open it. Any later change to its settings needs approval again.',
                                action: 'Approve');
                            if (!ok || !mounted) return;
                            await write(() => AppScope.read(context).api.post('/api/apps/${a['id']}/lti/approve'), '${a['name']} approved.', 'Couldn\'t approve it.', _ltiErrors);
                          },
                    child: Text('Approve', semanticsLabel: 'Approve ${a['name']}'),
                  ),
                ),
              for (final r in d.$2) _request(r),
            ]),
            SectionCard(title: 'Catalog, licenses and access', children: [
              const Text('Adding apps, licenses, who can use them and LTI tool details are on the web.'),
              const SizedBox(height: 8),
              webLink('Open the app catalog', 'apps'),
            ]),
            const StateAssociationsEntry(),
          ]),
        ),
      );
}

/// Device words, shared with the school leaders' Rooms & devices tab (rooms_devices_screen.dart).
const deviceKindText = {'display': 'Display', 'student_device': 'Student devices', 'equipment': 'Room equipment', 'kiosk': 'Check-in kiosk'};
const deviceCapText = {
  'checkin': 'Check students in with their ID card', 'show': 'Show a teacher\'s screen', 'blank': 'Blank the screen', 'input': 'Switch input',
  'volume': 'Volume', 'power': 'Power on/off', 'lights': 'Lights', 'lock': 'Lock', 'unlock': 'Unlock',
  'open_link': 'Open a link for the class', 'focus': 'Focus mode (one app or site)',
};
/// What each kind of device can be told to do: the fixed lists in src/device-registry.js.
const deviceKindCaps = {
  'display': ['show', 'blank', 'input', 'volume', 'power'],
  'student_device': ['lock', 'unlock', 'open_link', 'focus'],
  'equipment': ['power', 'volume', 'input', 'lights'],
  'kiosk': ['checkin'],
};
const _deviceStatus = {
  'pending': ('expected', 'Waiting for district IT'),
  'approved': ('approved', 'Approved'),
  'rejected': ('rejected', 'Not approved'),
};

class ClassroomDevicesScreen extends StatefulWidget {
  const ClassroomDevicesScreen({super.key});

  @override
  State<ClassroomDevicesScreen> createState() => _ClassroomDevicesScreenState();
}

class _ClassroomDevicesScreenState extends State<ClassroomDevicesScreen> with _ItWrites<ClassroomDevicesScreen> {
  Future<({List<Json> rows, bool incomplete})> _load() => allPages(AppScope.read(context).api, Uri.parse('/api/devices'), serverCap: 2000);

  Future<void> _decide(Json d, String decision) async {
    String? note;
    if (decision == 'approved') {
      if (!await confirm(context, title: 'Approve ${d['name']}?', text: '${d['school']} can then put it in a room.', action: 'Approve')) return;
    } else {
      note = await promptText(context, title: 'Don\'t approve ${d['name']}?', label: 'Why, so the school knows', action: 'Don\'t approve');
      if (note == null) return;
    }
    if (!mounted) return;
    await write(() => AppScope.read(context).api.post('/api/devices/${d['id']}/decision', {'decision': decision, 'note': note}), 'Saved.', 'Couldn\'t save it.');
  }

  Widget _device(Json d) {
    final caps = [for (final c in (d['capabilities'] is List ? d['capabilities'] as List : const [])) deviceCapText[c] ?? str(c)];
    final s = _deviceStatus[d['status']];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        isThreeLine: true,
        title: Text(str(d['name']), style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text([
          [deviceKindText[d['kind']] ?? str(d['kind']), str(d['school']), if (d['room'] != null) 'in ${d['room']}'].where((x) => x.isNotEmpty).join(' · '),
          if (caps.isNotEmpty) 'Can: ${caps.join(', ')}',
          if (d['note'] != null) 'District IT: ${d['note']}',
        ].join('\n')),
        trailing: s == null ? null : StatusChip(s.$1, text: s.$2),
      ),
      if (d['status'] == 'pending')
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: busy ? null : () => _decide(d, 'approved'), child: Text('Approve', semanticsLabel: 'Approve ${d['name']}')),
          OutlinedButton(onPressed: busy ? null : () => _decide(d, 'rejected'), child: Text('Don\'t approve', semanticsLabel: 'Don\'t approve ${d['name']}')),
        ]),
      const Divider(),
    ]);
  }

  @override
  Widget build(BuildContext context) => Loader<({List<Json> rows, bool incomplete})>(
        key: loadKey,
        load: _load,
        builder: (context, found, reload) {
          final devices = found.rows;
          final waiting = devices.where((d) => d['status'] == 'pending').toList();
          final rest = devices.where((d) => d['status'] != 'pending').toList();
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              if (found.incomplete) Notice('Showing ${devices.length} devices. The rest didn’t load.'),
              SectionCard(title: 'Waiting for approval', children: [
                const Text('Approve what\'s on the district\'s list; the school then puts it in a room.'),
                if (waiting.isEmpty) const EmptyState('Nothing waiting for approval.'),
                for (final d in waiting) _device(d),
              ]),
              SectionCard(title: 'All devices', children: [
                if (rest.isEmpty) const EmptyState('No devices yet.'),
                for (final d in rest) _device(d),
              ]),
              SectionCard(children: [
                const Text('Registering devices, rooms, device keys, retiring, teachers\' storage and sports connectors are on the web.'),
                const SizedBox(height: 8),
                webLink('Open classroom devices', 'devices'),
              ]),
            ]),
          );
        },
      );
}

const _connectorKind = {'oneroster': 'OneRoster 1.2', 'edfi': 'Ed-Fi API', 'powerschool': 'PowerSchool SIS', 'canvas': 'Canvas LMS API'};
const _connectorStatus = {
  'pending_approval': ('expected', 'Needs approval'),
  'active': ('approved', 'Active'),
  'disabled': ('rejected', 'Off'),
};

class DataLinksScreen extends StatefulWidget {
  const DataLinksScreen({super.key});

  @override
  State<DataLinksScreen> createState() => _DataLinksScreenState();
}

class _DataLinksScreenState extends State<DataLinksScreen> with _ItWrites<DataLinksScreen> {
  Future<Json> _load() async => obj((await AppScope.read(context).api.get('/api/integrations/connectors'))['data']);

  Widget _connector(Json c) {
    final s = _connectorStatus[c['status']];
    final last = c['lastSyncAt'] == null ? 'never synced' : 'last ${str(c['lastSyncStatus'])} ${ago(date(c['lastSyncAt']))}';
    final rosters = (c['dataScope'] is List && (c['dataScope'] as List).contains('class_rosters')) ? 'students and class rosters' : 'students only';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        isThreeLine: true,
        title: Text(str(c['name']), style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text([
          _connectorKind[c['kind']] ?? str(c['kind']),
          'set up by ${str(c['updatedBy'])}',
          if (c['approvedBy'] != null) 'approved by ${c['approvedBy']}',
          rosters,
          last,
        ].join(' · ')),
        trailing: s == null ? null : StatusChip(s.$1, text: s.$2),
      ),
      Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        if (c['status'] != 'active' && c['canApprove'] == true)
          FilledButton(
            onPressed: busy
                ? null
                : () => write(() => AppScope.read(context).api.post('/api/integrations/connectors/${c['id']}/approve'), 'Approved.', 'Couldn\'t approve.',
                    const {'approver_must_differ': 'Someone else has to approve it: you set it up last.'}),
            child: Text('Approve', semanticsLabel: 'Approve ${c['name']}'),
          ),
        if (c['status'] != 'active' && c['canApprove'] != true) const Text('Waiting for another district lead to approve.'),
        if (c['status'] != 'disabled')
          OutlinedButton(
            onPressed: busy
                ? null
                : () async {
                    final ok = await confirm(context, title: 'Turn off ${c['name']}?', text: 'Nothing more is read from it until it is set up and approved again.', action: 'Turn off', danger: true);
                    if (!ok || !mounted) return;
                    await write(() => AppScope.read(context).api.post('/api/integrations/connectors/${c['id']}/disable'), 'Turned off.', 'Couldn\'t turn it off.');
                  },
            child: Text('Turn off', semanticsLabel: 'Turn off ${c['name']}'),
          ),
      ]),
      const Divider(),
    ]);
  }

  @override
  Widget build(BuildContext context) => Loader<Json>(
        key: loadKey,
        load: _load,
        builder: (context, d, reload) {
          final connectors = objs(d['connectors']);
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              if (d['enabled'] != true)
                const SectionCard(title: 'Data links', children: [Notice('Data links are off on this server. District IT turns them on by setting INTEGRATIONS_KEY.')])
              else
                SectionCard(title: 'Connectors', children: [
                  if (connectors.isEmpty) const EmptyState('No data links yet.'),
                  for (final c in connectors) _connector(c),
                ]),
              SectionCard(children: [
                const Text('Adding a data link, previews and imports, school and teacher matches, secrets, Canvas and payment setup are on the web.'),
                const SizedBox(height: 8),
                webLink('Open data links', 'integrations'),
              ]),
            ]),
          );
        },
      );
}
