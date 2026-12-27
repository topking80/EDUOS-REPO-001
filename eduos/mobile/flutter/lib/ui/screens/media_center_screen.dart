// APP-09: the librarian's media center on the phone: who is checked in today.
// Read only, like the web's room roll; the server audits every read.
// APP-04: a school leader's Roll for one room (Rooms & devices) reuses it.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../../core/format.dart';
import '../widgets.dart';

class MediaCenterScreen extends StatelessWidget {
  const MediaCenterScreen({super.key, this.roomId});

  /// One room's roll instead of every media center's.
  final String? roomId;

  static String _at(dynamic iso) {
    final t = DateTime.tryParse(str(iso))?.toLocal();
    return t == null ? '' : ' · ${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
  }

  Widget _person(Json p, String sub) => ListTile(dense: true, contentPadding: EdgeInsets.zero, title: Text(str(p['name'])), subtitle: Text(sub));

  @override
  Widget build(BuildContext context) => Loader<List<Json>>(
        load: () async {
          final api = AppScope.read(context).api;
          final ids = roomId != null ? [roomId!] : [for (final r in objs((await api.get('/api/rooms?kind=media_center'))['data'])) str(r['id'])];
          return [for (final id in ids) obj((await api.get('/api/rooms/${Uri.encodeComponent(id)}/roll'))['data'])];
        },
        builder: (context, rolls, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          if (rolls.isEmpty)
            const SectionCard(children: [EmptyState('Your school hasn\'t set up a media center room yet. A principal adds one on the web.')]),
          for (final roll in rolls)
            SectionCard(title: str(roll['name']), children: [
              Text('Checked in · ${fmtDay(date(roll['date']))}', style: Theme.of(context).textTheme.bodySmall),
              for (final period in objs(roll['periods'])) ...[
                const Divider(),
                Text('${str(period['starts'])}–${str(period['ends'])} · ${str(period['class'])}', style: Theme.of(context).textTheme.titleSmall),
                for (final s in objs(period['roster']))
                  _person(s, s['checkedInAt'] == null ? 'Not checked in' : 'Checked in${_at(s['checkedInAt'])}'),
                for (final o in objs(period['others'])) _person(o, 'Checked in${_at(o['at'])}'),
              ],
              for (final u in objs(roll['unscheduled'])) _person(u, 'Checked in${_at(u['at'])}'),
              if (objs(roll['periods']).isEmpty && objs(roll['unscheduled']).isEmpty) const EmptyState('No one has checked in today.'),
              TextButton.icon(onPressed: reload, icon: const Icon(Icons.refresh), label: const Text('Refresh')),
            ]),
        ]),
      );
}
