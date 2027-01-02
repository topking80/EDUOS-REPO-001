import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// HSP-01 / HSP-03: start a homeschool family or register a private school, as
/// the web's Account page does. The server checks who may and what is sent; the
/// new one is a separate education environment this session then switches into.
bool canStartSchool(Me me) => me.role != 'pupil' && me.familyRole != 'learner' && me.tenantKind != 'viewer';

// The web sends the browser's time zone; the phone has no IANA name without a
// new package, so the person picks it.
const _zones = {
  'America/New_York': 'Eastern',
  'America/Chicago': 'Central',
  'America/Denver': 'Mountain',
  'America/Phoenix': 'Arizona',
  'America/Los_Angeles': 'Pacific',
  'America/Anchorage': 'Alaska',
  'Pacific/Honolulu': 'Hawaii',
  'America/Puerto_Rico': 'Puerto Rico and U.S. Virgin Islands',
  'Pacific/Guam': 'Guam and Northern Mariana Islands',
  'Pacific/Pago_Pago': 'American Samoa',
};

const _errors = {
  'verified_email_required': 'Your sign-in needs a verified email for this.',
  'family_limit_reached': 'You already own the most families allowed.',
  'pending_limit_reached': 'You already have schools waiting for verification.',
  'invalid_family': 'Check the family name and time zone.',
  'invalid_school': 'Check the names, website and time zone.',
};

class NewSchoolCard extends StatelessWidget {
  const NewSchoolCard({super.key});

  @override
  Widget build(BuildContext context) => const SectionCard(title: 'Homeschool or private school', children: [
        Text('Each is its own private space, separate from any school district.'),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text('Start a homeschool'),
          subtitle: Text('Your learners, your calendar and the adults you invite'),
          children: [_NewSchoolForm(private: false)],
        ),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text('Register a private school'),
          subtitle: Text('The platform verifies the school before learner records can be added'),
          children: [_NewSchoolForm(private: true)],
        ),
      ]);
}

class _NewSchoolForm extends StatefulWidget {
  const _NewSchoolForm({required this.private});
  final bool private;

  @override
  State<_NewSchoolForm> createState() => _NewSchoolFormState();
}

class _NewSchoolFormState extends State<_NewSchoolForm> {
  late final _draft = Draft.of(context, widget.private ? 'new-private-school' : 'new-homeschool');

  String _value(String field) => _draft.text(field).text.trim();

  Future<void> _submit() async {
    if (_draft.sending) return;
    final app = AppScope.of(context);
    // The switch below can leave this screen, so keep hold of both first.
    final navigator = Navigator.of(context), messenger = ScaffoldMessenger.of(context);
    void say(String message) => messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
    final private = widget.private;
    final name = _value('name'), zone = _draft.values['zone'] as String?;
    if (name.length < 2 || zone == null || (private && _value('legalName').length < 2)) {
      say(private
          ? 'Enter the legal name and the name families see, and choose a time zone.'
          : 'Enter a family name and choose a time zone.');
      return;
    }
    final campus = _value('campusName'), domain = _value('websiteDomain');
    final sent = _draft.send(() => app.api.post(private ? '/api/private-school/schools' : '/api/homeschool/families', {
          if (private) ...{
            'legalName': _value('legalName'),
            'displayName': name,
            'campusName': campus.isEmpty ? 'Main campus' : campus,
            if (domain.isNotEmpty) 'websiteDomain': domain,
          } else
            'name': name,
          'timeZone': zone,
        }));
    setState(() {});
    try {
      final created = await sent;
      final done = private ? '$name is registered. The platform will verify the school.' : '$name is ready.';
      try {
        final id = strOrNull(obj(created.data)['membershipId']);
        if (id == null) throw const ApiException(500, 'invalid_response');
        await app.switchContext(EduContext(
          kind: private ? 'private_school' : 'homeschool_family',
          membershipId: id,
          label: name,
          role: private ? 'school_admin' : 'owner',
        ));
        navigator.popUntil((r) => r.isFirst);
        say(done);
      } on ApiException {
        say('$done Close and reopen EduOS to open it.');
      }
    } on ApiException catch (e) {
      if (e.status == 429) {
        say('Too many tries. Wait an hour, then try again.');
      } else if (e.isOffline || e.status >= 500) {
        // It may have been created: a blind second try could make a duplicate.
        say('Couldn\'t confirm it was created. Close and reopen EduOS, then check Switch profile or school before trying again.');
      } else {
        say(_errors[e.error] ?? (private ? 'Couldn\'t register the school.' : 'Couldn\'t create the family.'));
      }
    } finally {
      if (mounted) setState(() {});
    }
  }

  Widget _field(String field, String label, int maxLength, {String? hint}) => TextField(
        key: Key('new-${widget.private ? 'school' : 'family'}-$field'),
        controller: _draft.text(field),
        maxLength: maxLength,
        decoration: InputDecoration(labelText: label, hintText: hint),
      );

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const SizedBox(height: 4),
        if (widget.private) ...[
          _field('legalName', 'Legal name', 200),
          _field('name', 'Name families see', 120),
          _field('campusName', 'Campus name', 120, hint: 'Main campus'),
          _field('websiteDomain', 'Website (optional)', 253, hint: 'example.org'),
        ] else
          _field('name', 'Family name', 120, hint: 'The Ortiz Homeschool'),
        DropdownButtonFormField<String>(
          isExpanded: true,
          initialValue: _draft.values['zone'] as String?,
          decoration: const InputDecoration(labelText: 'Time zone'),
          items: [for (final z in _zones.entries) DropdownMenuItem(value: z.key, child: Text(z.value))],
          onChanged: (v) => _draft.values['zone'] = v,
        ),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: _draft.sending ? null : _submit,
          child: Text(widget.private ? 'Register school' : 'Create family'),
        ),
        const SizedBox(height: 8),
      ]);
}
