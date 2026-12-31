import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _errors = {
  'time_taken': 'Someone else just booked that time.',
  'time_not_open': 'That time is no longer open.',
  'time_not_found': 'That time is no longer open.',
  'guardian_busy': 'You already have an appointment then.',
  'appointment_not_found': 'That appointment can\'t be changed any more.',
  'time_overlaps': 'You already offer a time then.',
  'time_past': 'Choose a time that hasn\'t passed.',
  'time_skipped': 'The clocks change that day, so that time doesn\'t exist.',
  'time_length': 'The end must be after the start, and within 4 hours.',
};
const _statuses = {'booked': 'Booked', 'open': 'Open', 'withdrawn': 'Withdrawn', 'cancelled': 'Booking cancelled'};

/// "15:05" as "3:05 PM".
String _clock(String hhmm) {
  final parts = hhmm.split(':');
  if (parts.length != 2) return hhmm;
  return fmtTime(DateTime(2000, 1, 1, int.tryParse(parts[0]) ?? 0, int.tryParse(parts[1]) ?? 0));
}

/// The date and time on the school's clock, which the server works out.
String _when(Json row) {
  final local = obj(row['local']);
  final day = date('${str(local['day'])}T12:00:00');
  return '${fmtDay(day)}, ${_clock(str(local['starts']))} to ${_clock(str(local['ends']))} ${str(local['zone'])}';
}

bool _coming(Json row) => DateTime.tryParse(str(row['startsAt']))?.isAfter(DateTime.now()) ?? false;

class _Data {
  const _Data(this.rows, this.children, this.open);
  final List<Json> rows;
  final List<ChildSummary> children;
  final Map<String, List<Json>> open;
}

/// APP-02: parent–teacher appointments. A guardian books and cancels, a teacher
/// offers times and cancels or withdraws them, and a principal or vice principal
/// sees the school's bookings and cancels (/api/appointments). Never queued offline.
class AppointmentsScreen extends StatefulWidget {
  const AppointmentsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Appointments')), body: const AppointmentsScreen()),
      ));

  @override
  State<AppointmentsScreen> createState() => _AppointmentsScreenState();
}

class _AppointmentsScreenState extends State<AppointmentsScreen> {
  final _place = TextEditingController();
  DateTime? _day;
  TimeOfDay? _starts, _ends;
  bool _busy = false;
  int _version = 0;

  @override
  void dispose() {
    _place.dispose();
    super.dispose();
  }

  Future<_Data> _load(bool parent) async {
    final api = AppScope.read(context).api;
    final rows = objs((await api.get('/api/appointments'))['data']);
    if (!parent) return _Data(rows, const [], const {});
    final children = objs(obj((await api.get('/api/home'))['data'])['children']).map(ChildSummary.fromJson).toList();
    final open = <String, List<Json>>{};
    for (final k in children) {
      open[k.id] = objs((await api.get('/api/appointments/open?studentId=${Uri.encodeQueryComponent(k.id)}'))['data']);
    }
    return _Data(rows, children, open);
  }

  /// A write whose reply was lost may have been saved, so the lists are read again before anyone tries twice.
  Future<void> _send(String path, Map<String, Object?> body, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(
          context,
          e.isOffline || e.status >= 500
              ? 'We couldn\'t confirm that. Check the list before trying again.'
              : _errors[e.error] ?? 'That didn\'t work.');
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _version++;
      });
    }
  }

  Future<void> _confirmThen(String title, String text, String action, String path, String done) async {
    final yes = await confirm(context, title: title, text: text, action: action, dismiss: 'Keep it', danger: true);
    if (yes && mounted) await _send(path, const {}, done);
  }

  Widget _row(String when, String title, String detail, List<Widget> buttons) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(when, style: Theme.of(context).textTheme.titleSmall),
          Text(title),
          Text(detail, style: Theme.of(context).textTheme.bodySmall),
          if (buttons.isNotEmpty) Wrap(spacing: 8, runSpacing: 8, children: buttons),
        ]),
      );

  Widget _button(String label, String name, VoidCallback onPressed) => OutlinedButton(
        style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
        onPressed: _busy ? null : onPressed,
        child: Text(label, semanticsLabel: '$label: $name'),
      );

  Widget _booking(Json a, String role) {
    final parent = role == 'parent', teacher = role == 'teacher';
    final when = _when(a), status = str(a['status']);
    final title = parent
        ? '${str(a['teacher'])} about ${str(a['student'])}'
        : teacher
            ? (a['student'] == null ? 'No family booked' : '${str(a['guardian'])} about ${str(a['student'])}')
            : '${str(a['teacher'])} with ${str(a['guardian'])} about ${str(a['student'])}';
    final detail = [if (parent) str(a['school']), str(a['place']), _statuses[status] ?? status].join(' · ');
    final name = '$when, $title';
    final told = parent ? 'The teacher is told.' : teacher ? 'The family is told.' : 'The teacher and the family are told.';
    return _row(when, title, detail, [
      if (_coming(a) && status == 'booked')
        _button('Cancel booking', name,
            () => _confirmThen('Cancel this appointment?', '$when. $told', 'Cancel booking', '/api/appointments/${str(a['bookingId'])}/cancel', 'Appointment cancelled.')),
      if (teacher && _coming(a) && (status == 'booked' || status == 'open'))
        _button(
            'Withdraw time',
            name,
            () => _confirmThen(
                'Withdraw this time?',
                status == 'booked' ? '$when. The family\'s booking is cancelled and they\'re told.' : '$when. Families can no longer book it.',
                'Withdraw time',
                '/api/appointments/times/${str(a['timeId'])}/withdraw',
                'Time withdrawn.')),
    ]);
  }

  Future<void> _pickDay() async {
    final today = DateTime.now();
    // Yesterday is allowed because the school's day can be behind this phone's; the server refuses a past time.
    final picked = await showDatePicker(
        context: context, initialDate: _day ?? today, firstDate: today.subtract(const Duration(days: 1)), lastDate: today.add(const Duration(days: 365)));
    if (picked != null && mounted) setState(() => _day = picked);
  }

  Future<void> _pickTime(bool start) async {
    // The end opens a quarter of an hour after the chosen start.
    final from = _starts ?? const TimeOfDay(hour: 15, minute: 0);
    final later = from.hour * 60 + from.minute + 15;
    final picked = await showTimePicker(
        context: context, initialTime: start ? from : _ends ?? TimeOfDay(hour: (later ~/ 60) % 24, minute: later % 60));
    if (picked == null || !mounted) return;
    setState(() {
      if (start) {
        _starts = picked;
      } else {
        _ends = picked;
      }
    });
  }

  static String _hhmm(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

  Future<void> _offer() async {
    final day = _day, starts = _starts, ends = _ends, place = _place.text.trim();
    if (day == null || starts == null || ends == null || place.isEmpty) {
      toast(context, 'Choose a date, a start, an end and a place.');
      return;
    }
    await _send('/api/appointments/times', {'day': isoDate(day), 'starts': _hhmm(starts), 'ends': _hhmm(ends), 'place': place}, 'Time offered.');
  }

  Widget _offerForm() => SectionCard(title: 'Offer a time', children: [
        const Text('Use your school\'s local time.'),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          OutlinedButton(onPressed: _pickDay, child: Text(_day == null ? 'Choose date' : 'Date: ${fmtDay(_day)}')),
          OutlinedButton(onPressed: () => _pickTime(true), child: Text(_starts == null ? 'Choose start' : 'Starts: ${_clock(_hhmm(_starts!))}')),
          OutlinedButton(onPressed: () => _pickTime(false), child: Text(_ends == null ? 'Choose end' : 'Ends: ${_clock(_hhmm(_ends!))}')),
        ]),
        TextField(controller: _place, maxLength: 60, decoration: const InputDecoration(labelText: 'Where (for example Room 12, or Phone)')),
        FilledButton(onPressed: _busy ? null : _offer, child: const Text('Offer this time')),
      ]);

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role ?? '';
    final parent = role == 'parent', teacher = role == 'teacher';
    return Loader<_Data>(
      key: ValueKey(_version),
      load: () => _load(parent),
      builder: (context, data, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        if (teacher) _offerForm(),
        SectionCard(title: parent ? 'Your appointments' : teacher ? 'My times' : 'School appointments', children: [
          if (data.rows.isEmpty)
            EmptyState(parent ? 'You have no appointments.' : teacher ? 'You haven\'t offered any times.' : 'No appointments are booked.'),
          for (final a in data.rows) _booking(a, role),
        ]),
        for (final k in data.children)
          SectionCard(title: 'Book a time for ${k.name}', children: [
            if (data.open[k.id]!.isEmpty) EmptyState('${k.name}\'s teachers have no open times.'),
            for (final o in data.open[k.id]!)
              _row(_when(o), str(o['teacher']), str(o['place']), [
                _button('Book', '${_when(o)}, ${str(o['teacher'])} for ${k.name}',
                    () => _send('/api/appointments', {'timeId': str(o['timeId']), 'studentId': k.id}, 'Booked.')),
              ]),
          ]),
      ]),
    );
  }
}
