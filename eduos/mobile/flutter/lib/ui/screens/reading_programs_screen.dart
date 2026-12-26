import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _roles = {'superintendent', 'principal', 'vice_principal', 'counselor'};
const _status = {'draft': ('expected', 'Draft'), 'published': ('present', 'Published'), 'retired': ('absent', 'Retired')};
const _windows = {'fall': 'Fall', 'winter': 'Winter', 'spring': 'Spring'};
const _grades = {'pre_k': 'Pre-K'};

String _grade(Object? g) => _grades[str(g)] ?? str(g);

/// LRN-09: the way in to the district's reading screeners, for the staff who
/// record and void results (the server refuses everyone else).
class ReadingProgramsEntry extends StatelessWidget {
  const ReadingProgramsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!_roles.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Reading screening', children: [
      const Text('District reading screeners, their bands and dated results.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => ReadingProgramsScreen.open(context),
        icon: const Icon(Icons.menu_book_outlined),
        label: const Text('Open reading screening'),
      ),
    ]);
  }
}

/// LRN-09: the district's reading programs with their score bands
/// (/api/learning/reading-programs). Programs are set up and results are
/// recorded on the web. A result shows the district's band label only.
class ReadingProgramsScreen extends StatelessWidget {
  const ReadingProgramsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Reading screening')), body: const ReadingProgramsScreen()),
      ));

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<List<Json>>(
      load: () async {
        final list = objs((await api.get('/api/learning/reading-programs'))['data']);
        return [for (final p in list) obj((await api.get('/api/learning/reading-programs/${str(p['id'])}'))['data'])];
      },
      builder: (context, list, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Reading screening', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('The district sets up programs and records results on the web.'),
        ]),
        if (list.isEmpty) const SectionCard(children: [EmptyState('No reading programs yet.')]),
        for (final p in list)
          Builder(builder: (context) {
            final (chip, chipText) = _status[str(p['status'])] ?? ('expected', str(p['status']));
            final bands = objs(p['bands']);
            return SectionCard(children: [
              Text(str(p['name']), style: Theme.of(context).textTheme.titleMedium),
              Text('${str(p['screener_name'])} · grades ${_grade(p['grade_min'])} to ${_grade(p['grade_max'])}'),
              if (bands.isEmpty) const Text('No bands yet.'),
              for (final b in bands) Text('${str(b['label'])}: from ${str(b['min_score'])} up to ${str(b['max_score'])}'),
              Row(children: [
                StatusChip(chip, text: chipText),
                const Spacer(),
                if (str(p['status']) != 'draft')
                  TextButton(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ReadingResultsScreen(program: p))),
                    child: Text('Results for ${str(p['name'])}'),
                  ),
              ]),
            ]);
          }),
      ]),
    );
  }
}

/// LRN-09: one program's screening history, voided results included, with
/// void (and a reason) for an unvoided one.
class ReadingResultsScreen extends StatefulWidget {
  const ReadingResultsScreen({super.key, required this.program});

  final Json program;

  @override
  State<ReadingResultsScreen> createState() => _ReadingResultsScreenState();
}

class _ReadingResultsScreenState extends State<ReadingResultsScreen> {
  Key _key = UniqueKey();
  String _window = '';
  bool _busy = false;

  String get _id => str(widget.program['id']);

  Future<void> _void(Json r, String who) async {
    final reason = await promptText(context, title: 'Void $who\'s result?', text: 'The record stays in the history.', label: 'Reason', action: 'Void');
    if (!mounted || reason == null) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/learning/reading-results/${str(r['id'])}/void', {'reason': reason});
      if (!mounted) return;
      toast(context, 'Voided. The record stays in the history.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, e.error == 'reading_result_conflict' ? 'That result is already voided.' : (e.isOffline ? 'You\'re offline. Nothing was changed.' : 'That didn\'t work.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final bandOf = {for (final b in objs(widget.program['bands'])) str(b['id']): str(b['label'])};
    return Scaffold(
      appBar: AppBar(title: Text(str(widget.program['name']))),
      body: Loader<(List<Json>, Map<String, String>)>(
        key: _key,
        load: () async {
          final path = _window.isEmpty ? '/api/learning/reading-programs/$_id/results' : '/api/learning/reading-programs/$_id/results?window=$_window';
          final results = objs((await api.get(path))['data']);
          var names = <String, String>{};
          try {
            final people = objs(obj((await api.get('/api/interventions/people'))['data'])['students']);
            names = {for (final s in people) str(s['id']): str(s['displayName'])};
          } on ApiException {
            // Names are a convenience; the results still show without them.
          }
          return (results, names);
        },
        builder: (context, data, reload) {
          final (results, names) = data;
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(children: [
              const Text('Dated screening scores and the district\'s band label for each.'),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _window,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Screening window'),
                items: [
                  const DropdownMenuItem(value: '', child: Text('All windows')),
                  for (final w in _windows.entries) DropdownMenuItem(value: w.key, child: Text(w.value)),
                ],
                onChanged: (v) => setState(() {
                  _window = v ?? '';
                  _key = UniqueKey();
                }),
              ),
            ]),
            if (results.isEmpty) const SectionCard(children: [EmptyState('No results for this window.')]),
            for (final r in results)
              Builder(builder: (context) {
                final who = names[str(r['student_id'])] ?? 'A student';
                final voided = r['voided_at'] != null;
                final day = DateTime.tryParse(str(r['administered_on']));
                return SectionCard(children: [
                  Text('$who · ${str(r['score'])} · ${bandOf[str(r['band_id'])] ?? 'Band'}', style: Theme.of(context).textTheme.titleMedium),
                  Text([
                    '${_windows[str(r['screening_window'])] ?? str(r['screening_window'])} ${str(r['school_year'])}',
                    if (day != null) '${fmtDay(day)}, ${day.year}',
                    if (str(r['void_reason']).isNotEmpty) 'Voided: ${str(r['void_reason'])}',
                  ].join(' · ')),
                  Row(children: [
                    StatusChip(voided ? 'absent' : 'present', text: voided ? 'Voided' : 'Recorded'),
                    const Spacer(),
                    if (!voided) TextButton(onPressed: _busy ? null : () => _void(r, who), child: const Text('Void')),
                  ]),
                ]);
              }),
          ]);
        },
      ),
    );
  }
}
