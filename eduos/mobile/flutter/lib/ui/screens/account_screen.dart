import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:flutter/services.dart' show LogicalKeyboardKey;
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
import 'language_card.dart';
import 'my_work_screen.dart';
import 'new_school_card.dart';
import 'notification_settings_screen.dart';
import 'privacy_screen.dart';
import 'refunds_waiting_screen.dart';
import 'state_artwork_screens.dart';
import 'student_photo.dart' show MyPhotoCard;
import 'support_screen.dart';
import 'translation_card.dart';
import 'viewer_refunds_screen.dart';
import 'wallet_screen.dart';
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
        // Memberships are a district route: a homeschool or private-school
        // session is refused it, which left this screen with an error and no sign out.
        load: () async => (app.me?.inDistrict ?? true) ? await app.memberships() : const <Membership>[],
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
          if (me != null && me.inDistrict && !app.readOnly) const LanguageCard(),
          // I18N-01 (db/435): a guardian's or pupil's own translation setup.
          if (me != null && me.inDistrict && !app.readOnly && const {'parent', 'pupil'}.contains(me.role)) TranslationCard(pupil: me.role == 'pupil'),
          if (me != null && me.inDistrict && const {'parent', 'pupil'}.contains(me.role))
            SectionCard(children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.workspace_premium_outlined),
                title: const Text('Wallet'),
                subtitle: const Text('Credentials, and who can see them'),
                onTap: () => WalletScreen.open(context),
              ),
            ]),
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
          // TEACH-05: the teacher's portable work.
          const MyWorkEntry(),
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
          // WATCH-01: viewer pass refunds. The principal decides; named helpers ask.
          if (me != null && me.inDistrict && !app.readOnly && const {'principal', 'vice_principal', 'teacher', 'school_secretary'}.contains(me.membershipRole))
            SectionCard(title: 'Stream passes', children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.currency_exchange),
                title: const Text('Viewer refunds'),
                subtitle: Text(me.membershipRole == 'principal' ? 'Refund requests and who may ask' : 'For refund helpers your principal named'),
                onTap: () => ViewerRefundsScreen.open(context),
              ),
            ]),
          // FIN-13: the second person on a ticket or marketplace refund, including an office delegate.
          if (me != null && me.inDistrict && !app.readOnly && const {'principal', 'vice_principal', 'superintendent', 'school_secretary'}.contains(me.membershipRole))
            SectionCard(title: 'Refunds', children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.fact_check_outlined),
                title: const Text('Refunds waiting'),
                subtitle: const Text('Confirm a refund another person asked for'),
                onTap: () => RefundsWaitingScreen.open(context),
              ),
            ]),
          // HD-03: the person's own support requests.
          if (me != null && !supportClosedRoles.contains(me.membershipRole))
            SectionCard(title: 'Help', children: [
              if (!app.readOnly && me.inDistrict && me.role == 'teacher' && me.membershipRole == 'teacher')
                const Text(
                  'Guides, when available, walk you through a task. To contact support, open Help requests. '
                  'Describe what you tried and what happened. Leave out student names, health, discipline and money details.',
                ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.support_agent),
                title: const Text('Help requests'),
                subtitle: const Text('Ask for help with EduOS and follow the answer'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const SupportScreen())),
              ),
              if (_eligible(context, me))
                _Guide(key: ObjectKey(me), profile: me),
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
          // HSP-01 / HSP-03: never for a child's account.
          if (me != null && !app.readOnly && canStartSchool(me)) const NewSchoolCard(),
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

// HD-01: only the reserved synthetic test host can exercise the Web guide.
// The phone has no matching Display target. Never open or modify settings.
bool _eligible(BuildContext context, Me profile) {
  final app = AppScope.of(context);
  return kDebugMode && !app.readOnly && app.server?.host == 'eduos.example.test' &&
      ModalRoute.isCurrentOf(context) == true && !app.locked && app.liveIncidents.isEmpty &&
      identical(app.me, profile) && profile.inDistrict && profile.userId.isNotEmpty &&
      profile.role == 'teacher' && profile.membershipRole == 'teacher' &&
      profile.districtId.isNotEmpty && (profile.schoolId?.isNotEmpty ?? false) &&
      profile.helpGuideVersion == 1;
}

class _Guide extends StatefulWidget {
  const _Guide({super.key, required this.profile});
  final Me profile;

  @override
  State<_Guide> createState() => _GuideState();
}

enum _Stage { idle, preview, help, display }

class _GuideState extends State<_Guide> {
  static const title = 'Find accessibility settings · Web guide v1';
  static const steps = [
    'Open Help in Account.',
    'Choose Display to find text size, contrast and motion settings.',
  ];
  final search = TextEditingController();

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  _Stage stage = _Stage.idle;
  int revision = 0;

  @override
  Widget build(BuildContext context) {
    final ticket = revision;
    void go(_Stage next) {
      if (!mounted || ticket != revision) return;
      final allowed = _eligible(context, widget.profile);
      setState(() {
        revision++;
        stage = allowed ? next : _Stage.idle;
      });
    }

    Widget action(String label, _Stage next) => OutlinedButton(
      style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
      autofocus: stage != _Stage.idle && next != _Stage.idle,
      onPressed: () => go(next),
      child: Text(label),
    );

    final query = search.text.trim().toLowerCase();
    final indexText = [title, ...steps].join(' ').toLowerCase();
    final matches = query.split(RegExp(r'\s+')).every((term) => indexText.contains(term));
    final preview = stage == _Stage.preview;
    final index = stage == _Stage.display ? 1 : 0;
    return CallbackShortcuts(
      bindings: {const SingleActivator(LogicalKeyboardKey.escape): () => go(_Stage.idle)},
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (stage == _Stage.idle) ...[
          TextField(
            key: const Key('guide-search'),
            controller: search,
            autocorrect: false,
            enableSuggestions: false,
            textInputAction: TextInputAction.search,
            onChanged: (_) => setState(() => revision++),
            decoration: InputDecoration(
              labelText: 'Search guide title and steps',
              suffixIcon: search.text.isEmpty ? null : IconButton(
                tooltip: 'Clear guide search',
                icon: const Icon(Icons.clear),
                onPressed: () => setState(() {
                  search.clear();
                  revision++;
                }),
              ),
            ),
          ),
          Semantics(liveRegion: true, child: Text(matches ? '1 guide' : 'No matching guides')),
          if (matches) ...[
            const Text(title),
            action('Preview steps', _Stage.preview),
          ],
        ] else ...[
          const Text(title),
          const Text('Practice only. Follow these steps on the web. This guide opens nothing and changes no settings.'),
          Semantics(liveRegion: true, child: Text(preview
              ? '1. ${steps.first}\n2. ${steps.last}'
              : 'Step ${index + 1} of 2 · ${steps[index]}')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (preview) ...[
              action('Start', _Stage.help),
              action('Cancel', _Stage.idle),
            ] else ...[
              if (index == 0) action('Next', _Stage.display) else action('Back', _Stage.help),
              action('Stop', _Stage.idle),
            ],
          ]),
        ],
      ]),
    );
  }
}
