import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/bus_location_sharing.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'bus_incident_screens.dart';
import 'reunification_screen.dart';

/// Bus driver: today's run, stop by stop (GET /api/transport/today).
/// Rider check-ins can be queued offline. Vehicle inspections and run controls
/// require a live connection; an unconfirmed safety check is never replayed.
/// TRN-GPS: while the driver's own run is open and this screen is on screen,
/// the phone sends the bus's position (never a rider's, never queued).
class DriverRouteScreen extends StatefulWidget {
  const DriverRouteScreen({super.key, this.location, this.clock});

  /// The phone's location service and clock; tests pass fakes.
  final BusLocationSource? location;
  final DateTime Function()? clock;

  @override
  State<DriverRouteScreen> createState() => _DriverRouteScreenState();
}

class _DriverRouteScreenState extends State<DriverRouteScreen> {
  String? _routeId;
  Key _loaderKey = UniqueKey();

  /// Check-ins saved on this phone but not yet confirmed by the server,
  /// shown on screen only while this screen is open (never persisted here).
  final Map<String, String> _pending = {};

  late final BusLocationSharing _sharing;

  @override
  void initState() {
    super.initState();
    _sharing = BusLocationSharing(source: widget.location, clock: widget.clock, send: _sendLocation, explain: _explainSharing);
  }

  @override
  void dispose() {
    _sharing.dispose();
    super.dispose();
  }

  Future<Object?> _sendLocation(String path, Map<String, Object?> body) async {
    // Signed out, or the session ended: send nothing more.
    if (!mounted || AppScope.read(context).stage != AppStage.signedIn) throw const ApiException(401, 'signed_out');
    return AppScope.read(context).api.post(path, body);
  }

  Future<void> _explainSharing() async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        content: const Text(busLocationExplanation),
        actions: [FilledButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Continue'))],
      ),
    );
  }

  void _reload() => setState(() => _loaderKey = UniqueKey());

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The shell keeps tabs built: sharing pauses while another tab is shown.
    _sharing.setTabOpen(TabVisit.maybeOf(context)?.active ?? true);
    // Once the phone has sent everything it saved, show the server's view again.
    final queued = AppScope.of(context).queued;
    if (queued == 0 && _pending.isNotEmpty) {
      _pending.clear();
      _loaderKey = UniqueKey();
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Column(children: [
      ListenableBuilder(listenable: _sharing, builder: (context, _) => _SharingBanner(_sharing)),
      Expanded(child: Loader<(List<DriverRoute>, Set<String>?)>(
        key: _loaderKey,
        load: () async {
          final routes = objs(obj((await app.api.get('/api/transport/today'))['data'])['routes']).map(DriverRoute.fromJson).toList();
          Set<String>? substitutes;
          try {
            final handoffs = objs((await app.api.get('/api/transport/substitute-handoffs'))['data']);
            substitutes = {for (final h in handoffs) if (h['status'] == 'active') str(h['route_id'])};
          } on ApiException {
            substitutes = null;
          }
          // The server lists only today's runs; share for the driver's open one.
          final open = routes.where((r) => r.run?.live ?? false).firstOrNull;
          if (mounted) _sharing.follow(open?.run?.id, substitute: open == null ? false : substitutes?.contains(open.id), endsAt: open?.run?.sharingEndsAt);
          return (routes, substitutes);
        },
        builder: (context, data, reload) {
          final (routes, substitutes) = data;
          if (routes.isEmpty) return ListView(children: const [EmptyState('No routes are assigned to you.')]);
          final route = routes.where((r) => r.id == _routeId).firstOrNull ??
              routes.where((r) => r.run?.live ?? false).firstOrNull ??
              routes.first;
          return _RouteView(
            key: ValueKey(route.id),
            route: route,
            substitute: substitutes?.contains(route.id),
            routes: routes,
            pending: _pending,
            onPickRoute: (id) => setState(() => _routeId = id),
            onChanged: _reload,
            onPending: (studentId, event) => setState(() => _pending[studentId] = event),
            onRunStarted: (runId) => _sharing.follow(runId, substitute: substitutes?.contains(route.id), ask: true),
            onRunFinished: () => _sharing.follow(null, substitute: false),
          );
        },
      )),
    ]);
  }
}

/// The TRN-GPS banner at the top of the run screen. No map, no coordinates.
class _SharingBanner extends StatelessWidget {
  const _SharingBanner(this.sharing);
  final BusLocationSharing sharing;

  @override
  Widget build(BuildContext context) {
    if (sharing.mode == BusShare.idle) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    final on = sharing.mode == BusShare.sharing;
    final fg = on ? scheme.onPrimaryContainer : scheme.onSurface;
    return Material(
      color: on ? scheme.primaryContainer : scheme.surfaceContainerHighest,
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(on ? Icons.location_on_outlined : Icons.location_off_outlined, size: 20, color: fg),
              const SizedBox(width: 8),
              Expanded(child: Semantics(liveRegion: true, container: true, child: Text(sharing.text, style: TextStyle(color: fg)))),
            ]),
            if (sharing.canStop || sharing.canResume)
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: sharing.canStop
                    ? OutlinedButton(
                        style: OutlinedButton.styleFrom(minimumSize: const Size(0, 48), foregroundColor: fg),
                        onPressed: sharing.stop,
                        child: const Text('Stop sharing', semanticsLabel: 'Stop sharing bus location'),
                      )
                    : FilledButton(
                        style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
                        onPressed: sharing.resume,
                        child: const Text('Resume sharing', semanticsLabel: 'Resume sharing bus location'),
                      ),
              ),
          ]),
        ),
      ),
    );
  }
}

class _RouteView extends StatelessWidget {
  const _RouteView({super.key, required this.route, required this.substitute, required this.routes, required this.pending,
      required this.onPickRoute, required this.onChanged, required this.onPending, required this.onRunStarted, required this.onRunFinished});

  final bool? substitute;
  final DriverRoute route;
  final List<DriverRoute> routes;
  final Map<String, String> pending;
  final ValueChanged<String> onPickRoute;
  final VoidCallback onChanged;
  final void Function(String studentId, String event) onPending;
  final ValueChanged<String> onRunStarted;
  final VoidCallback onRunFinished;

  String _status(RouteRider r) => pending[r.studentId] ?? r.status;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final run = route.run;
    final live = run?.live ?? false;
    final riders = route.stops.expand((s) => s.riders).toList();
    final onBoard = riders.where((r) => _status(r) == 'boarded').toList();
    final dropped = riders.where((r) => _status(r) == 'alighted').length;
    final expected = riders.where((r) => _status(r) == 'expected').length;

    Future<void> checkin(RouteRider rider, RouteStop stop, String event) async {
      try {
        final sent = await app.api.post('/api/transport/runs/${run!.id}/checkins', {'studentId': rider.studentId, 'stopId': stop.id, 'event': event});
        if (!context.mounted) return;
        if (sent.queued) {
          onPending(rider.studentId, event);
          await app.refreshStatus();
          if (context.mounted) toast(context, '${firstName(rider.name)}: saved on this phone, sends when back online');
          return;
        }
        toast(context, '${firstName(rider.name)}: ${statusLabel(event)}');
        onChanged();
      } on ApiException catch (e) {
        if (context.mounted) toast(context, e.status == 429 ? 'Too many taps, wait a moment.' : 'Check-in failed. Try again.');
      }
    }

    return ListView(padding: const EdgeInsets.all(16), children: [
      OutlinedButton.icon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => const ReunificationScreen(),
        )),
        icon: const Icon(Icons.diversity_3_outlined),
        label: const Text('Bus handoffs'),
      ),
      if (routes.length > 1)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: SegmentedButton<String>(
            segments: [for (final r in routes) ButtonSegment(value: r.id, label: Text(r.direction == 'am' ? 'Morning' : 'Afternoon'))],
            selected: {route.id},
            onSelectionChanged: (v) => onPickRoute(v.first),
          ),
        ),
      SectionCard(children: [
        if (substitute == null) const Text('Couldn’t check substitute coverage. Reload to try again.'),
        if (substitute == true) const Text('You’re covering this route as a substitute for this school day.'),
        Text(route.schoolName, style: Theme.of(context).textTheme.bodySmall),
        Semantics(header: true, child: Text('${route.busLabel} · ${route.name}', style: Theme.of(context).textTheme.titleLarge)),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: StatTile(onBoard.length, 'ON BOARD')),
          Expanded(child: StatTile(expected, 'expected')),
          Expanded(child: StatTile(dropped, 'dropped off')),
        ]),
        if (pending.isNotEmpty) Notice('${pending.length} check-in${pending.length == 1 ? '' : 's'} saved on this phone, waiting for signal.'),
      ]),
      // TRN-ETA: set at the start of the run; nothing here needs a tap while driving.
      if (live && substitute == true) const Notice(arrivalNoticesSubstitute),
      if (live && substitute == false && run!.arrivalAlertMinutes != null)
        _ArrivalNotices(key: ValueKey(run.id), runId: run.id, saved: run.arrivalAlertMinutes!),
      if (run == null)
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
          onPressed: () async {
            final inspection = await collectVehicleInspection(context, title: 'Pre-trip vehicle inspection');
            if (inspection == null || !context.mounted) return;
            try {
              final saved = await app.api.post('/api/transport/routes/${route.id}/inspections', {
                'inspectionType': 'pre_trip',
                'checks': inspection['checks'],
                'notes': inspection['notes'],
              });
              if (!context.mounted) return;
              final result = str(obj(saved.data)['result']);
              if (result == 'out_of_service') {
                toast(context, 'Vehicle marked OUT OF SERVICE. Contact dispatch/maintenance. Do not drive this bus.');
                onChanged();
                return;
              }
              final started = await app.api.post('/api/transport/runs', {'routeId': route.id});
              final runId = str(obj(started.data)['id']);
              if (runId.isNotEmpty) onRunStarted(runId);
              if (context.mounted) {
                toast(context, result == 'needs_attention'
                    ? 'Inspection recorded with an item needing attention. Run started.'
                    : 'Inspection passed. Run started.');
              }
              onChanged();
            } on ApiException catch (e) {
              if (!context.mounted) return;
              toast(context, switch (e.error) {
                'pre_trip_inspection_required' => 'Complete the pre-trip inspection before starting.',
                'vehicle_out_of_service' => 'This bus is out of service. Contact dispatch/maintenance.',
                _ when e.isOffline => 'Vehicle inspections and run start need a connection.',
                _ => 'Could not record the inspection or start the run.',
              });
            }
          },
          child: const Text('Pre-trip inspection & start run'),
        )
      else if (run.status == 'completed')
        SectionCard(children: [
          Text('Run completed at ${fmtTime(run.completedAt)}.'),
          const SizedBox(height: 12),
          FilledButton.tonal(
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
            onPressed: () async {
              final inspection = await collectVehicleInspection(context, title: 'Post-trip vehicle inspection');
              if (inspection == null || !context.mounted) return;
              try {
                final saved = await app.api.post('/api/transport/routes/${route.id}/inspections', {
                  'inspectionType': 'post_trip',
                  'runId': run.id,
                  'checks': inspection['checks'],
                  'notes': inspection['notes'],
                });
                if (!context.mounted) return;
                final result = str(obj(saved.data)['result']);
                toast(context, result == 'out_of_service'
                    ? 'Defect recorded. Bus is out of service; notify dispatch/maintenance.'
                    : result == 'needs_attention'
                        ? 'Post-trip inspection recorded. Cleanliness needs attention.'
                        : 'Post-trip inspection passed.');
                onChanged();
              } on ApiException catch (e) {
                if (context.mounted) {
                  toast(context, e.isOffline
                      ? 'Post-trip inspection needs a connection.'
                      : 'Could not save the post-trip inspection.');
                }
              }
            },
            child: const Text('Complete post-trip inspection'),
          ),
        ]),
      const SizedBox(height: 12),
      for (final stop in route.stops)
        SectionCard(
          color: stop.isSchool ? Theme.of(context).colorScheme.secondaryContainer : null,
          children: [
            Semantics(
              header: true,
              child: Text('${stop.seq}. ${stop.name}', style: Theme.of(context).textTheme.titleMedium),
            ),
            Text([if (stop.time != null) stop.time!, if (stop.riders.isNotEmpty) '${stop.riders.length} rider${stop.riders.length > 1 ? 's' : ''}'].join(' · '),
                style: Theme.of(context).textTheme.bodySmall),
            for (final rider in stop.riders)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${rider.name} · gr ${rider.grade}', style: const TextStyle(fontWeight: FontWeight.w600)),
                      const SizedBox(height: 4),
                      Row(children: [
                        StatusChip(_status(rider)),
                        if (pending.containsKey(rider.studentId)) ...[
                          const SizedBox(width: 6),
                          const Icon(Icons.cloud_off, size: 16, semanticLabel: 'Saved on this phone'),
                        ],
                      ]),
                    ]),
                  ),
                  if (live && _status(rider) != 'boarded')
                    FilledButton(
                      style: FilledButton.styleFrom(minimumSize: const Size(112, 52)),
                      onPressed: () => checkin(rider, stop, 'boarded'),
                      child: Text('ON BOARD', semanticsLabel: '${rider.name}: on board'),
                    ),
                  if (live && _status(rider) == 'expected') ...[
                    const SizedBox(width: 8),
                    OutlinedButton(
                      style: OutlinedButton.styleFrom(minimumSize: const Size(0, 52)),
                      onPressed: () => checkin(rider, stop, 'not_riding'),
                      child: Text('Not riding', semanticsLabel: '${rider.name}: not riding'),
                    ),
                  ],
                ]),
              ),
            if (live && stop.isSchool) ...[
              const Divider(),
              if (onBoard.isEmpty)
                const Text('No riders on board.')
              else ...[
                Text('Drop off at ${stop.name}:'),
                for (final rider in onBoard)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(children: [
                      Expanded(child: Text(rider.name)),
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(minimumSize: const Size(96, 52)),
                        onPressed: () => checkin(rider, stop, 'alighted'),
                        child: Text('OFF', semanticsLabel: '${rider.name}: off the bus'),
                      ),
                    ]),
                  ),
              ],
            ],
          ],
        ),
      if (live)
        FilledButton.tonal(
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
          onPressed: () async {
            try {
              await app.api.post('/api/transport/runs/${run!.id}/complete');
              onRunFinished();
              if (context.mounted) toast(context, 'Run completed');
              onChanged();
            } on ApiException catch (e) {
              if (!context.mounted) return;
              toast(context, switch (e) {
                ApiException(error: 'riders_still_on_board') => 'Riders still on board. Check everyone off first.',
                ApiException(isOffline: true) => 'Finishing a run needs a connection.',
                _ => 'Couldn\'t finish the run.',
              });
            }
          },
          child: const Text('Finish run'),
        ),
      OutlinedButton.icon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => BusIncidentReportScreen(
              routeId: route.id, routeLabel: '${route.busLabel} · ${route.name}', runId: run?.id, ridersOnBoard: live ? onBoard.length : null),
        )),
        icon: const Icon(Icons.report_outlined),
        label: const Text('Report an incident'),
      ),
      const Notice('Tap ON BOARD when a rider gets on and OFF when they get off. EduOS records these taps at named stops. '
          'While your run is open, it sends this bus\'s location so families get the arrival notices you set; it never sends a rider\'s location.'),
    ]);
  }
}

const arrivalNoticeChoices = [2, 5, 10];
const arrivalNoticesFamilies = 'Families who turned on arrival notices get one message when the bus is about this many minutes '
    'from their stop. They never see the bus\'s location.';
const arrivalNoticesSubstitute = 'Arrival notices are off for substitute runs.';

/// "2, 5 and 10".
String _minutesList(List<int> m) => m.length < 2 ? m.join() : '${m.sublist(0, m.length - 1).join(', ')} and ${m.last}';

/// TRN-ETA: the driver picks up to three preset arrival notices for their own open run
/// (PUT /api/transport/runs/:runId/arrival-alerts). Families get only the notice, never the bus's position.
class _ArrivalNotices extends StatefulWidget {
  const _ArrivalNotices({super.key, required this.runId, required this.saved});
  final String runId;
  final List<int> saved;

  @override
  State<_ArrivalNotices> createState() => _ArrivalNoticesState();
}

class _ArrivalNoticesState extends State<_ArrivalNotices> {
  late List<int> _saved = [...widget.saved]..sort();
  late Set<int> _picked = {..._saved};
  bool _saving = false;

  Future<void> _save() async {
    final minutes = _picked.toList()..sort();
    setState(() => _saving = true);
    try {
      await AppScope.read(context).api.put('/api/transport/runs/${widget.runId}/arrival-alerts', {'minutes': minutes});
      if (!mounted) return;
      setState(() => _saved = minutes);
      toast(context, minutes.isEmpty ? 'Arrival notices turned off.' : 'Arrival notices saved.');
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _picked = {..._saved});
      toast(context, switch (e) {
        ApiException(isOffline: true) => 'Saving arrival notices needs a connection.',
        ApiException(status: 409) => 'This run isn\'t open any more. Arrival notices weren\'t changed.',
        ApiException(status: 403) => 'EduOS didn\'t accept arrival notices for this run. Nothing changed.',
        ApiException(status: 429) => 'Too many taps, wait a moment.',
        _ => 'Couldn\'t save arrival notices. Try again.',
      });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final choices = {...arrivalNoticeChoices, ..._saved}.toList()..sort();
    return SectionCard(title: 'Arrival notices', children: [
      Semantics(
        liveRegion: true,
        child: Text(_saved.isEmpty ? 'Now: off. Families get no arrival notices for this run.' : 'Now: when the bus is about ${_minutesList(_saved)} minutes away.'),
      ),
      const SizedBox(height: 4),
      Text('Pick up to three before you drive.', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final m in choices)
          FilterChip(
            label: Text('$m minutes'),
            selected: _picked.contains(m),
            materialTapTargetSize: MaterialTapTargetSize.padded,
            onSelected: _saving || (!_picked.contains(m) && _picked.length >= 3)
                ? null
                : (on) => setState(() => on ? _picked.add(m) : _picked.remove(m)),
          ),
      ]),
      const Notice(arrivalNoticesFamilies),
      FilledButton(
        style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
        onPressed: _saving ? null : _save,
        child: const Text('Save arrival notices'),
      ),
    ]);
  }
}

const _vehicleInspectionLabels = <String, String>{
  'brakes': 'Brakes and parking brake',
  'tires': 'Tires and wheels',
  'lights': 'Headlights, brake lights and signals',
  'mirrors': 'Mirrors and visibility',
  'horn': 'Horn',
  'doors': 'Doors and emergency exits',
  'lift': 'Accessibility lift and restraints',
  'emergency_equipment': 'Fire extinguisher, first-aid kit and emergency equipment',
  'cleanliness': 'Interior cleanliness and aisle clear',
};

Future<Map<String, Object?>?> collectVehicleInspection(BuildContext context, {required String title}) async {
  final checks = <String, bool?>{for (final key in _vehicleInspectionLabels.keys) key: null};
  final notes = TextEditingController();
  String? validation;
  final result = await showDialog<Map<String, Object?>>(
    context: context,
    barrierDismissible: false,
    builder: (dialogContext) => StatefulBuilder(
      builder: (dialogContext, setDialogState) {
        final allAnswered = checks.values.every((value) => value != null);
        final criticalFailure = checks.entries.any((e) => e.value == false && e.key != 'cleanliness');
        final anyFailure = checks.values.any((value) => value == false);
        return AlertDialog(
          title: Text(title),
          scrollable: true,
          content: SizedBox(
            width: 480,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Check each item before continuing. Any failed safety item marks this bus OUT OF SERVICE.'),
                const SizedBox(height: 8),
                for (final entry in _vehicleInspectionLabels.entries)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 5),
                    child: Row(children: [
                      Expanded(child: Text(entry.value)),
                      SegmentedButton<bool>(
                        showSelectedIcon: false,
                        emptySelectionAllowed: true,
                        segments: const [
                          ButtonSegment(value: true, label: Text('Pass')),
                          ButtonSegment(value: false, label: Text('Fail')),
                        ],
                        selected: checks[entry.key] == null ? <bool>{} : <bool>{checks[entry.key]!},
                        onSelectionChanged: (selection) {
                          // Tapping the chosen answer again sends an empty selection: keep the answer.
                          if (selection.isEmpty) return;
                          setDialogState(() {
                            checks[entry.key] = selection.first;
                            validation = null;
                          });
                        },
                      ),
                    ]),
                  ),
                const SizedBox(height: 8),
                TextField(
                  controller: notes,
                  maxLength: 500,
                  maxLines: 2,
                  decoration: InputDecoration(
                    labelText: anyFailure ? 'Describe the defect (required)' : 'Notes (optional)',
                    border: const OutlineInputBorder(),
                  ),
                ),
                if (criticalFailure)
                  const Padding(
                    padding: EdgeInsets.only(top: 8),
                    child: Text('SAFETY FAILURE: Do not operate this bus. Contact dispatch/maintenance.', style: TextStyle(fontWeight: FontWeight.bold)),
                  ),
                if (validation != null)
                  Padding(padding: const EdgeInsets.only(top: 8), child: Text(validation!, style: TextStyle(color: Theme.of(dialogContext).colorScheme.error))),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Cancel')),
            FilledButton(
              onPressed: () {
                if (!allAnswered) {
                  setDialogState(() => validation = 'Mark every item Pass or Fail before submitting.');
                  return;
                }
                if (anyFailure && notes.text.trim().isEmpty) {
                  setDialogState(() => validation = 'Add a short note describing the failed item.');
                  return;
                }
                Navigator.of(dialogContext).pop({
                  'checks': Map<String, Object?>.from(checks),
                  'notes': notes.text.trim().isEmpty ? null : notes.text.trim(),
                });
              },
              child: const Text('Submit inspection'),
            ),
          ],
        );
      },
    ),
  );
  notes.dispose();
  return result;
}
