import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../branding/eduos_tokens.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'bus_run_accountability_card.dart';
import 'reunification_list_card.dart';
import 'roll_call_card.dart';
import 'room_status_card.dart';
import 'safety_board.dart';
import 'staff_pickup_screen.dart';
import 'visitor_screens.dart';

const _kindText = {'lockdown': 'LOCKDOWN', 'shelter': 'SHELTER IN PLACE', 'evacuate': 'EVACUATE', 'hold': 'HOLD IN ROOMS'};

/// SafetyOS while an incident is live. Like the web app, this takes over the
/// app for families; they can open pick-up once reunification starts.
class SafetyScreen extends StatelessWidget {
  const SafetyScreen({super.key, this.onOpenPickup});

  final VoidCallback? onOpenPickup;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final live = app.liveIncidents;
    final role = app.me?.role;
    return RefreshIndicator(
      onRefresh: app.refreshStatus,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        if (live.isEmpty) const EmptyState('No emergency is active. The school will alert you here if one starts.'),
        for (final i in live) ...[
          IncidentBanner(i),
          if (role == 'parent')
            SectionCard(title: 'Your children at this school', children: [
              if (i.children == null)
                const Text('Students are with school staff. We will tell you here when and where to collect your child.')
              else
                for (final c in i.children!)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(c.name),
                    trailing: c.released
                        ? StatusChip('present', text: 'Released to ${c.releasedTo ?? 'an adult'} · ${fmtTime(c.releasedAt)}')
                        : const StatusChip('expected', text: 'With staff'),
                  ),
              if (i.reunification && onOpenPickup != null) ...[
                const SizedBox(height: 8),
                FilledButton.icon(onPressed: onOpenPickup, icon: const Icon(Icons.qr_code_2), label: const Text('Show my pick-up pass')),
              ],
            ]),
          if (role == 'pupil') const Notice('Stay with your teacher. Your phone does not need to do anything.'),
          // SAFE-01: every adult in a room says how it stands; leads and the SRO see every room first.
          if (const {'principal', 'superintendent', 'sro'}.contains(role)) RoomBoardCard(key: ValueKey('rooms-${i.id}'), incidentId: i.id),
          if (roomReporterRoles.contains(role) && !app.readOnly) RoomStatusCard(key: ValueKey('my-room-${i.id}'), incident: i),
          if (role == 'teacher') ...[
            RollCallCard(key: ValueKey('rollcall-${i.id}'), incident: i),
            if (i.reunification)
              FilledButton.tonalIcon(
                icon: const Icon(Icons.directions_car),
                label: const Text('Pick-up line: release to approved adults'),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => Scaffold(appBar: AppBar(title: const Text('Pick-up line')), body: const StaffPickupScreen()))),
              ),
          ],
          if (role == 'sro') SroAssignmentCard(key: ValueKey('sro-assigned-${i.id}'), incidentId: i.id, officer: true),
          if (role == 'sro') SroStatusCard(key: ValueKey('sro-${i.id}'), incident: i, officer: true),
          // TRN-08: releases resume at reunification; the school's named crew helps at the pick-up line.
          if (i.reunification && const {'sro', 'counselor', 'school_secretary'}.contains(role)) _CrewPickupButton(key: ValueKey('crew-${i.id}')),
          if (app.canLeadSafety && role != 'teacher' && role != 'sro') ...[
            if (i.reunification) ReunificationListCard(key: ValueKey('reunification-list-${i.id}'), incidentId: i.id),
            SafetyBoardCards(key: ValueKey('board-${i.id}-${i.status}'), incident: i, onOpenPickup: onOpenPickup),
            if (role == 'principal' || role == 'superintendent') SroStatusCard(key: ValueKey('sro-lead-${i.id}'), incident: i, officer: false),
            BusRunAccountabilityCard(key: ValueKey('bus-runs-${i.id}'), incidentId: i.id),
            if (role == 'principal' || role == 'vice_principal') SroAssignmentCard(key: ValueKey('sro-assign-${i.id}'), incidentId: i.id, officer: false),
          ],
          // VISIT-01: who is on site, for the leaders and the roster readers the principal chose.
          if (VisitorRosterCard.shownTo(role) && !app.isTv) VisitorRosterCard(key: ValueKey('visitors-${i.id}'), incidentId: i.id),
          if (!const {'parent', 'pupil', 'teacher', 'sro'}.contains(role) && !app.canLeadSafety)
            const Notice('Follow your school\'s emergency plan and your leaders\' instructions. Staff can still open pick-up from the menu if reunification starts.'),
        ],
        if (live.isNotEmpty && role == 'parent')
          const Notice('Please don\'t call or come to the school unless asked. EduOS shares only what you need here; it never tracks anyone\'s location.'),
      ]),
    );
  }
}

class IncidentBanner extends StatelessWidget {
  const IncidentBanner(this.i, {super.key});
  final Incident i;

  @override
  Widget build(BuildContext context) {
    final color = i.reunification ? EduOsTokens.reunification : EduOsTokens.alert;
    const onColor = Colors.white;
    final title = i.reunification ? 'REUNIFICATION' : (_kindText[i.kind] ?? i.kind.toUpperCase());
    return Semantics(
      liveRegion: true,
      container: true,
      child: Card(
        color: color,
        margin: const EdgeInsets.only(bottom: 12),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: DefaultTextStyle(
            style: const TextStyle(color: onColor),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(i.isDrill ? 'DRILL · THIS IS A DRILL' : 'THIS IS NOT A DRILL', style: const TextStyle(fontWeight: FontWeight.w800, letterSpacing: 1)),
              const SizedBox(height: 8),
              Row(children: [
                const Icon(Icons.shield, color: onColor),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(title, style: const TextStyle(color: onColor, fontSize: 22, fontWeight: FontWeight.w800)),
                    Text('${i.schoolName} · since ${fmtTime(i.startedAt)}'),
                  ]),
                ),
              ]),
              const SizedBox(height: 8),
              Text(i.message, style: const TextStyle(color: onColor, fontSize: 16)),
              if (i.instructions != null) ...[const SizedBox(height: 8), Text('From the school: ${i.instructions}')],
              if (i.reunification && i.reunificationPoint != null) ...[const SizedBox(height: 8), Text('Reunification point: ${i.reunificationPoint}')],
            ]),
          ),
        ),
      ),
    );
  }
}

/// Shown only when /api/dismissal-crew/me says this person is on the crew (db/227).
class _CrewPickupButton extends StatefulWidget {
  const _CrewPickupButton({super.key});

  @override
  State<_CrewPickupButton> createState() => _CrewPickupButtonState();
}

class _CrewPickupButtonState extends State<_CrewPickupButton> {
  late final Future<bool> _onCrew = AppScope.read(context)
      .api
      .get('/api/dismissal-crew/me')
      .then((r) => obj(r['data'])['onCrew'] == true, onError: (_) => false);

  @override
  Widget build(BuildContext context) => FutureBuilder<bool>(
        future: _onCrew,
        builder: (context, snap) => snap.data != true
            ? const SizedBox.shrink()
            : FilledButton.tonalIcon(
                icon: const Icon(Icons.directions_car),
                label: const Text('Pick-up line: release to approved adults'),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => Scaffold(appBar: AppBar(title: const Text('Pick-up line')), body: const StaffPickupScreen()))),
              ),
      );
}
