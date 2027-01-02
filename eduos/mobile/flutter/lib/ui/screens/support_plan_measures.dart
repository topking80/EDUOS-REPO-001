import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// LRN-08: a support plan's progress measures inside the student support
/// screen. Each measure shows its baseline, target and the dated values as a
/// plain list; on an active plan an allowed role records a value. The server
/// decides who may read (the plan's lead, its active team and the school's or
/// district's managers); a refused read hides this section. Adding and
/// retiring measures is on the web. Observed values only: no predictions,
/// trend lines or labels about the child.
class SupportPlanMeasures extends StatefulWidget {
  const SupportPlanMeasures({super.key, required this.planId, required this.planActive, required this.planStart, required this.draft});

  final String planId;
  final bool planActive;
  final String planStart;

  /// Held by the screen, so what is typed outlives a reload of it.
  final Draft draft;

  @override
  State<SupportPlanMeasures> createState() => _SupportPlanMeasuresState();
}

String _n(Object? v) {
  final d = number(v);
  if (d == null) return str(v);
  return d == d.roundToDouble() ? d.toInt().toString() : d.toString();
}

String _day(Object? v) {
  final d = DateTime.tryParse(str(v));
  return d == null ? str(v) : '${fmtDay(d)}, ${d.year}';
}

String _iso(DateTime d) => DateUtils.dateOnly(d).toIso8601String().substring(0, 10);

class _SupportPlanMeasuresState extends State<SupportPlanMeasures> {
  late Future<List<Json>?> _future = _load();
  bool _busy = false;

  String get _base => '/api/interventions/plans/${widget.planId}/measures';

  Future<List<Json>?> _load() async {
    final draft = widget.draft;
    try {
      return objs((await AppScope.read(context).api.get(_base))['data']);
    } on ApiException catch (e) {
      if (e.status == 403 || e.status == 404) {
        draft.clear(); // refused: nothing typed about the child stays
        return null;
      }
      rethrow;
    }
  }

  Future<void> _record(Json m) async {
    final id = str(m['id']);
    final draft = widget.draft;
    if (draft.sending) return;
    final value = double.tryParse(draft.text('value/$id').text.trim());
    if (value == null || !value.isFinite || value.abs() > 1e9) return toast(context, 'Enter the value you observed.');
    final note = draft.text('note/$id').text.trim();
    final day = draft.values['day/$id'] as DateTime? ?? DateTime.now();
    final api = AppScope.read(context).api, path = '$_base/$id/points';
    setState(() => _busy = true);
    try {
      // The date stays for the next value; the value and note are cleared once the server has them.
      await draft.send(
          () => api.post(path, {
                'observed_on': _iso(day),
                'value': value == value.roundToDouble() ? value.toInt() : value,
                if (note.isNotEmpty) 'note': note,
              }),
          only: ['value/$id', 'note/$id']);
      if (!mounted) return;
      toast(context, 'Recorded.');
      setState(() {
        _future = _load();
      });
    } on ApiException catch (e) {
      // Access ended: nothing typed about the child stays, on screen or for a later reload.
      if (e.status == 404 || (e.status == 403 && e.error != 'csrf_validation_failed')) draft.clear();
      if (!mounted) return;
      toast(
          context,
          switch (e.error) {
            'duplicate' => 'That date already has a value for this measure.',
            'invalid_observation_date' => 'The date must fall between the plan\'s start and today.',
            'plan_not_active' => 'Values can be recorded only on active plans.',
            'measure_not_active' => 'That measure is retired.',
            _ when e.isOffline => 'You\'re offline. This needs a connection.',
            _ => 'Could not record the value.',
          });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<Json>?>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Padding(padding: EdgeInsets.all(8), child: Center(child: CircularProgressIndicator()));
        }
        if (snap.hasError) {
          return Row(children: [
            const Expanded(child: Text('Couldn\'t load progress measures.')),
            TextButton(
                onPressed: () => setState(() {
                      _future = _load();
                    }),
                child: const Text('Retry')),
          ]);
        }
        final measures = snap.data;
        if (measures == null) return const SizedBox.shrink();
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Semantics(header: true, child: Text('Progress measures', style: Theme.of(context).textTheme.titleSmall)),
          const Text('Observed values against a baseline and target.'),
          if (measures.isEmpty) const EmptyState('No progress measures yet.'),
          for (final m in measures) ..._measure(context, m),
        ]);
      },
    );
  }

  List<Widget> _measure(BuildContext context, Json m) {
    final id = str(m['id']);
    final name = '${str(m['name'])} (${str(m['unit'])})';
    final summary = obj(m['summary']);
    final points = objs(m['points']);
    final retired = m['status'] == 'retired';
    final aim = m['direction'] == 'increase' ? 'higher is the goal' : 'lower is the goal';
    final latest = summary.containsKey('latest_value') ? ' · latest ${_n(summary['latest_value'])}' : '';
    final canRecord = widget.planActive && !retired;
    return [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(name),
        subtitle: Text('Baseline ${_n(m['baseline'])} · target ${_n(m['target'])} · $aim · ${integer(summary['points_count'])} recorded$latest'),
        trailing: retired
            ? const StatusChip('absent', text: 'Retired')
            : boolean(summary['met_target'])
                ? const StatusChip('present', text: 'Target reached')
                : null,
      ),
      if (retired) Text('Retired ${_day(m['retired_at'])}: ${str(m['retire_reason'])}'),
      if (points.isEmpty) const EmptyState('No values recorded yet.'),
      for (final p in points)
        Text('${_day(p['observed_on'])} · ${_n(p['value'])}${str(p['note']).isEmpty ? '' : ' · ${str(p['note'])}'}'),
      if (canRecord) ...[
        ListTile(
          key: ValueKey('measure-day-$id'),
          contentPadding: EdgeInsets.zero,
          title: Text('Date observed for $name'),
          subtitle: Text(_iso(widget.draft.values['day/$id'] as DateTime? ?? DateTime.now())),
          onTap: () async {
            final today = DateUtils.dateOnly(DateTime.now());
            final start = DateTime.tryParse(widget.planStart) ?? today;
            final first = start.isAfter(today) ? today : start;
            // A date kept through a reload may now be before the plan's start.
            final kept = widget.draft.values['day/$id'] as DateTime? ?? today;
            final value = await showDatePicker(
                context: context,
                initialDate: kept.isBefore(first) ? first : kept,
                firstDate: first,
                lastDate: today);
            if (value != null && mounted) setState(() => widget.draft.values['day/$id'] = value);
          },
        ),
        TextField(
          key: ValueKey('measure-value-$id'),
          controller: widget.draft.text('value/$id'),
          keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
          decoration: InputDecoration(labelText: 'Value in ${str(m['unit'])}'),
        ),
        TextField(
          key: ValueKey('measure-note-$id'),
          controller: widget.draft.text('note/$id'),
          maxLength: 500,
          decoration: const InputDecoration(labelText: 'Note (optional, leave out diagnoses)'),
        ),
        FilledButton(
          key: ValueKey('measure-record-$id'),
          onPressed: _busy ? null : () => _record(m),
          child: const Text('Record value'),
        ),
      ],
      const Divider(),
    ];
  }
}
