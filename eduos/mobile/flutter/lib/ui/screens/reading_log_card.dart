import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// APP-09 (1.2c): a learner's reading log. The books they finished, with each
/// book's grade level, and a count of books per grade level. It records what
/// was read and computes no score, level or prediction (db/240). A mistake is
/// removed (voided), never edited.
String readingGrade(Object? g) => g == null ? 'Grade level not set' : g == 0 ? 'Kindergarten' : 'Grade $g';

/// The inventory list stops at 2,000 titles, so a scanned barcode is looked up
/// on the server. Null when no title, or more than one school's title, has it.
// shortcut: a district-wide account gets null when two schools share a barcode; add a school picker if district staff circulate books.
Future<Json?> libraryItemByBarcode(ApiClient api, String code) async {
  if (code.isEmpty) return null;
  final hits = objs((await api.get('/api/library/inventory?barcode=${Uri.encodeQueryComponent(code)}'))['data']).where((x) => x['barcode'] == code).toList();
  return hits.length == 1 ? hits.single : null;
}

const _errors = {
  'invalid_finished_on': 'Pick a day in the last year, not in the future.',
  'invalid_reading_record': 'Add the book\'s title and the day it was finished.',
  'library_item_not_found': 'That book isn\'t in this school\'s library.',
  'reading_record_already_voided': 'That book was already removed.',
};

class ReadingLogCard extends StatefulWidget {
  const ReadingLogCard({super.key, required this.studentId, required this.title, this.canRecord = false, this.canRemove, this.inventory = const []});
  final String studentId, title;
  final bool canRecord;
  final bool Function(Json record)? canRemove;
  // Library books by barcode: staff can scan one instead of typing a title.
  final List<Json> inventory;

  @override
  State<ReadingLogCard> createState() => _ReadingLogCardState();
}

class _ReadingLogCardState extends State<ReadingLogCard> {
  late final _draft = Draft.of(context, 'reading/${widget.studentId}');
  TextEditingController get _book => _draft.text('book');
  int? get _grade => _draft.values['grade'] as int?;
  DateTime get _day => _draft.values['day'] as DateTime? ?? DateUtils.dateOnly(DateTime.now());
  bool _busy = false;
  // Not a Loader: this card sits inside a screen's list, so a failure shows a
  // line in the card instead of a full-screen error.
  late Future<Json?> _log = _load();

  Future<Json?> _load() => AppScope.read(context).api.get('/api/library/reading/${widget.studentId}').then((r) => obj(r['data']), onError: (_) => null);

  Future<void> reload() async {
    final next = _load();
    // Block body: setState must not return a Future.
    setState(() {
      _log = next;
    });
    await next;
  }

  Future<void> _write(Future<void> Function(ApiClient api) run, String done) async {
    if (_busy) return;
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    try {
      await run(api);
      if (mounted) toast(context, done);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Try again when you\'re connected.' : _errors[e.error] ?? 'That didn\'t work.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await reload();
  }

  Future<void> _add() async {
    final draft = _draft;
    if (draft.sending) return;
    final text = _book.text.trim();
    if (text.isEmpty) return toast(context, 'Add the book\'s title first.');
    final day = '${_day.year.toString().padLeft(4, '0')}-${_day.month.toString().padLeft(2, '0')}-${_day.day.toString().padLeft(2, '0')}';
    final grade = _grade;
    // Only the title is cleared: the grade and day stay for the next book.
    await _write((api) => draft.send(() async {
          final item = widget.inventory.isEmpty ? null : await libraryItemByBarcode(api, text);
          await api.post('/api/library/reading/${widget.studentId}',
              item != null ? {'itemId': item['id'], 'finishedOn': day} : {'title': text, if (grade != null) 'readingGrade': grade, 'finishedOn': day});
        }, only: ['book']), 'Added to the reading log.');
  }

  Future<void> _remove(Json r) async {
    final ok = await confirm(context,
        title: 'Remove ${str(r['title'])}?', text: 'It comes off the reading log. The school\'s record keeps a note that it was removed.', action: 'Remove');
    if (!ok || !mounted) return;
    await _write((api) => api.post('/api/library/reading/records/${r['id']}/void'), 'Removed.');
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Json?>(
      future: _log,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done && !snap.hasData) {
          return SectionCard(title: widget.title, children: const [LinearProgressIndicator()]);
        }
        final d = snap.data;
        if (d == null) return SectionCard(title: widget.title, children: const [EmptyState('The reading log couldn\'t load.')]);
        final records = objs(d['records']);
        final byGrade = objs(d['byGrade']).map((g) => '${readingGrade(g['readingGrade'])}, ${integer(g['books'])}').join(' · ');
        return SectionCard(title: widget.title, children: [
          if (records.isEmpty)
            const EmptyState('No books on the reading log yet.')
          else ...[
            Text('${records.length} ${records.length == 1 ? 'book' : 'books'}: $byGrade', style: Theme.of(context).textTheme.bodySmall),
            for (final r in records.take(200))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(str(r['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Text('Finished ${fmtDay(DateTime.tryParse(str(r['finished_on'])))} · ${readingGrade(r['reading_grade'])}'),
                trailing: widget.canRemove?.call(r) == true
                    ? OutlinedButton(
                        onPressed: _busy ? null : () => _remove(r),
                        child: Text('Remove', semanticsLabel: 'Remove ${str(r['title'])}'),
                      )
                    : null,
              ),
          ],
          if (widget.canRecord)
            ExpansionTile(
              initiallyExpanded: _book.text.isNotEmpty,
              title: const Text('Add a book'),
              tilePadding: EdgeInsets.zero,
              childrenPadding: const EdgeInsets.only(bottom: 8),
              children: [
                TextField(
                  controller: _book,
                  maxLength: 300,
                  decoration: InputDecoration(labelText: widget.inventory.isEmpty ? 'Book title' : 'Book barcode or title'),
                ),
                DropdownButtonFormField<int?>(
                  initialValue: _grade,
                  decoration: const InputDecoration(labelText: 'Book\'s grade level, if it isn\'t a library book'),
                  items: [for (final g in <int?>[null, for (var i = 0; i <= 12; i++) i]) DropdownMenuItem(value: g, child: Text(readingGrade(g)))],
                  onChanged: (g) => setState(() => _draft.values['grade'] = g),
                ),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  icon: const Icon(Icons.event),
                  label: Text('Finished ${fmtDay(_day)}'),
                  onPressed: () async {
                    final today = DateUtils.dateOnly(DateTime.now());
                    final p = await showDatePicker(context: context, initialDate: _day, firstDate: today.subtract(const Duration(days: 365)), lastDate: today);
                    if (p != null && mounted) setState(() => _draft.values['day'] = p);
                  },
                ),
                FilledButton(onPressed: _busy ? null : _add, child: const Text('Add a book')),
              ],
            ),
        ]);
      },
    );
  }
}
