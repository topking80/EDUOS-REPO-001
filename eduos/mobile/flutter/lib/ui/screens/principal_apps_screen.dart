// APP-04: a school leader's Apps tab on the phone, with what the web's Apps tab
// gives a principal (a vice principal signs in as one): app requests waiting at
// the school, grade passback approvals for the school, the apps they can open,
// and the outside learning sites the school approved. Deciding app requests,
// the catalog, licenses and LTI details stay with the district, on the web.
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_controller.dart' show AppStage;
import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'web_fallback_screen.dart';

typedef _Data = ({List<Json> requests, Json? grades, List<Json> apps, List<Json>? sites});

const _toolErrors = {
  'no_seats_available': 'All seats for this tool are in use.',
  'lti_approval_required': 'This tool is waiting for district approval.',
  'app_not_available': 'This tool isn\'t available for your account.',
};
const _siteErrors = {
  'site_already_listed': 'That address is already listed for your school.',
  'invalid_site': 'Add a name and an https address with no sign-in details in it.',
  'own_proposal': 'Another leader has to decide your own proposal.',
  'not_allowed': 'You can\'t do that.',
  'wrong_status': 'That site was already decided. Here is the latest list.',
  'site_not_found': 'That site is no longer listed.',
  'note_required': 'Add a reason.',
};
const _gradeErrors = {
  'tool_not_registered_for_grades': 'This tool isn\'t set up to send grades.',
  'approval_not_found': 'That approval was already turned off.',
};

Future<bool> _openLink(String url) async {
  final uri = Uri.tryParse(url);
  return uri != null && (uri.scheme == 'https' || uri.scheme == 'http') && await PrincipalAppsScreen.opener(uri);
}

class PrincipalAppsScreen extends StatefulWidget {
  const PrincipalAppsScreen({super.key});

  /// Opens a link in the device's browser. Tests replace it.
  static Future<bool> Function(Uri) opener = (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);

  @override
  State<PrincipalAppsScreen> createState() => _PrincipalAppsScreenState();
}

class _PrincipalAppsScreenState extends State<PrincipalAppsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;
  final _title = TextEditingController(), _url = TextEditingController(), _provider = TextEditingController(), _notes = TextEditingController();

  @override
  void dispose() {
    for (final c in [_title, _url, _provider, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  // As the web's safe(): one card that fails to load leaves the others. Offline and signed-out still show.
  Future<Json?> _safe(Future<Json> call) => call.then<Json?>((r) => r).catchError((Object e) {
        if (e is ApiException && (e.isOffline || e.isUnauthorized)) throw e;
        return null;
      });

  Future<_Data> _load() async {
    final api = AppScope.read(context).api;
    // Future.wait, not a record's .wait, so an offline error reaches the Loader as itself.
    final [requests, grades, apps, sites] = await Future.wait([
      _safe(api.get('/api/app-requests?status=pending')),
      _safe(api.get('/api/lti/grade-approvals')),
      _safe(api.get('/api/my/apps')),
      _safe(api.get('/api/school-sites')),
    ]);
    return (
      // A leader's own request waits for the district, not for them.
      requests: [for (final r in objs(requests?['data'])) if (r['mine'] != true) r],
      grades: grades == null ? null : obj(grades['data']),
      apps: objs(apps?['data']),
      sites: sites == null ? null : objs(sites['data']),
    );
  }

  /// One write. An answer that never came may still have saved, so say so and read again.
  Future<bool> _write(Future<Object?> Function() call, String done, String failure, Map<String, String> errors) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await call();
      if (!mounted) return false;
      toast(context, done);
      setState(() => _key = UniqueKey());
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      if (e.isOffline || e.status >= 500) {
        toast(context, 'We couldn\'t confirm whether that was saved. Check before trying again.');
        setState(() => _key = UniqueKey());
      } else {
        toast(context, errors[e.error] ?? (e.status == 409 ? 'Someone changed this at the same time. Here is the latest.' : failure));
        if (e.status == 409 || e.status == 404) setState(() => _key = UniqueKey());
      }
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _open(String url) async {
    if (!await _openLink(url) && mounted) toast(context, 'Couldn\'t open it.');
  }

  // The full site, as the web's links are.
  Widget _webLink(String label, String tab) => Align(
        alignment: Alignment.centerLeft,
        child: OutlinedButton.icon(icon: const Icon(Icons.open_in_new), label: Text(label), onPressed: () => openWebApp(context, path: '/#tab=$tab')),
      );

  Widget _waiting(List<Json> requests) => SectionCard(title: 'Waiting for you', children: [
        if (requests.isEmpty)
          const EmptyState('Nothing is waiting.')
        else ...[
          Text('${requests.length} app request${requests.length == 1 ? '' : 's'} from your school waiting.'),
          const SizedBox(height: 8),
          _webLink('See them on the web', 'app_requests'),
        ],
      ]);

  Widget _grades(Json g) {
    final policy = obj(g['policy']);
    final enabled = policy['enabled'] == true;
    final active = [for (final x in objs(g['approvals'])) if (x['revokedAt'] == null) x];
    final open = g['canApprove'] == true && enabled
        ? [for (final c in objs(g['candidates'])) if (!active.any((a) => a['appId'] == c['appId'])) c]
        : const <Json>[];
    return SectionCard(title: 'Grade passback from tools', children: [
      Text(enabled
          ? 'The district allows grade passback${policy['teacherReviewRequired'] == true ? '; teachers review each score' : '; scores count without review but never replace a teacher\'s grade'}. You approve tools for your school.'
          : 'The district hasn\'t turned grade passback on.'),
      if (active.isEmpty) const Padding(padding: EdgeInsets.only(top: 8), child: Text('No tools are approved for grades at your school.')),
      for (final x in active)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(x['appName']), style: const TextStyle(fontWeight: FontWeight.w600)),
          subtitle: Text('Approved by ${str(x['approvedBy'])} · ${x['scores30d']} score${x['scores30d'] == 1 ? '' : 's'} in 30 days'),
          trailing: TextButton(
            style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
            onPressed: _busy
                ? null
                : () async {
                    final reason = await promptText(context,
                        title: 'Turn off grades from ${str(x['appName'])}?', text: 'Scores stop at once. The school sees your reason.', label: 'Reason', action: 'Turn off');
                    if (reason == null || !mounted) return;
                    await _write(() => AppScope.read(context).api.put('/api/lti/grade-approvals', {'appId': x['appId'], 'schoolId': x['schoolId'], 'approved': false, 'reason': reason}),
                        'Turned off.', 'Couldn\'t turn it off.', _gradeErrors);
                  },
            child: Text('Turn off', semanticsLabel: 'Turn off grade passback for ${str(x['appName'])}'),
          ),
        ),
      if (open.isNotEmpty)
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final c in open)
            OutlinedButton(
              onPressed: _busy
                  ? null
                  : () async {
                      final ok = await confirm(context,
                          title: 'Let ${str(c['appName'])} send grades at your school?',
                          text: 'You\'re accountable for this approval. Teachers still turn it on per activity.',
                          action: 'Approve');
                      if (!ok || !mounted) return;
                      await _write(() => AppScope.read(context).api.put('/api/lti/grade-approvals', {'appId': c['appId'], 'approved': true}),
                          'Approved for your school.', 'Couldn\'t approve it.', _gradeErrors);
                    },
              child: Text('Approve grades from ${str(c['appName'])}'),
            ),
        ]),
    ]);
  }

  Future<void> _decide(Json x, String decision) async {
    final title = str(x['title']);
    String? note;
    if (decision == 'declined') {
      note = await promptText(context, title: 'Decline $title?', text: 'The person who suggested it sees your reason.', label: 'Reason', action: 'Decline');
      if (note == null) return;
    }
    if (!mounted) return;
    await _write(() => AppScope.read(context).api.post('/api/school-sites/${Uri.encodeComponent(str(x['id']))}/decide', {'decision': decision, if (note != null) 'note': note}),
        decision == 'approved' ? 'Approved.' : 'Declined.', 'Couldn\'t save it.', _siteErrors);
  }

  Future<void> _withdraw(Json x) async {
    final title = str(x['title']);
    String? note;
    if (x['status'] == 'approved') {
      note = await promptText(context, title: 'Take $title off the list?', text: 'Learners and families stop seeing it. Say why.', label: 'Reason', action: 'Take off');
      if (note == null) return;
    } else if (!await confirm(context, title: 'Withdraw $title?', action: 'Withdraw', danger: true)) {
      return;
    }
    if (!mounted) return;
    await _write(() => AppScope.read(context).api.post('/api/school-sites/${Uri.encodeComponent(str(x['id']))}/withdraw', {if (note != null) 'note': note}),
        'Withdrawn.', 'Couldn\'t withdraw it.', _siteErrors);
  }

  Future<void> _suggest() async {
    final title = _title.text.trim(), url = _url.text.trim(), provider = _provider.text.trim(), notes = _notes.text.trim();
    if (title.isEmpty || !url.startsWith('https://')) {
      toast(context, _siteErrors['invalid_site']!);
      return;
    }
    final ok = await _write(
        () => AppScope.read(context).api.post('/api/school-sites', {'title': title, 'url': url, if (provider.isNotEmpty) 'provider': provider, if (notes.isNotEmpty) 'notes': notes}),
        'Suggested. Another leader can approve it.', 'Couldn\'t send it.', _siteErrors);
    if (ok) {
      for (final c in [_title, _url, _provider, _notes]) {
        c.clear();
      }
    }
  }

  Widget _siteLine(Json x) => Text.rich(TextSpan(children: [
        TextSpan(text: str(x['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
        for (final k in ['provider', 'notes', 'decisionNote'])
          if (str(x[k]).isNotEmpty) TextSpan(text: ' · ${str(x[k])}'),
      ]));

  Widget _sites(List<Json> sites) {
    final approved = [for (final x in sites) if (x['status'] == 'approved') x];
    final waiting = [for (final x in sites) if (x['status'] == 'proposed') x];
    return SectionCard(title: 'Outside learning sites', children: [
      const Text('Websites your school\'s principal approved. EduOS only links to them: it never shares a student\'s information with a site and never stores a password for it.'),
      if (approved.isEmpty) const EmptyState('No sites are approved yet.'),
      for (final x in approved) ...[
        Padding(padding: const EdgeInsets.only(top: 12), child: _siteLine(x)),
        Wrap(spacing: 8, children: [
          OutlinedButton(onPressed: () => _open(str(x['url'])), child: Text('Open', semanticsLabel: 'Open ${str(x['title'])} in your browser')),
          TextButton(onPressed: _busy ? null : () => _withdraw(x), child: Text('Take off', semanticsLabel: 'Take off ${str(x['title'])}')),
        ]),
      ],
      if (waiting.isNotEmpty) ...[
        const SizedBox(height: 12),
        Text('Waiting for a decision', style: Theme.of(context).textTheme.titleSmall),
        for (final x in waiting) ...[
          Padding(padding: const EdgeInsets.only(top: 8), child: _siteLine(x)),
          Wrap(spacing: 8, children: [
            if (x['mine'] == true)
              TextButton(onPressed: _busy ? null : () => _withdraw(x), child: Text('Withdraw', semanticsLabel: 'Withdraw ${str(x['title'])}'))
            else ...[
              FilledButton(onPressed: _busy ? null : () => _decide(x, 'approved'), child: Text('Approve', semanticsLabel: 'Approve ${str(x['title'])}')),
              OutlinedButton(onPressed: _busy ? null : () => _decide(x, 'declined'), child: Text('Decline', semanticsLabel: 'Decline ${str(x['title'])}')),
            ],
          ]),
        ],
      ],
      const SizedBox(height: 16),
      Text('Suggest a site', style: Theme.of(context).textTheme.titleSmall),
      TextField(controller: _title, maxLength: 160, decoration: const InputDecoration(labelText: 'Name')),
      TextField(controller: _url, maxLength: 2000, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Address', hintText: 'https://')),
      TextField(controller: _provider, maxLength: 120, decoration: const InputDecoration(labelText: 'Site or program')),
      TextField(controller: _notes, maxLength: 500, decoration: const InputDecoration(labelText: 'Why it helps')),
      Align(alignment: Alignment.centerLeft, child: FilledButton(onPressed: _busy ? null : _suggest, child: const Text('Send'))),
    ]);
  }

  @override
  Widget build(BuildContext context) => Loader<_Data>(
        key: _key,
        load: _load,
        builder: (context, d, reload) => RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            _waiting(d.requests),
            if (d.grades case final g? when g['policy'] is Map) _grades(g),
            AppsCard(title: 'Apps you can open', webPath: '/app/#/apps', apps: d.apps),
            SectionCard(title: 'Catalog, licenses and access', children: [
              const Text('Adding apps, licenses, who can use them and LTI tool details are on the web.'),
              const SizedBox(height: 8),
              _webLink('Open the app catalog', 'apps'),
            ]),
            if (d.sites case final s?) _sites(s),
          ]),
        ),
      );
}

/// The apps this person can open, as the web's "Your apps" (APP-02, APP-04).
class AppsCard extends StatefulWidget {
  const AppsCard({super.key, required this.webPath, this.title = 'Your apps', this.apps});

  /// Where the web shows this person's apps.
  final String webPath;
  final String title;

  /// Null: the card reads its own list, and a read that fails leaves the card out.
  final List<Json>? apps;

  @override
  State<AppsCard> createState() => _AppsCardState();
}

class _AppsCardState extends State<AppsCard> {
  // A reload can replace the card while the POST is pending. A new session gets a new client.
  static final _launching = Expando<bool>();
  List<Json> _own = const [];
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    if (widget.apps == null) _load();
  }

  Future<void> _load() async {
    try {
      final res = await AppScope.read(context).api.get('/api/my/apps');
      if (mounted) setState(() => _own = objs(res['data']));
    } on ApiException {
      // As the web's safe(): the rest of the page stays.
    }
  }

  Future<void> _launch(Json a) async {
    if (!mounted || _busy) return;
    final app = AppScope.read(context);
    final profile = app.me;
    if (profile == null || app.stage != AppStage.signedIn) return;
    final api = app.api;
    final scope = (app.currentContextKey, app.currentContextMembershipId);
    bool current() => app.stage == AppStage.signedIn && identical(app.me, profile) &&
        identical(app.api, api) && scope == (app.currentContextKey, app.currentContextMembershipId) && !app.locked;

    if (_launching[api] == true || !current()) return;
    _launching[api] = true;
    setState(() => _busy = true);
    try {
      final res = await api.post('/api/apps/${Uri.encodeComponent(str(a['id']))}/launch');
      // The original card may be gone, but the authenticated profile and school must still match.
      if (!current()) return;
      if (!await _openLink(str(obj(res.data)['url'])) && mounted && current()) toast(context, 'Couldn\'t open it.');
    } on ApiException catch (e) {
      if (mounted && current()) toast(context, e.isOffline ? 'You\'re offline. EduOS needs a connection to open an app.' : _toolErrors[e.error] ?? 'Couldn\'t open it.');
    } finally {
      _launching[api] = null;
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final apps = widget.apps ?? _own;
    if (apps.isEmpty) return const SizedBox.shrink();
    return SectionCard(title: widget.title, children: [
      for (final a in apps)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(a['name']), style: const TextStyle(fontWeight: FontWeight.w600)),
          subtitle: str(a['category']).isEmpty ? null : Text(str(a['category'])),
          // An LTI launch is tied to the browser that asked for it, so it starts on the web.
          trailing: a['integrationType'] == 'lti13'
              ? TextButton(
                  onPressed: () => openWebApp(context, path: widget.webPath),
                  child: Text('Open on the web', semanticsLabel: 'Open ${str(a['name'])} on the web'))
              : FilledButton(onPressed: _busy ? null : () => _launch(a), child: Text('Open', semanticsLabel: 'Open ${str(a['name'])}')),
        ),
    ]);
  }
}
