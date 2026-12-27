import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../app/role_tabs.dart';
import '../../core/models.dart';
import '../profile_switcher.dart';
import '../theme_picker.dart';
import '../widgets.dart';
import 'custody_scope_screen.dart';
import 'device_approval_screen.dart';
import 'district_pages_screen.dart';
import 'district_place_screen.dart';
import 'notification_settings_screen.dart';
import 'privacy_screen.dart';
import 'state_artwork_screens.dart';
import 'student_photo.dart' show MyPhotoCard;
import 'support_screen.dart';
import 'visitor_screens.dart' show VisitorDeskLink;
import 'web_fallback_screen.dart';

/// Account: who's signed in, switch profile, send saved changes, sign out.
class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: Loader<List<Membership>>(
        load: app.memberships,
        builder: (context, memberships, _) => ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Text(me?.displayName ?? '', style: Theme.of(context).textTheme.titleLarge),
            Text('${roleNames[me?.viewRole] ?? me?.viewRole ?? ''} · ${app.brand?.placeName ?? ''}'),
            const SizedBox(height: 4),
            Text(app.server?.host ?? '', style: Theme.of(context).textTheme.bodySmall),
          ]),
          if (app.readOnly)
            const Notice('This TV can view EduOS but not change anything. Use the EduOS app on your phone or the website to make changes.'),
          // PHOTO-01: an adult's own photo; a pupil's is their family's to decide.
          if (me != null && me.inDistrict && !app.readOnly && me.role != 'pupil') MyPhotoCard(userId: me.userId),
          // NTF-01: the person's own email, text, reminder and bus notice settings; district sessions only.
          if (me != null && me.inDistrict && !app.readOnly)
            SectionCard(children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.notifications_outlined),
                title: const Text('Notifications'),
                subtitle: const Text('Email, text messages and reminders'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const NotificationSettingsScreen())),
              ),
            ]),
          // VISIT-01: staff the principal named for the visitor desk; leaders and secretaries have a tab.
          if (VisitorDeskLink.shownTo(me?.role) && !app.readOnly) const VisitorDeskLink(),
          SectionCard(title: 'Screens and privacy', children: [
            // Only a phone, tablet or browser approves other screens, never a TV or PC signed in by code.
            if (!app.isDeviceSession)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.connected_tv),
                title: const Text('Sign in a TV or computer'),
                subtitle: const Text('Android TV, Google TV, Fire TV, Roku or Windows: enter the code it shows'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const DeviceApprovalScreen())),
              ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.lock_outline),
              title: const Text('Screen lock'),
              subtitle: Text(app.privacy.hasPin ? 'On · locks after ${app.privacy.autoLockMinutes} minutes' : 'Off · set a PIN for a shared screen'),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const PrivacyScreen())),
            ),
          ]),
          // db/202 (SEC-07B): school leaders and the superintendent decide how far custody restrictions reach.
          if (const {'principal', 'superintendent'}.contains(me?.role) && !app.readOnly)
            SectionCard(title: 'District and school settings', children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.gavel_outlined),
                title: const Text('Custody restrictions'),
                subtitle: const Text('How far a court order or disputed guardianship reaches'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const CustodyScopeScreen())),
              ),
            ]),
          // db/213: the district's location and time zone, and the server's clock.
          if (const {'superintendent', 'it_admin'}.contains(me?.role) && !app.readOnly)
            SectionCard(title: 'District', children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.schedule_outlined),
                title: const Text('Location and time zone'),
                subtitle: const Text('The district\'s day, and the server clock'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const DistrictPlaceScreen())),
              ),
            ]),
          // DIST-LINKS (db/333): every role reads the official pages; staff edit them on the website.
          SectionCard(title: 'Your district and schools', children: [
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.public),
              title: const Text('District and school pages'),
              subtitle: const Text('Official websites: calendars, athletics, board meetings and more'),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const DistrictPagesScreen())),
            ),
          ]),
          // HD-03: the person's own support requests.
          if (me != null && !supportClosedRoles.contains(me.membershipRole))
            SectionCard(title: 'Help', children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.support_agent),
                title: const Text('Help requests'),
                subtitle: const Text('Ask for help with EduOS and follow the answer'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const SupportScreen())),
              ),
              // HD-04: the school's leads and the district answer them.
              if (isSupportStaff(me))
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.inbox_outlined),
                  title: const Text('Support queue'),
                  subtitle: const Text('Requests waiting for your answer'),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const SupportQueueScreen())),
                ),
            ]),
          // Pupils have the same card on their Help tab.
          const ThemePickerCard(),
          SectionCard(title: 'State and territory artwork', children: [
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.map_outlined),
              title: const Text('Select your state or territory'),
              subtitle: const Text('Territory home screens and district pickers (artwork)'),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const StatePickerScreen())),
            ),
          ]),
          if (memberships.length > 1)
            SectionCard(title: 'Switch profile', children: [
              ProfileList(profiles: memberships, onSwitched: () { if (context.mounted) Navigator.of(context).pop(); }),
            ]),
          if (app.queued > 0)
            SectionCard(title: 'Saved on this phone', children: [
              Text('${app.queued} change${app.queued == 1 ? '' : 's'} waiting to be sent to the school.'),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () async {
                  final r = await app.flushQueue();
                  if (context.mounted && r != null) toast(context, r.remaining == 0 ? 'All saved changes sent.' : 'Still offline. ${r.remaining} waiting.');
                },
                child: const Text('Send now'),
              ),
            ]),
          OutlinedButton.icon(
            icon: const Icon(Icons.open_in_new),
            label: const Text('Open the full EduOS site'),
            onPressed: () => openWebApp(context, path: '/'),
          ),
          const SizedBox(height: 8),
          FilledButton.tonalIcon(
            style: FilledButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
            icon: const Icon(Icons.logout),
            label: Text(app.isTv ? 'Sign out of this TV' : 'Sign out'),
            onPressed: () async {
              final unsent = app.queued + app.heldForOthers;
              if (unsent > 0) {
                final ok = await confirm(context,
                    title: 'Sign out with unsent changes?',
                    text: '$unsent saved change${unsent > 1 ? 's have' : ' has'} not been sent yet'
                        '${app.heldForOthers > 0 ? ' (${app.heldForOthers} from another account on this phone)' : ''}. Signing out deletes them from this phone.',
                    action: 'Sign out',
                    danger: true);
                if (!ok) return;
              }
              await app.signOut();
              if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
            },
          ),
        ]),
      ),
    );
  }
}
