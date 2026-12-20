import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// ATH-14 part C (db/342): the athletic trainer's traveling-team medical cards,
/// read-only. For each game the host school's athletic director assigned them
/// to, the visiting team's action cards (the condition's plain name, what to do,
/// where the medicine is, who to call). GET /api/athletics/medical-cards/games,
/// then GET /api/athletics/cross-district-games/:id/medical-cards (each read is
/// logged). Sending cards and marking an athlete treated stay on the web. Nothing
/// is cached on the device or queued offline.
class TravelCardsScreen extends StatelessWidget {
  const TravelCardsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<List<(Json, List<Json>)>>(
      load: () async {
        final games = objs((await api.get('/api/athletics/medical-cards/games'))['data']).where((g) => str(g['side']) == 'receive').toList();
        return [
          for (final g in games) (g, objs((await api.get('/api/athletics/cross-district-games/${Uri.encodeComponent(str(g['id']))}/medical-cards'))['data'])),
        ];
      },
      builder: (context, games, reload) => RefreshIndicator(
        onRefresh: reload,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text('Traveling teams', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          Text('Medical action cards from visiting teams, for the games you are assigned to. They are deleted the day after the game unless an athlete is marked treated.',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          if (games.isEmpty) const EmptyState('No games assigned to you right now.'),
          for (final (g, cards) in games)
            SectionCard(title: '${str(g['sport'])} with ${str(g['otherSchoolName'])}', children: [
              Text('${str(g['otherDistrictName'])} · ${fmtDay(date(g['startsAt']))} ${fmtTime(date(g['startsAt']))}', style: Theme.of(context).textTheme.bodySmall),
              if (cards.isEmpty) const EmptyState('No cards sent for this game.'),
              for (final c in cards) ...[
                const Divider(),
                Text('${str(c['athleteName'])}: ${str(c['conditionName'])}', style: Theme.of(context).textTheme.titleSmall),
                if (c['treatedAt'] != null) const Align(alignment: Alignment.centerLeft, child: StatusChip('tardy', text: 'Treated')),
                Text('What to do: ${str(c['whatToDo'])}'),
                if (c['medicineLocation'] != null) Text('Medicine: ${str(c['medicineLocation'])}'),
                if (c['whoToCall'] != null) Text('Who to call: ${str(c['whoToCall'])}'),
              ],
            ]),
        ]),
      ),
    );
  }
}
