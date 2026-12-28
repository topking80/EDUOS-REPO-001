// TEACH-05 on the phone: a teacher's portable work (/api/portfolio,
// src/portfolio-routes.js). Units, lessons and coaching plans, rights claims,
// signed packages, work brought in from another district and the library it
// lands in. Approved storage and package files (TEACH-06) stay on the website,
// as does the principal's and superintendent's review.
// None of these writes is queued offline.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'co_written_drafts_screen.dart' show CopyTargetDialog;
import 'course_setup.dart';

const _workKinds = {'unit': 'Unit', 'lesson': 'Lesson', 'coaching_plan': 'Coaching plan'};
const _claimStatus = {'pending': 'Waiting for review', 'approved': 'Approved'};

String _kindTitle(Json w) => '${_workKinds[w['kind']] ?? str(w['kind'])}: ${str(w['title'])}';
String _count(int n, String word) => '$n $word${n == 1 ? '' : 's'}';

/// The Account card that opens My work. Only a teacher signed in to a district
/// may use it, never a view-only TV.
class MyWorkEntry extends StatelessWidget {
  const MyWorkEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    if (me == null || me.role != 'teacher' || !me.inDistrict || app.readOnly) return const SizedBox.shrink();
    return SectionCard(children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.work_outline),
        title: const Text('My work: take it with you'),
        subtitle: const Text('Your lessons, plans and licenses'),
        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _MyWorkScreen(userId: me.userId, districtId: me.districtId))),
      ),
    ]);
  }
}

typedef _Work = ({Json preview, List<Json> claims, List<Json> packages, List<Json> imports, List<Json> library});

class _MyWorkScreen extends StatefulWidget {
  const _MyWorkScreen({required this.userId, required this.districtId});
  final String userId, districtId;

  @override
  State<_MyWorkScreen> createState() => _MyWorkScreenState();
}

class _MyWorkScreenState extends State<_MyWorkScreen> {
  bool _busy = false;

  Future<_Work> _load() async {
    final api = AppScope.read(context).api;
    // Spelled out so test/flutter-api-links.test.js can match each to a route.
    final r = await Future.wait([
      api.get('/api/portfolio/preview'),
      api.get('/api/portfolio/claims'),
      api.get('/api/portfolio/packages'),
      api.get('/api/portfolio/imports'),
      api.get('/api/portfolio/library'),
    ]);
    return (preview: obj(r[0]['data']), claims: objs(r[1]['data']), packages: objs(r[2]['data']), imports: objs(r[3]['data']), library: objs(r[4]['data']));
  }

  /// One write at a time, then read the screen again. [done] builds the message
  /// from the server's answer; [errors] words the codes a teacher can act on.
  Future<void> _write(Future<void> Function() reload, String path, {Map<String, Object?> body = const {}, required String Function(Json data) done, required String failed, Map<String, String> errors = const {}}) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final r = await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done(obj(r.data)));
    } on ApiException catch (e) {
      if (!mounted) return;
      // An answer that never arrived may still have been saved.
      toast(context, e.isOffline || e.status >= 500
          ? 'We couldn\'t confirm whether that was saved. Check this screen before trying again.'
          : errors[e.error] ?? failed);
    }
    await reload();
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _claim(Json item, Future<void> Function() reload) async {
    final body = await showDialog<Map<String, Object?>>(context: context, builder: (_) => _ClaimDialog(item: item));
    if (body == null || !mounted) return;
    await _write(reload, '/api/portfolio/claims',
        body: body,
        done: (_) => 'Sent to your principal for review.',
        failed: 'Couldn\'t send it.',
        errors: const {'invalid_claim': 'Check the link and write a short statement (10 or more characters).', 'already_exists': 'There\'s already a claim on this work.'});
  }

  Future<void> _withdrawPackage(Json p, Future<void> Function() reload) async {
    final ok = await confirm(context,
        title: 'Withdraw this package?', text: 'It can no longer be brought into a district. You can make a new one.', action: 'Withdraw', dismiss: 'Keep it', danger: true);
    if (!ok || !mounted) return;
    await _write(reload, '/api/portfolio/packages/${str(p['id'])}/withdraw', done: (_) => 'Withdrawn.', failed: 'Couldn\'t withdraw it.');
  }

  Future<void> _copy(Json item, Future<void> Function() reload) async {
    if (_busy) return;
    final path = '/api/portfolio/library/${str(item['id'])}/copy';
    if (item['kind'] == 'coaching_plan') {
      return _write(reload, path, done: (_) => 'Added to your coaching plans.', failed: 'Couldn\'t add it.');
    }
    final List<Json> courses;
    try {
      courses = objs(obj((await AppScope.read(context).api.get('/api/learning/courses'))['data'])['courses']);
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t load your courses.');
      return;
    }
    if (!mounted) return;
    if (courses.isEmpty) return offerNewCourse(context, 'copy into it');
    final target = await showDialog<Map<String, Object?>>(
        context: context, builder: (_) => CopyTargetDialog(kind: str(item['kind']), title: str(item['title']), courses: courses));
    if (target == null || !mounted) return;
    await _write(reload, path,
        body: target,
        done: (_) => 'Copied as a draft. Review it before publishing.',
        failed: 'Couldn\'t copy it.',
        errors: const {'unit_full': 'That unit is full.', 'course_full': 'That course is full.'});
  }

  /// A button whose spoken name says which item it acts on.
  Widget _action(String label, String spoken, VoidCallback onPressed) => OutlinedButton(
        onPressed: _busy ? null : onPressed,
        child: Semantics(label: '$label: $spoken', excludeSemantics: true, child: Text(label)),
      );

  Widget _row(BuildContext context, String title, List<String> lines, List<Widget> actions) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: Theme.of(context).textTheme.titleSmall),
          for (final line in lines) Text(line, style: Theme.of(context).textTheme.bodySmall),
          if (actions.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Wrap(spacing: 8, runSpacing: 4, children: actions)),
        ]),
      );

  Widget _yourWork(BuildContext context, _Work w, Future<void> Function() reload) {
    final items = objs(w.preview['items']), excluded = objs(w.preview['excluded']);
    return SectionCard(title: 'Your work here', children: [
      if (items.isEmpty) const EmptyState('Nothing of yours here yet.'),
      for (final it in items) _workRow(context, it, w.claims, reload),
      if (excluded.isNotEmpty) ...[
        Semantics(header: true, child: Text('Left out until you edit them', style: Theme.of(context).textTheme.titleSmall)),
        const Text('These may name a student. Edit them, then make a new package.'),
        for (final x in excluded) Text(_kindTitle(x)),
        const SizedBox(height: 8),
      ],
      FilledButton(
        onPressed: _busy
            ? null
            : () => _write(reload, '/api/portfolio/packages',
                done: (p) => 'Package ready: ${_count(integer(p['items']), 'item')}, ${_count(integer(p['licenses']), 'license')}${p['signed'] == true ? ', signed' : ''}.',
                failed: 'Couldn\'t make the package.',
                errors: const {'nothing_to_package': 'There\'s nothing to package yet.'}),
        child: const Text('Make a package'),
      ),
    ]);
  }

  Widget _workRow(BuildContext context, Json it, List<Json> claims, Future<void> Function() reload) {
    final claim = claims.where((c) => c['itemId'] == it['id'] && _claimStatus.containsKey(c['status'])).firstOrNull;
    final approval = obj(it['approval']), own = it['rights'] != null;
    final pending = claim?['status'] == 'pending' ? str(claim?['id']) : null;
    return _row(context, _kindTitle(it), [
      own ? 'Your rights: the school won\'t keep a copy' : claim == null ? 'The school keeps a copy' : 'Rights claim: ${_claimStatus[claim['status']]}',
      if (approval.isNotEmpty) 'Approved by ${str(approval['by'])}, ${str(approval['at'])}',
    ], [
      if (!own && claim == null) _action('Claim rights', str(it['title']), () => _claim(it, reload)),
      if (pending != null)
        _action('Withdraw claim', str(it['title']),
            () => _write(reload, '/api/portfolio/claims/$pending/withdraw', done: (_) => 'Withdrawn.', failed: 'Couldn\'t withdraw it.')),
    ]);
  }

  Widget _packages(BuildContext context, List<Json> packages, Future<void> Function() reload) =>
      SectionCard(title: 'Your packages', children: [
        if (packages.isEmpty) const Text('No packages yet. A package you make here follows you to any district on EduOS.'),
        for (final p in packages)
          _row(context, 'From ${str(p['district'])}', [
            [
              fmtDate(p['issuedAt']),
              _count(integer(p['items']), 'item'),
              p['olderSignature'] == true ? 'signed with the older method' : p['signed'] == true ? 'signed' : 'not signed',
              if (p['withdrawn'] == true) 'withdrawn',
            ].join(' · '),
          ], [
            if (p['withdrawn'] != true && p['fromHere'] != true)
              _action('Bring into this district', 'package from ${str(p['district'])}, ${fmtDate(p['issuedAt'])}',
                  () => _write(reload, '/api/portfolio/imports',
                      body: {'packageId': p['id']},
                      done: (_) => 'Sent for review here.',
                      failed: 'Couldn\'t bring it in.',
                      errors: const {'already_exists': 'You\'ve already brought this package in.', 'package_failed_its_check': 'This package failed its check and can\'t be used.'})),
            if (p['withdrawn'] != true) _action('Withdraw', 'package from ${str(p['district'])}, ${fmtDate(p['issuedAt'])}', () => _withdrawPackage(p, reload)),
          ]),
        const Text('Saving a package to approved storage, and opening a package file, are on the EduOS website.'),
      ]);

  Widget _imports(BuildContext context, List<Json> imports, Future<void> Function() reload) =>
      SectionCard(title: 'Brought into this district', children: [
        for (final i in imports)
          _row(context, 'From ${str(i['fromDistrict'])}', [
            if (i['status'] == 'pending')
              'Waiting for review'
            else
              '${objs(i['items']).where((x) => x['decision'] == 'approved').length} of ${objs(i['items']).length} approved by ${str(i['reviewedBy'])}'
                  '${str(i['note']).isEmpty ? '' : ' · ${str(i['note'])}'}',
          ], [
            if (objs(i['licenses']).isNotEmpty)
              _action('Add my ${_count(objs(i['licenses']).length, 'license')} here', 'from ${str(i['fromDistrict'])}',
                  () => _write(reload, '/api/portfolio/imports/${str(i['id'])}/licenses',
                      done: (r) => integer(r['added']) > 0 ? 'Added ${integer(r['added'])}. This district verifies them.' : 'They\'re already on your profile.',
                      failed: 'Couldn\'t add them.')),
          ]),
      ]);

  Widget _library(BuildContext context, List<Json> library, Future<void> Function() reload) => SectionCard(title: 'Your library here', children: [
        if (library.isEmpty) const Text('Work you bring in shows here once this district approves it.'),
        for (final l in library)
          _row(context, _kindTitle(l), [
            'From ${str(l['origin'])}${l['priorApproval'] == null ? '' : ' (approved there by ${str(obj(l['priorApproval'])['by'])})'} · approved here by ${str(l['approvedBy'])}',
            if (l['rights'] != null) 'Your rights',
          ], [
            _action(l['kind'] == 'coaching_plan' ? 'Add to my plans' : 'Copy into a course', str(l['title']), () => _copy(l, reload)),
          ]),
      ]);

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    // A profile switch must never show one teacher's work to another.
    final mine = me?.userId == widget.userId && me?.districtId == widget.districtId && me?.role == 'teacher';
    return Scaffold(
      appBar: AppBar(title: const Text('My work')),
      body: !mine
          ? const Center(child: Text('My work is not available in this profile.'))
          : Loader<_Work>(
              load: _load,
              builder: (context, w, reload) => ListView(padding: const EdgeInsets.all(16), children: [
                const Padding(
                  padding: EdgeInsets.only(bottom: 12),
                  child: Text('Your units, lessons and coaching plans are yours to take to another school or district, with your licenses. '
                      'Packages never include student information. The school keeps its copy unless you hold the copyright or a patent '
                      'and the school or district approves your claim.'),
                ),
                _yourWork(context, w, reload),
                _packages(context, w.packages, reload),
                if (w.imports.isNotEmpty) _imports(context, w.imports, reload),
                _library(context, w.library, reload),
              ]),
            ),
    );
  }
}

/// Evidence for a copyright or patent claim; the school or district decides.
class _ClaimDialog extends StatefulWidget {
  const _ClaimDialog({required this.item});
  final Json item;

  @override
  State<_ClaimDialog> createState() => _ClaimDialogState();
}

class _ClaimDialogState extends State<_ClaimDialog> {
  final _registration = TextEditingController(), _url = TextEditingController(), _statement = TextEditingController();
  String _type = 'copyright';

  @override
  void dispose() {
    _registration.dispose();
    _url.dispose();
    _statement.dispose();
    super.dispose();
  }

  void _send() {
    final registration = _registration.text.trim(), url = _url.text.trim(), statement = _statement.text.trim();
    if (registration.isEmpty && url.isEmpty) return toast(context, 'Add a registration number or a link.');
    if (url.isNotEmpty && Uri.tryParse(url)?.scheme != 'https') return toast(context, 'The link must start with https://.');
    if (statement.length < 10) return toast(context, 'Write a short statement (10 or more characters).');
    Navigator.pop(context, <String, Object?>{
      'itemKind': widget.item['kind'],
      'itemId': widget.item['id'],
      'claimType': _type,
      'registration': registration.isEmpty ? null : registration,
      'evidenceUrl': url.isEmpty ? null : url,
      'statement': statement,
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Claim rights: ${str(widget.item['title'])}'),
        content: SizedBox(
          width: 460,
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              const Text('If the school or district approves, the school won\'t keep a copy of this work when you leave. '
                  'You need evidence: a registration or patent number, or a link to the record.'),
              DropdownButtonFormField<String>(
                initialValue: _type,
                decoration: const InputDecoration(labelText: 'Kind of right'),
                items: const [DropdownMenuItem(value: 'copyright', child: Text('Copyright')), DropdownMenuItem(value: 'patent', child: Text('Patent'))],
                onChanged: (v) => _type = v ?? 'copyright',
              ),
              TextField(controller: _registration, maxLength: 80, decoration: const InputDecoration(labelText: 'Registration or patent number')),
              TextField(controller: _url, maxLength: 500, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Link to the record (https://…)')),
              TextField(
                controller: _statement,
                maxLength: 1000,
                minLines: 3,
                maxLines: 6,
                decoration: const InputDecoration(labelText: 'Statement', hintText: 'How you own it: e.g. written before joining, registered on…'),
              ),
            ]),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: _send, child: const Text('Send for review')),
        ],
      );
}
