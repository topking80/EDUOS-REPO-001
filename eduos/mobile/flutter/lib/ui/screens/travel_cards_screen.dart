import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'activity_ops_screens.dart' show PhysicalTeamsSection;

/// ATH-14 part C (db/349): the athletic trainer's traveling-team medical cards.
/// For each game the host school's athletic director assigned them to, the
/// visiting team's action cards (the condition's plain name, what to do, where
/// the medicine is, who to call), and Mark treated. GET
/// /api/athletics/medical-cards/games, then GET
/// /api/athletics/cross-district-games/:id/medical-cards (each read is logged).
/// Below them, "Our athletes": the shared action cards of athletes on the
/// trainer's own school's active sports rosters, the same four fields (GET
/// /api/athletics/medical-cards/home, db/353; logged). Sending their own team's
/// cards stays on the web. Last, the trainer's school's sports teams, each
/// opening its physicals and return-to-play holds (ATH-07 slice 5). Nothing is cached on the
/// device, and marking treated needs the server: it is never queued offline.
class TravelCardsScreen extends StatefulWidget {
  const TravelCardsScreen({super.key});

  @override
  State<TravelCardsScreen> createState() => _TravelCardsScreenState();
}

class _TravelCardsScreenState extends State<TravelCardsScreen> {
  Key _key = UniqueKey();
  final _busy = <String>{};

  Future<void> _treated(Json c) async {
    final id = str(c['id']);
    setState(() => _busy.add(id));
    try {
      await AppScope.read(context).api.post('/api/athletics/medical-cards/${Uri.encodeComponent(id)}/treated');
      if (!mounted) return;
      toast(context, 'Marked treated. Their school nurse is told to update the log.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(
          context,
          e.isOffline
              ? 'You\'re offline. Nothing was changed.'
              : e.error == 'already_treated'
                  ? 'It was already marked treated. Pull down to refresh.'
                  : e.error == 'card_not_found'
                      ? 'That card is gone. Pull down to refresh.'
                      : 'Couldn\'t mark it treated.');
    } finally {
      if (mounted) setState(() => _busy.remove(id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<(List<(Json, List<Json>)>, int, List<Json>)>(
      key: _key,
      load: () async {
        final all = objs((await api.get('/api/athletics/medical-cards/games'))['data']);
        final games = all.where((g) => str(g['side']) == 'receive').toList();
        return (
          [
            for (final g in games) (g, objs((await api.get('/api/athletics/cross-district-games/${Uri.encodeComponent(str(g['id']))}/medical-cards'))['data'])),
          ],
          all.length - games.length,
          objs((await api.get('/api/athletics/medical-cards/home'))['data']),
        );
      },
      builder: (context, data, reload) {
        final (games, sending, home) = data;
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Text('Traveling teams', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            Text('Medical action cards from visiting teams, for the games you are assigned to. They are deleted the day after the game unless an athlete is marked treated.',
                style: Theme.of(context).textTheme.bodySmall),
            if (sending > 0) Notice('Your own team has $sending game${sending == 1 ? '' : 's'} away in another district. Send its cards on the web.'),
            const SizedBox(height: 8),
            if (games.isEmpty) const EmptyState('No games assigned to you right now.'),
            for (final (g, cards) in games)
              SectionCard(title: '${str(g['sport'])} with ${str(g['otherSchoolName'])}', children: [
                Text('${str(g['otherDistrictName'])} · ${fmtDay(date(g['startsAt']))} ${fmtTime(date(g['startsAt']))}', style: Theme.of(context).textTheme.bodySmall),
                if (cards.isEmpty) const EmptyState('No cards sent for this game.'),
                for (final c in cards) ...[
                  const Divider(),
                  Text('${str(c['athleteName'])}: ${str(c['conditionName'])}', style: Theme.of(context).textTheme.titleSmall),
                  Text('What to do: ${str(c['whatToDo'])}'),
                  if (c['medicineLocation'] != null) Text('Medicine: ${str(c['medicineLocation'])}'),
                  if (c['whoToCall'] != null) Text('Who to call: ${str(c['whoToCall'])}'),
                  const SizedBox(height: 8),
                  if (c['treatedAt'] != null) ...[
                    const Align(alignment: Alignment.centerLeft, child: StatusChip('tardy', text: 'Treated')),
                    Text('Kept until their school nurse updates the log.', style: Theme.of(context).textTheme.bodySmall),
                  ] else
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton(
                        onPressed: _busy.contains(str(c['id'])) ? null : () => _treated(c),
                        child: Text('Mark ${str(c['athleteName'])} treated'),
                      ),
                    ),
                ],
              ]),
            SectionCard(title: 'Our athletes', children: [
              Text('Action cards the families shared, for athletes on your school\'s active sports rosters. The clinical details stay with the school nurse.',
                  style: Theme.of(context).textTheme.bodySmall),
              if (home.isEmpty) const EmptyState('No shared action cards for your school\'s athletes.'),
              for (final c in home) ...[
                const Divider(),
                Text('${str(c['athleteName'])}: ${str(c['conditionName'])}', style: Theme.of(context).textTheme.titleSmall),
                if (c['teams'] is List && (c['teams'] as List).isNotEmpty)
                  Text((c['teams'] as List).map((t) => '$t').join(', '), style: Theme.of(context).textTheme.bodySmall),
                Text('What to do: ${str(c['whatToDo'])}'),
                if (c['medicineLocation'] != null) Text('Medicine: ${str(c['medicineLocation'])}'),
                if (c['whoToCall'] != null) Text('Who to call: ${str(c['whoToCall'])}'),
              ],
            ]),
            const PhysicalTeamsSection(), // ATH-07 slice 5
          ]),
        );
      },
    );
  }
}
