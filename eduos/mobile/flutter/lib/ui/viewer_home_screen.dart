import 'dart:math';

import 'package:flutter/material.dart';

import '../app/app_scope.dart';
import '../core/api_client.dart';
import '../core/format.dart';
import '../core/models.dart';
import 'screens/tickets_screen.dart' show PaySheet;
import 'stream_player.dart';
import 'widgets.dart';

/// WATCH-01 slice 5: the phone screens for a viewer account (someone outside
/// every district). Events schools opened to the public
/// (GET /api/viewer/events), buying a pass (POST /api/viewer/passes, then the
/// shared PaySheet confirms through /api/viewer/passes/:id/confirm), the
/// viewer's passes (GET /api/viewer/passes) and Watch
/// (POST /api/viewer/events/:id/access), which plays the video once the
/// school connects its streaming service (StreamWatchSheet).
class ViewerHomeScreen extends StatelessWidget {
  const ViewerHomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('School streams'), actions: [
        TextButton(onPressed: app.signOut, child: const Text('Sign out')),
      ]),
      body: const SafeArea(child: ViewerBody()),
    );
  }
}

class ViewerData {
  const ViewerData(this.events, this.passes, [this.recordings = const [], this.popular = const [], this.newShows = const []]);
  final List<Json> events;
  final List<Json> passes;
  final List<Json> recordings;
  final List<Json> popular;
  final List<Json> newShows;

  /// Shows the viewer holds a paid pass for, who alone can rate them (db/365).
  Set<String> get rateable => {for (final p in passes) if (str(p['status']) == 'paid') str(p['eventId'])};
}

const viewerPassNames = {'stream_pass': 'Event pass', 'season_stream_pass': 'Season pass'};
const viewerPassStatus = {
  'paid': 'Paid',
  'payment_pending': 'Waiting for payment',
  'refunded': 'Refunded',
  'refund_pending': 'Refund in progress',
  'cancelled': 'Not paid',
};

/// The same words as the web viewer page (public/watch/watch.js).
String viewerError(ApiException e) => switch (e.error) {
      'stream_pass_required' => 'You need a pass to watch this event.',
      'stream_live_kill_switch_off' => 'The school hasn\'t started this stream yet. Try again closer to the start.',
      'media_consent_masking_required' => 'The school is still getting this stream ready. Try again soon.',
      'stream_not_found' => 'This stream isn\'t open to viewers right now.',
      'recording_not_found' => 'The school has taken this recording down.',
      'pass_not_available' => 'That pass isn\'t on sale right now.',
      'ticket_capacity_exceeded' => 'That pass is sold out.',
      'paid_ticketing_not_configured' || 'price_below_fees' => 'This school isn\'t selling passes online yet.',
      _ when e.isOffline => 'You\'re offline. Try again when you\'re connected.',
      _ => 'That didn\'t work. Please try again.',
    };

class ViewerBody extends StatelessWidget {
  const ViewerBody({super.key});

  static Future<ViewerData> load(ApiClient api) async {
    final r = await Future.wait([
      api.get('/api/viewer/events'),
      api.get('/api/viewer/passes'),
      api.get('/api/viewer/recordings'),
      api.get('/api/viewer/shows'),
    ]);
    final shows = obj(r[3]['data']);
    return ViewerData(objs(r[0]['data']), objs(r[1]['data']), objs(r[2]['data']), objs(shows['popular']), objs(shows['new']));
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final me = app.viewer;
    return Loader<ViewerData>(
      load: () => load(app.api),
      builder: (context, d, reload) => RefreshIndicator(
        onRefresh: reload,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text(
            [
              'Signed in as ${str(me['displayName'], 'viewer')}',
              if (str(me['signedInWith']).isNotEmpty) 'with ${str(me['signedInWith'])}',
            ].join(' '),
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const Notice('You see only the school events that schools open to the public. No student records are shown here.'),
          SectionCard(title: 'Upcoming events', children: [
            if (d.events.isEmpty) const EmptyState('No public school events right now.'),
            for (final e in d.events) _EventRow(event: e, onChanged: reload, rateable: d.rateable),
          ]),
          // WATCH-01 (db/365): the most passes sold in 30 days, and the newest recordings.
          if (d.popular.isNotEmpty)
            SectionCard(title: 'Popular this month', children: [
              for (final e in d.popular) _EventRow(event: e, onChanged: reload, recorded: boolean(e['recorded']), rateable: d.rateable),
            ]),
          if (d.newShows.isNotEmpty)
            SectionCard(title: 'New recordings', children: [
              for (final e in d.newShows) _EventRow(event: e, onChanged: reload, recorded: true, rateable: d.rateable),
            ]),
          // WATCH-01 (db/361): recordings the schools offer after an event, watched with the same passes.
          if (d.recordings.isNotEmpty)
            SectionCard(title: 'Recorded shows', children: [
              for (final e in d.recordings) _EventRow(event: e, onChanged: reload, recorded: true, rateable: d.rateable),
            ]),
          SectionCard(title: 'Your passes', children: [
            if (d.passes.isEmpty) const EmptyState('No passes yet.'),
            for (final p in d.passes)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(p['title'], 'School event')),
                subtitle: Text([
                  viewerPassNames[str(p['passKind'])] ?? 'Pass',
                  str(p['school']),
                  money(p['totalCents'], str(p['currency'], 'USD')),
                ].where((v) => v.isNotEmpty).join(' · ')),
                trailing: StatusChip(str(p['status']),
                    text: viewerPassStatus[str(p['status'])] ?? str(p['status']).replaceAll('_', ' '),
                    tone: str(p['status']) == 'paid' ? ChipTone.good : null),
              ),
          ]),
        ]),
      ),
    );
  }
}

class _EventRow extends StatefulWidget {
  const _EventRow({required this.event, required this.onChanged, this.recorded = false, this.rateable = const {}});
  final Json event;
  final Future<void> Function() onChanged;
  final bool recorded;
  final Set<String> rateable;

  @override
  State<_EventRow> createState() => _EventRowState();
}

class _EventRowState extends State<_EventRow> {
  bool _busy = false;
  static final _random = Random.secure();
  String _key() => 'app-${List.generate(16, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join()}';

  Future<void> _run(Future<void> Function(ApiClient api) step) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await step(AppScope.read(context).api);
    } on ApiException catch (e) {
      if (mounted) toast(context, viewerError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _buy(Json pass) => _run((api) async {
        // A new key per press; nothing here retries a press.
        final r = obj((await api.post('/api/viewer/passes', {'ticketTypeId': str(pass['ticketTypeId']), 'idempotencyKey': _key()})).data);
        final orderId = str(obj(r['order'])['id']), payment = obj(r['payment']);
        if (!mounted) return;
        if (orderId.isEmpty || payment.isEmpty) {
          toast(context, 'Couldn\'t open the payment. Try again.');
          return;
        }
        await showModalBottomSheet<void>(
          context: context,
          isScrollControlled: true,
          builder: (_) => PaySheet(payment: payment, api: api, confirmPath: '/api/viewer/passes/${Uri.encodeComponent(orderId)}/confirm'),
        );
        await widget.onChanged();
      });

  Future<void> _watch() => _run((api) async {
        final ev = widget.event, id = Uri.encodeComponent(str(ev['eventId']));
        final path = widget.recorded ? '/api/viewer/events/$id/recording/access' : '/api/viewer/events/$id/access';
        Future<Json> ask() async => obj((await api.post(path, const {})).data);
        final first = await ask();
        if (!mounted) return;
        await showModalBottomSheet<void>(
          context: context,
          isScrollControlled: true,
          builder: (_) => StreamWatchSheet(
              title: '${widget.recorded ? 'Recording of ' : ''}${str(ev['title'], 'School event')}, ${str(ev['school'])}',
              first: first,
              again: ask,
              errorText: viewerError),
        );
      });

  Future<void> _rate(int stars) => _run((api) async {
        await api.put('/api/viewer/events/${Uri.encodeComponent(str(widget.event['eventId']))}/rating', {'stars': stars});
        if (mounted) toast(context, 'Thanks. You gave ${str(widget.event['title'], 'this show')} $stars of 5 stars.');
        await widget.onChanged();
      });

  static String _stars(Json r) {
    final count = integer(r['count']);
    if (count == 0) return '';
    return '★ ${(r['average'] as num).toStringAsFixed(1)} ($count ${count == 1 ? 'rating' : 'ratings'})';
  }

  static String _buyText(Json p) =>
      'Buy ${(viewerPassNames[str(p['kind'])] ?? 'pass').toLowerCase()}, ${money(p['priceCents'], str(p['currency'], 'USD'))}';

  @override
  Widget build(BuildContext context) {
    final e = widget.event, passes = objs(e['passes']);
    final price = passes.isNotEmpty
        ? 'Pass from ${money(passes.map((p) => integer(p['priceCents'])).reduce(min), str(passes.first['currency'], 'USD'))}'
        : str(e['access']) == 'free'
            ? 'Free'
            : 'Passes not on sale yet';
    final title = str(e['title'], 'School event');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(title, style: Theme.of(context).textTheme.titleMedium)),
          if (boolean(e['live'])) const StatusChip('live', text: 'Live now', tone: ChipTone.info),
        ]),
        Text(
            (widget.recorded
                    ? [
                        str(e['school']),
                        'Recorded ${fmtDay(date(e['startsAt']))}',
                        if (date(e['availableUntil']) != null) 'Watch until ${fmtDay(date(e['availableUntil']))}',
                        price,
                        _stars(obj(e['rating'])),
                      ]
                    : [str(e['school']), fmtDay(date(e['startsAt'])), fmtTime(date(e['startsAt'])), price, _stars(obj(e['rating']))])
                .where((v) => v.isNotEmpty)
                .join(' · '),
            style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton(
              onPressed: _busy ? null : _watch,
              child: widget.recorded
                  ? Text('Watch recording', semanticsLabel: 'Watch the recording of $title')
                  : Text('Watch', semanticsLabel: 'Watch $title')),
          for (final p in passes)
            OutlinedButton(onPressed: _busy ? null : () => _buy(p), child: Text(_buyText(p), semanticsLabel: '${_buyText(p)}, for $title')),
        ]),
        if (widget.rateable.contains(str(e['eventId'])))
          Row(children: [
            Text('Rate it', style: Theme.of(context).textTheme.bodySmall),
            for (var n = 1; n <= 5; n++)
              IconButton(
                onPressed: _busy ? null : () => _rate(n),
                icon: const Icon(Icons.star_border),
                tooltip: '$n of 5 stars for $title',
              ),
          ]),
      ]),
    );
  }
}
