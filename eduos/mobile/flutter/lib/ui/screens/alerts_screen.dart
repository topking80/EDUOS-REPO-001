import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'account_screen.dart';
import 'messages_screen.dart' show AnnouncementList;
import 'visitor_screens.dart' show VisitorDeskLink;
import 'wellbeing_screens.dart' show openWellbeing;

class _Alerts {
  const _Alerts(this.items, this.unread, this.news);
  final List<AlertItem> items;
  final int unread;

  /// The school's posts to staff, for the two roles with no Messages tab; null for everyone else.
  final List<Announcement>? news;
}

IconData alertIcon(String kind) => switch (kind) {
      'transport' => Icons.directions_bus,
      'christie' => Icons.auto_awesome,
      'announcement' => Icons.newspaper,
      'safety' => Icons.shield_outlined,
      'pickup' => Icons.directions_car,
      _ => Icons.chat_bubble_outline,
    };

/// In-app notifications (GET /api/notifications).
class AlertsScreen extends StatelessWidget {
  const AlertsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Loader<_Alerts>(
      load: () async {
        final d = obj((await app.api.get('/api/notifications'))['data']);
        List<Announcement>? news;
        if (const {'sro', 'coach'}.contains(app.me?.role)) {
          try {
            news = objs((await app.api.get('/api/comms/announcements'))['data']).map(Announcement.fromJson).toList();
          } on ApiException catch (e) {
            if (e.isUnauthorized) rethrow;
          }
        }
        return _Alerts(objs(d['items']).map(AlertItem.fromJson).toList(), integer(d['unread']), news);
      },
      builder: (context, alerts, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        if (alerts.unread > 0)
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () async {
                try {
                  await app.api.post('/api/notifications/read');
                  app.markAlertsRead();
                  await reload();
                } on ApiException {
                  if (context.mounted) toast(context, 'Couldn\'t mark alerts as read.');
                }
              },
              child: const Text('Mark all read'),
            ),
          ),
        // VISIT-01: a possible match is a decision for the officer or safety contact, who has no Visitors tab.
        if (VisitorDeskLink.shownTo(app.me?.role) && !app.readOnly) const VisitorDeskLink(),
        SectionCard(children: [
          if (alerts.items.isEmpty) const EmptyState('No alerts.'),
          for (final a in alerts.items)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(alertIcon(a.kind)),
              title: Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: Text([if (a.body != null) a.body!, ago(a.createdAt)].join('\n')),
              trailing: a.read ? null : const StatusChip('current', text: 'New'),
              onTap: a.refType == 'user_photo_missing'
                  ? () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const AccountScreen()))
                  : openWellbeing(context, a.kind),
            ),
        ]),
        if (alerts.news != null) SectionCard(title: 'Announcements', children: [AnnouncementList(alerts.news!, onChanged: reload)]),
      ]),
    );
  }
}
