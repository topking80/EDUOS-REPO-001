// OPS-10/OPS-11: the principal's (or superintendent's) answers on the phone:
// approve or cancel a planned field trip, put buses on it (TRN-GPS, db/405),
// answer a request for a program place. Planning trips and programs and asking
// parents stay on the web.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'program_fees.dart';

class TripProgramApprovalsEntry extends StatelessWidget {
  const TripProgramApprovalsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    // The server's leads: a principal or the superintendent.
    if (!const {'principal', 'superintendent'}.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Trips and programs', children: [
      const Text('Field trips waiting for approval and requests for program places.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const TripProgramApprovalsScreen())),
        icon: const Icon(Icons.fact_check_outlined),
        label: const Text('Review trips and programs'),
      ),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const FeeActivitiesScreen())),
        icon: const Icon(Icons.request_quote_outlined),
        label: const Text('Fees and waivers'),
      ),
    ]);
  }
}

class TripProgramApprovalsScreen extends StatefulWidget {
  const TripProgramApprovalsScreen({super.key});

  @override
  State<TripProgramApprovalsScreen> createState() => _TripProgramApprovalsScreenState();
}

class _TripProgramApprovalsScreenState extends State<TripProgramApprovalsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<(List<Json>, List<(Json, Json)>)> _load() async {
    final api = AppScope.read(context).api;
    final today = DateTime.now().toIso8601String().substring(0, 10);
    final trips = objs((await api.get('/api/field-trips'))['data']).where((t) => t['status'] == 'planned' && str(t['trip_date']).compareTo(today) >= 0).toList();
    final requests = <(Json, Json)>[];
    // shortcut: one request per program, as the web does; add a requests list route if schools run dozens.
    for (final p in objs((await api.get('/api/programs'))['data'])) {
      for (final e in objs((await api.get('/api/programs/${Uri.encodeComponent(str(p['id']))}/enrollments'))['data'])) {
        if (e['status'] == 'requested') requests.add((p, e));
      }
    }
    return (trips, requests);
  }

  Future<void> _decide(String path, String decision, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, {'decision': decision});
      if (mounted) toast(context, done);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, switch (e.error) {
        'trip_already_decided' || 'enrollment_already_decided' => 'This was already answered.',
        'program_full' => 'The program is full.',
        _ => e.isOffline ? 'You\'re offline. Nothing was saved.' : 'Couldn\'t save that.',
      });
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _key = UniqueKey();
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Trips and programs')),
        body: Loader<(List<Json>, List<(Json, Json)>)>(
          key: _key,
          load: _load,
          builder: (context, data, reload) {
            final (trips, requests) = data;
            return ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: 'Field trips to approve', children: [
                if (trips.isEmpty) const EmptyState('No trips are waiting.'),
                for (final t in trips) ...[
                  Text(str(t['title']), style: Theme.of(context).textTheme.titleSmall),
                  Text('${str(t['destination'])} · ${fmtDay(date(t['trip_date']))}, ${str(t['departs_at'])} to ${str(t['returns_at'])}'),
                  if (str(t['description']).isNotEmpty) Text(str(t['description'])),
                  Wrap(spacing: 8, children: [
                    FilledButton(onPressed: _busy ? null : () => _decide('/api/field-trips/${t['id']}/decision', 'approve', 'Trip approved.'), child: const Text('Approve')),
                    TextButton(
                      onPressed: _busy
                          ? null
                          : () async {
                              if (await confirm(context, title: 'Cancel this trip?', text: 'It can\'t be turned back on.', action: 'Cancel trip', danger: true)) {
                                await _decide('/api/field-trips/${t['id']}/decision', 'cancel', 'Trip cancelled.');
                              }
                            },
                      child: const Text('Cancel trip'),
                    ),
                    OutlinedButton(
                      onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => TripBusesScreen(trip: t))),
                      child: Text('Buses', semanticsLabel: 'Buses: ${str(t['title'])}'),
                    ),
                  ]),
                ],
              ]),
              SectionCard(title: 'Requests for a program place', children: [
                if (requests.isEmpty) const EmptyState('No requests are waiting.'),
                for (final (p, e) in requests) ...[
                  Text(str(e['display_name']), style: Theme.of(context).textTheme.titleSmall),
                  Text('${str(p['title'])} · ${integer(p['enrolled'])} of ${integer(p['capacity'])} places taken'),
                  Wrap(spacing: 8, children: [
                    FilledButton(onPressed: _busy ? null : () => _decide('/api/programs/enrollments/${e['id']}/decision', 'approve', 'Approved.'), child: const Text('Approve')),
                    TextButton(onPressed: _busy ? null : () => _decide('/api/programs/enrollments/${e['id']}/decision', 'decline', 'Declined.'), child: const Text('Decline')),
                  ]),
                ],
              ]),
            ]);
          },
        ),
      );
}

/// TRN-GPS (owner, 26 December 2026, db/405): the school's bus routes for one trip, each on or off it. On the trip's
/// date, once it is approved, a bus on the trip shares its position until 1 hour after the trip is back.
class TripBusesScreen extends StatefulWidget {
  const TripBusesScreen({super.key, required this.trip});
  final Json trip;

  @override
  State<TripBusesScreen> createState() => _TripBusesScreenState();
}

class _TripBusesScreenState extends State<TripBusesScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  String get _tripId => Uri.encodeComponent(str(widget.trip['id']));
  String get _path => '/api/field-trips/$_tripId/buses';

  Future<void> _set(Json bus, bool on) async {
    if (_busy) return;
    setState(() => _busy = true);
    final api = AppScope.read(context).api;
    try {
      if (on) {
        await api.post(_path, {'routeId': str(bus['route_id'])});
      } else {
        await api.delete('$_path/${Uri.encodeComponent(str(bus['route_id']))}');
      }
      if (mounted) toast(context, on ? 'Bus added to the trip.' : 'Bus taken off the trip.');
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, switch (e.error) {
        'trip_not_open' => 'This trip is no longer open.',
        'bus_already_linked' => 'That bus is already on this trip.',
        'bus_not_linked' => 'That bus isn\'t on this trip.',
        'route_not_found' => 'That bus route isn\'t active at this school.',
        _ => e.isOffline ? 'You\'re offline. Nothing was saved.' : 'Couldn\'t save that.',
      });
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _key = UniqueKey();
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Buses: ${str(widget.trip['title'])}')),
        body: Loader<List<Json>>(
          key: _key,
          load: () async => objs((await AppScope.read(context).api.get(_path))['data']),
          builder: (context, buses, reload) => ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Buses on this trip', children: [
              const Text('On the trip\'s day, once it\'s approved, a bus on this trip shares its location until 1 hour after you\'re back. '
                  'Other runs stop after 3 hours.'),
              if (buses.isEmpty) const EmptyState('This school has no active bus routes. Add one on the web in Transport first.'),
              for (final b in buses)
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(b['bus_label'])),
                  subtitle: Text('${str(b['name'])} · ${b['direction'] == 'am' ? 'Morning' : 'Afternoon'}'),
                  value: b['linked'] == true,
                  onChanged: _busy ? null : (on) => _set(b, on),
                ),
            ]),
          ]),
        ),
      );
}
