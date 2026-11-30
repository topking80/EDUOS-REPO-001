import 'package:flutter/material.dart';

import '../app/app_controller.dart';
import '../app/app_scope.dart';
import '../app/role_tabs.dart';
import '../core/api_client.dart';
import '../core/models.dart';
import 'widgets.dart';

/// "Teacher · Maple Elementary", with the district added when the person has
/// profiles in more than one district.
String profileLabel(Membership m, List<Membership> all) {
  final role = roleNames[m.role] ?? m.role;
  final place = m.schoolName ?? (m.schoolId == null ? 'District office' : 'School');
  final districts = all.map((p) => p.districtId).toSet();
  return districts.length > 1 && m.districtName != null ? '$role · $place · ${m.districtName}' : '$role · $place';
}

/// The person's profiles; choosing another one switches the session to it.
class ProfileList extends StatelessWidget {
  const ProfileList({super.key, required this.profiles, this.onSwitched});
  final List<Membership> profiles;
  final VoidCallback? onSwitched;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Column(mainAxisSize: MainAxisSize.min, children: [
      for (final m in profiles)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(profileLabel(m, profiles)),
          trailing: m.current
              ? const StatusChip('present', text: 'Current')
              : OutlinedButton(
                  onPressed: () => switchProfile(context, app, m, profiles, onSwitched: onSwitched),
                  child: Text('Use', semanticsLabel: 'Use ${profileLabel(m, profiles)}'),
                ),
        ),
    ]);
  }
}

Future<void> switchProfile(BuildContext context, AppController app, Membership m, List<Membership> all, {VoidCallback? onSwitched}) async {
  try {
    await app.switchMembership(m.id);
    onSwitched?.call();
    if (context.mounted) toast(context, 'Now using ${profileLabel(m, all)}');
  } on ApiException {
    if (context.mounted) toast(context, 'Couldn\'t switch profile.');
  }
}

/// PARENT-08: what an environment is called in the switcher.
const contextKinds = {'district': 'School district', 'private_school': 'Private school', 'homeschool_family': 'Homeschool'};
const contextRoles = {
  'owner': 'Owner', 'co_educator': 'Co-educator', 'guardian_viewer': 'Viewer', 'learner': 'Learner',
  'guardian': 'Guardian', 'school_admin': 'School admin', 'campus_admin': 'Campus admin', 'registrar': 'Registrar',
  'finance': 'Finance', 'teacher': 'Teacher', 'staff': 'Staff',
};
String contextLabel(EduContext c) =>
    [contextKinds[c.kind] ?? c.kind, c.label, if (c.kind == 'district') roleNames[c.role] ?? c.role else contextRoles[c.role] ?? c.role, if (c.pending) 'waiting for verification']
        .where((x) => x.isNotEmpty)
        .join(' · ');

/// The environment this session is in. District profiles are told apart by the
/// server's "current" flag; other environments by kind and membership.
bool isCurrentContext(AppController app, EduContext c) => c.kind == 'district'
    ? app.me?.inDistrict == true && app.profiles.any((p) => p.id == c.membershipId && p.current)
    : app.currentContextKey == AppController.contextKey(c.kind, c.membershipId);

/// Opens the switcher from the top bar: every district profile, private school
/// and homeschool family the person belongs to (PARENT-08), or the district
/// profiles alone when the server lists no environments.
Future<void> showProfileSheet(BuildContext context) {
  final app = AppScope.of(context);
  final messenger = ScaffoldMessenger.of(context);
  final useContexts = app.contexts.length > 1;
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(useContexts ? 'Switch profile or school' : 'Switch profile', style: Theme.of(sheet).textTheme.titleLarge),
            if (useContexts)
              Text('Each one is separate: nothing from one shows in another.', style: Theme.of(sheet).textTheme.bodySmall),
            const SizedBox(height: 8),
            if (useContexts)
              for (final c in app.contexts)
                _SwitchTile(
                  label: contextLabel(c),
                  current: isCurrentContext(app, c),
                  onSwitch: () async {
                    Navigator.pop(sheet);
                    try {
                      await app.switchContext(c);
                      messenger.showSnackBar(SnackBar(content: Text('Now using ${contextLabel(c)}')));
                    } on ApiException {
                      messenger.showSnackBar(const SnackBar(content: Text('Couldn\'t switch. You\'re still in the same place.')));
                    }
                  },
                  onClose: () => Navigator.pop(sheet),
                )
            else
              for (final m in app.profiles)
                _SwitchTile(
                  label: profileLabel(m, app.profiles),
                  current: m.current,
                  onSwitch: () async {
                    Navigator.pop(sheet);
                    try {
                      await app.switchMembership(m.id);
                      messenger.showSnackBar(SnackBar(content: Text('Now using ${profileLabel(m, app.profiles)}')));
                    } on ApiException {
                      messenger.showSnackBar(const SnackBar(content: Text('Couldn\'t switch profile.')));
                    }
                  },
                  onClose: () => Navigator.pop(sheet),
                ),
          ]),
        ),
      ),
    ),
  );
}

class _SwitchTile extends StatelessWidget {
  const _SwitchTile({required this.label, required this.current, required this.onSwitch, required this.onClose});
  final String label;
  final bool current;
  final VoidCallback onSwitch, onClose;

  @override
  Widget build(BuildContext context) => ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Icon(current ? Icons.check_circle : Icons.account_circle_outlined),
        title: Text(label),
        subtitle: current ? const Text('In use') : null,
        selected: current,
        onTap: current ? onClose : onSwitch,
      );
}
