import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'family_library_screen.dart' show RenewLoanButton;
import 'library_management_screens.dart';
import 'reading_log_card.dart';
import 'school_supplies_screen.dart';

const _circulators = {'principal', 'superintendent', 'it_admin', 'librarian'};
final _uuid = RegExp(r'^[0-9a-f-]{36}$', caseSensitive: false);
const _holdErrors = {
  'reservation_already_exists': 'That student already has a hold on this book.',
  'invalid_reservation_transition': 'That hold had already changed. The list is up to date now.',
  'borrower_not_active_in_district': 'That student isn\'t active in the district.',
  'student_card_not_found': 'Student card was not recognized.',
};
const _noticeName = {'overdue_digest': 'Overdue notice', 'due_soon': 'Due-soon reminder'};

class _Desk {
  const _Desk(this.inventory, this.activeLoans, this.totals, this.holds, this.overdue, this.notices,
      {required this.loansFailed, required this.holdsFailed, required this.overdueFailed});
  // A failed feed is not an empty list.
  final bool loansFailed, holdsFailed, overdueFailed;
  final List<Json> inventory, activeLoans, holds, overdue;
  final Json totals;
  // Null when the caller has no school (district roles): notices are per school.
  final List<Json>? notices;
}

/// Library desk: check in and check out by barcode. Works with Bluetooth
/// keyboard-style scanners: scan into the focused field; Enter submits.
class LibraryDeskScreen extends StatefulWidget {
  const LibraryDeskScreen({super.key});

  @override
  State<LibraryDeskScreen> createState() => _LibraryDeskScreenState();
}

class _LibraryDeskScreenState extends State<LibraryDeskScreen> {
  final Key _key = UniqueKey();
  final _checkIn = TextEditingController(), _book = TextEditingController(), _borrower = TextEditingController();
  final _holdBook = TextEditingController(), _holdWho = TextEditingController();
  final _find = TextEditingController(), _gradeBook = TextEditingController();
  List<Json>? _found;
  Json? _reader;
  int? _bookGrade;
  final _checkInFocus = FocusNode(), _bookFocus = FocusNode();
  // One desk transaction at a time: a double scan or double tap can't send a
  // second return or checkout while the first is in flight.
  bool _busy = false;
  late DateTime _due = DateUtils.dateOnly(DateTime.now()).add(const Duration(days: 14));
  String _status = 'Ready for scan.';
  bool _ok = true;

  @override
  void dispose() {
    for (final c in [_checkIn, _book, _borrower, _holdBook, _holdWho, _find, _gradeBook]) {
      c.dispose();
    }
    _checkInFocus.dispose();
    _bookFocus.dispose();
    super.dispose();
  }

  void _say(String msg, {bool good = true}) {
    setState(() {
      _status = msg;
      _ok = good;
    });
    SemanticsService.sendAnnouncement(View.of(context), msg, TextDirection.ltr);
  }

  String _err(ApiException e, String fallback) => e.isOffline ? 'You\'re offline. The desk needs a connection.' : (e.error ?? fallback).replaceAll('_', ' ');

  /// Puts the cursor back in [field] for the next scan; after a problem the
  /// text is selected, so the next scan replaces it.
  void _ready(FocusNode node, TextEditingController field, {bool select = false}) {
    if (select) field.selection = TextSelection(baseOffset: 0, extentOffset: field.text.length);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) node.requestFocus();
    });
  }

  Future<void> _return(_Desk d, Future<void> Function() reload) async {
    if (_busy) return;
    final code = _checkIn.text.trim();
    void problem(String msg) {
      _say(msg, good: false);
      _ready(_checkInFocus, _checkIn, select: true);
    }

    if (code.isEmpty) return problem('Scan a barcode first.');
    if (d.loansFailed) return problem('Check-in stopped: loans couldn’t be loaded. Retry loans first.');
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    try {
      final item = await libraryItemByBarcode(api, code);
      if (item == null) return problem('No matching book barcode in this school\'s inventory.');
      final out = d.activeLoans.where((x) => x['item_id'] == item['id']).toList();
      if (out.isEmpty) return problem('No active loan for this book.');
      var loan = out.first;
      // A barcode names the title, not the copy: with two or more copies out, the returning student's card picks the loan.
      if (out.length > 1) {
        if (!mounted) return;
        final card = await promptText(context,
            title: '${out.length} copies of ${str(item['title'])} are out',
            text: 'Scan the card of the student returning it, or enter their account ID.',
            label: 'Student card or account ID',
            action: 'Return their copy',
            maxLength: 80);
        if (!mounted) return;
        if (card == null) return problem('Check-in stopped.');
        var who = card;
        if (!_uuid.hasMatch(who)) {
          try {
            who = str(obj((await api.post('/api/library/borrower-cards/lookup', {'barcode': card})).data)['borrowerUserId']);
          } on ApiException catch (e) {
            if (e.isOffline) rethrow;
            who = '';
          }
        }
        final theirs = out.where((x) => x['borrower_user_id'] == who).firstOrNull;
        if (theirs == null) return problem('Check-in stopped: no loan of this book for that student.');
        loan = theirs;
      }
      await api.post('/api/library/loans/${loan['id']}/return', {'disposition': 'returned'});
      _checkIn.clear();
      _say('Returned: ${item['title']}');
      await reload();
      _ready(_checkInFocus, _checkIn);
    } on ApiException catch (e) {
      problem(_err(e, 'Return could not be completed.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _checkout(_Desk d, Future<void> Function() reload) async {
    if (_busy) return;
    final api = AppScope.read(context).api;
    var borrower = _borrower.text.trim();
    if (borrower.isEmpty) return _say('Scan the borrower\'s card first.', good: false);
    setState(() => _busy = true);
    try {
      final item = await libraryItemByBarcode(api, _book.text.trim());
      if (item == null) return _say('Book barcode not found.', good: false);
      if (!_uuid.hasMatch(borrower)) {
        borrower = str(obj((await api.post('/api/library/borrower-cards/lookup', {'barcode': borrower})).data)['borrowerUserId']);
        if (borrower.isEmpty) return _say('Student card was not recognized.', good: false);
      }
      await api.post('/api/library/loans/checkout', {
        'itemId': item['id'],
        'borrowerUserId': borrower,
        'dueAt': DateTime(_due.year, _due.month, _due.day, 23, 59).toUtc().toIso8601String(),
      });
      _book.clear();
      _borrower.clear();
      _say('Checked out: ${item['title']}');
      await reload();
      _ready(_bookFocus, _book);
    } on ApiException catch (e) {
      _say(e.status == 404 ? 'Student card was not recognized.' : _err(e, 'Checkout could not be completed.'), good: false);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // APP-09 (1.2a, 1.2b): a hold goes waiting, ready, picked up, or is cancelled (db/237).
  Future<void> _write(Future<String> Function() run, Future<void> Function() reload) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final msg = await run();
      if (mounted) toast(context, msg);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. The desk needs a connection.' : _holdErrors[e.error] ?? 'That didn\'t work.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await reload();
  }

  Future<void> _holdTo(Json r, String status, String done, Future<void> Function() reload) async {
    if (status == 'cancelled' &&
        !await confirm(context, title: 'Cancel the hold on ${str(r['title'])}?', text: 'The student leaves the queue for this book.', action: 'Cancel hold', danger: true)) {
      return;
    }
    if (!mounted) return;
    final api = AppScope.read(context).api;
    await _write(() async {
      await api.post('/api/library/reservations/${r['id']}/status', {'status': status});
      return done;
    }, reload);
  }

  Future<void> _placeHold(_Desk d, Future<void> Function() reload) async {
    final api = AppScope.read(context).api;
    var borrower = _holdWho.text.trim();
    if (borrower.isEmpty) return toast(context, 'Scan the student\'s card first.');
    await _write(() async {
      final item = await libraryItemByBarcode(api, _holdBook.text.trim());
      if (item == null) return 'Book barcode not found.';
      if (!_uuid.hasMatch(borrower)) borrower = str(obj((await api.post('/api/library/borrower-cards/lookup', {'barcode': borrower})).data)['borrowerUserId']);
      await api.post('/api/library/reservations', {'itemId': item['id'], 'borrowerUserId': borrower});
      _holdBook.clear();
      _holdWho.clear();
      return 'Hold placed.';
    }, reload);
  }

  // A notice goes to the student and their family and names no book or student (db/238); a book gets one of each kind a day.
  Future<void> _send(String type, String label, String text, Future<void> Function() reload) async {
    if (!await confirm(context, title: '$label?', text: text, action: label)) return;
    if (!mounted) return;
    final api = AppScope.read(context).api;
    await _write(() async {
      final n = integer(obj((await api.post('/api/library/notices/prepare-overdue', {'noticeType': type})).data)['queued']);
      return n == 0 ? 'Nothing new to send today.' : 'Sent for $n ${n == 1 ? 'book' : 'books'}.';
    }, reload);
  }

  // APP-09 (1.2c): the school's leaders and its librarian find a learner to open
  // their reading log. A librarian has no student directory, only the library's
  // own school-only search, which needs two characters or more.
  Future<void> _findReader() async {
    final app = AppScope.read(context), q = _find.text.trim();
    final librarian = app.me?.role == 'librarian';
    if (librarian && q.length < 2) return toast(context, 'Type at least two letters of the name or number.');
    try {
      final path = librarian ? '/api/library/reading/students' : '/api/students';
      final list = objs((await app.api.get('$path?q=${Uri.encodeQueryComponent(q)}&limit=20'))['data']);
      if (mounted) setState(() => _found = list);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. The desk needs a connection.' : 'That didn\'t work.');
    }
  }

  Future<void> _setGrade(_Desk d) async {
    final api = AppScope.read(context).api;
    try {
      final item = await libraryItemByBarcode(api, _gradeBook.text.trim());
      if (item == null) {
        if (mounted) toast(context, 'Book barcode not found.');
        return;
      }
      await api.put('/api/library/items/${item['id']}/reading-grade', {'readingGrade': _bookGrade});
      _gradeBook.clear();
      if (mounted) toast(context, '${str(item['title'])}: ${readingGrade(_bookGrade)}.');
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. The desk needs a connection.' : 'That didn\'t work.');
    }
  }

  Widget _feedError(String what, Future<void> Function() reload) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Semantics(liveRegion: true, child: Text('Couldn’t load $what. This list may be incomplete.')),
        OutlinedButton(
          onPressed: () {
            // Clear a "Check-in stopped" left from before the retry.
            if (_status.startsWith('Check-in stopped')) {
              setState(() {
                _status = 'Ready for scan.';
                _ok = true;
              });
            }
            reload();
          },
          child: Text('Retry $what'),
        ),
      ]);

  Widget _holdTile(Json r, bool circulate, Future<void> Function() reload) {
    final ready = r['status'] == 'ready';
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ListTile(
        dense: true,
        contentPadding: EdgeInsets.zero,
        title: Text(str(r['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(ready ? 'Ready since ${fmtDay(date(r['ready_at']))}' : 'Waiting since ${fmtDay(date(r['created_at']))}'),
        trailing: ready ? const StatusChip('present', text: 'Ready') : const StatusChip('expected', text: 'Waiting'),
      ),
      if (circulate)
        Wrap(spacing: 8, children: [
          FilledButton.tonal(
            onPressed: _busy ? null : () => _holdTo(r, ready ? 'fulfilled' : 'ready', ready ? 'Marked picked up.' : 'Marked ready for pick-up.', reload),
            child: Text(ready ? 'Picked up' : 'Ready for pick-up', semanticsLabel: '${ready ? 'Picked up' : 'Ready for pick-up'}: ${str(r['title'])}'),
          ),
          OutlinedButton(
            onPressed: _busy ? null : () => _holdTo(r, 'cancelled', 'Hold cancelled.', reload),
            child: Text('Cancel', semanticsLabel: 'Cancel hold: ${str(r['title'])}'),
          ),
        ]),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final circulate = _circulators.contains(app.me?.role);
    final findReaders = const {'principal', 'superintendent', 'librarian'}.contains(app.me?.role);
    return Loader<_Desk>(
      key: _key,
      load: () async {
        Future<Map<String, Object?>?> optional(String path) async {
          try {
            return await app.api.get(path);
          } on ApiException catch (e) {
            if (e.isUnauthorized || e.isOffline) rethrow;
            return null;
          }
        }

        final school = app.me?.schoolId != null;
        final r = await Future.wait([
          optional('/api/library/inventory'),
          optional('/api/library/loans'),
          optional('/api/library/summary'),
          optional('/api/library/reservations?status=ready'),
          optional('/api/library/reservations?status=queued'),
          optional('/api/library/overdue'),
          if (school) optional('/api/library/notices'),
        ]);
        List<Json> only(Map<String, Object?>? res, String status) => objs(res?['data']).where((x) => x['status'] == status).toList();
        return _Desk(
          objs(r[0]?['data']),
          objs(r[1]?['data']).where((x) => x['returned_at'] == null).toList(),
          obj(obj(r[2]?['data'])['totals']),
          [...only(r[3], 'ready'), ...only(r[4], 'queued')],
          objs(r[5]?['data']),
          school ? objs(r[6]?['data']) : null,
          loansFailed: r[1] == null,
          holdsFailed: r[3] == null || r[4] == null,
          overdueFailed: r[5] == null,
        );
      },
      builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        Semantics(header: true, child: Text('Library desk', style: Theme.of(context).textTheme.titleLarge)),
        Text('Pair a Bluetooth barcode scanner as a keyboard, tap a field and scan. Most scanners send Enter automatically.', style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 8),
        SectionCard(children: [
          Row(children: [
            Expanded(child: StatTile(integer(d.totals['titles']), 'titles')),
            Expanded(child: StatTile(integer(d.totals['copies']), 'copies')),
            Expanded(child: StatTile(integer(d.totals['available']), 'available')),
            Expanded(child: d.loansFailed ? const Text('checked out unavailable', textAlign: TextAlign.center) : StatTile(d.activeLoans.length, 'checked out')),
          ]),
        ]),
        Semantics(
          liveRegion: true,
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: _ok ? Theme.of(context).colorScheme.secondaryContainer : Theme.of(context).colorScheme.errorContainer,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(_status),
          ),
        ),
        SectionCard(title: 'Check in a book', children: [
          TextField(
            controller: _checkIn,
            focusNode: _checkInFocus,
            autocorrect: false,
            textInputAction: TextInputAction.done,
            onSubmitted: (_) => _return(d, reload),
            decoration: const InputDecoration(labelText: 'Book barcode for check-in'),
          ),
          const SizedBox(height: 8),
          FilledButton(onPressed: _busy ? null : () => _return(d, reload), child: const Text('Check in')),
        ]),
        if (circulate)
          SectionCard(title: 'Check out a book', children: [
            TextField(controller: _book, focusNode: _bookFocus, autocorrect: false, textInputAction: TextInputAction.next, decoration: const InputDecoration(labelText: 'Book barcode for checkout')),
            TextField(
              controller: _borrower,
              autocorrect: false,
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _checkout(d, reload),
              decoration: const InputDecoration(labelText: 'Borrower card or account ID'),
            ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              icon: const Icon(Icons.event),
              label: Text('Due ${fmtDay(_due)}'),
              onPressed: () async {
                final today = DateUtils.dateOnly(DateTime.now());
                final p = await showDatePicker(context: context, initialDate: _due, firstDate: today, lastDate: today.add(const Duration(days: 365)));
                if (p != null) setState(() => _due = p);
              },
            ),
            FilledButton(onPressed: _busy ? null : () => _checkout(d, reload), child: const Text('Check out')),
          ]),
        SectionCard(title: 'Active loans', children: [
          if (d.loansFailed) _feedError('loans', reload) else if (d.activeLoans.isEmpty) const EmptyState('No active loans.'),
          for (final l in d.activeLoans.take(100))
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(str(l['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: Text('${str(l['barcode'], str(l['isbn'], 'No barcode'))} · due ${fmtDay(date(l['due_at']))}'),
              trailing: l['overdue'] == true
                  ? const StatusChip('absent', text: 'Overdue')
                  : Wrap(spacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
                      const StatusChip('expected', text: 'Checked out'),
                      if (circulate) RenewLoanButton(loanId: str(l['id']), title: str(l['title']), reload: reload),
                    ]),
            ),
        ]),
        SectionCard(title: 'Holds', children: [
          Text('A student waiting for a book that\'s out. When it comes back, mark it ready, then picked up.', style: Theme.of(context).textTheme.bodySmall),
          if (d.holdsFailed) _feedError('holds', reload) else if (d.holds.isEmpty) const EmptyState('No one is waiting for a book.'),
          for (final r in d.holds.take(100)) _holdTile(r, circulate, reload),
          if (circulate)
            ExpansionTile(
              title: const Text('Place a hold'),
              tilePadding: EdgeInsets.zero,
              childrenPadding: const EdgeInsets.only(bottom: 8),
              children: [
                TextField(controller: _holdBook, autocorrect: false, textInputAction: TextInputAction.next, decoration: const InputDecoration(labelText: 'Book barcode for a hold')),
                TextField(
                  controller: _holdWho,
                  autocorrect: false,
                  textInputAction: TextInputAction.done,
                  onSubmitted: (_) => _placeHold(d, reload),
                  decoration: const InputDecoration(labelText: 'Borrower card or account ID for a hold'),
                ),
                const SizedBox(height: 8),
                FilledButton(onPressed: _busy ? null : () => _placeHold(d, reload), child: const Text('Place hold')),
              ],
            ),
        ]),
        SectionCard(title: 'Overdue books', children: [
          if (d.overdueFailed) _feedError('overdue books', reload) else if (d.overdue.isEmpty) const EmptyState('No overdue books.'),
          for (final l in d.overdue.take(100))
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(str(l['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: Text('${str(l['barcode'], str(l['isbn'], 'No barcode'))} · due ${fmtDay(date(l['due_at']))}'),
              trailing: const StatusChip('absent', text: 'Overdue'),
            ),
          if (d.notices != null && circulate) ...[
            Text('Notices go to the student and their family in EduOS. They say a library book is overdue or due soon and name no book.', style: Theme.of(context).textTheme.bodySmall),
            Wrap(spacing: 8, children: [
              FilledButton.tonal(
                onPressed: _busy ? null : () => _send('overdue_digest', 'Send overdue notices', 'Each student with an overdue book, and their family, gets a notice. A book gets one a day.', reload),
                child: const Text('Send overdue notices'),
              ),
              OutlinedButton(
                onPressed: _busy ? null : () => _send('due_soon', 'Send due-soon reminders', 'Each student with a book due in the next two days, and their family, gets a reminder. A book gets one a day.', reload),
                child: const Text('Send due-soon reminders'),
              ),
            ]),
          ],
          if (d.notices != null) ...[
            const SizedBox(height: 8),
            Semantics(header: true, child: Text('Notices sent', style: Theme.of(context).textTheme.titleSmall)),
            if (d.notices!.isEmpty) const EmptyState('No notices sent yet.'),
            for (final n in d.notices!.take(20))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(str(n['title'])),
                subtitle: Text('${_noticeName[n['notice_type']] ?? str(n['notice_type'])} · ${fmtDay(date(n['notice_date']))}'),
              ),
          ],
        ]),
        if (findReaders)
          SectionCard(title: 'Reading log', children: [
            Text('Find a student to see and add the books they\'ve finished. It counts books by each book\'s grade level and never scores the student.',
                style: Theme.of(context).textTheme.bodySmall),
            TextField(
              controller: _find,
              textInputAction: TextInputAction.search,
              onSubmitted: (_) => _findReader(),
              decoration: const InputDecoration(labelText: 'Student name or number'),
            ),
            const SizedBox(height: 8),
            FilledButton.tonal(onPressed: _findReader, child: const Text('Find')),
            if (_found != null && _found!.isEmpty) const EmptyState('No student matches.'),
            for (final s in _found ?? const <Json>[])
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(str(s['display_name'])),
                subtitle: Text([if (s['grade_level'] != null) 'Grade ${str(s['grade_level'])}', if (s['school_name'] != null) str(s['school_name'])].join(' · ')),
                trailing: OutlinedButton(
                  onPressed: () => setState(() => _reader = s),
                  child: Text('Open', semanticsLabel: 'Open reading log: ${str(s['display_name'])}'),
                ),
              ),
          ]),
        if (findReaders && _reader != null)
          ReadingLogCard(
            key: ValueKey('reading-${_reader!['id']}'),
            studentId: str(_reader!['id']),
            title: '${str(_reader!['display_name'])}\'s reading log',
            canRecord: true,
            canRemove: (_) => true,
            inventory: d.inventory,
          ),
        if (circulate)
          SectionCard(title: 'Book grade levels', children: [
            Text('A book\'s grade level goes on the reading log each time a student finishes it.', style: Theme.of(context).textTheme.bodySmall),
            TextField(controller: _gradeBook, autocorrect: false, decoration: const InputDecoration(labelText: 'Book barcode for its grade level')),
            DropdownButtonFormField<int?>(
              initialValue: _bookGrade,
              decoration: const InputDecoration(labelText: 'Grade level for this book'),
              items: [for (final g in <int?>[null, for (var i = 0; i <= 12; i++) i]) DropdownMenuItem(value: g, child: Text(g == null ? 'Not set' : readingGrade(g)))],
              onChanged: (g) => setState(() => _bookGrade = g),
            ),
            const SizedBox(height: 8),
            FilledButton.tonal(onPressed: () => _setGrade(d), child: const Text('Save grade level')),
          ]),
        const LibraryManagementEntry(), // LIB-01: requests, the circulation policy and the collection overview
        // OPS-08: the librarian has no Staffing tab, so supply requests open from the desk.
        if (app.me?.role == 'librarian') const SchoolSuppliesEntry(),
      ]),
    );
  }
}
