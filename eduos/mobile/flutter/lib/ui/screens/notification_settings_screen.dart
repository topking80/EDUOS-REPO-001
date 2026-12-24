import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

// NTF-01: a person's own notification settings, on the merged API: email and
// texts (src/notify-routes.js, texts only to a verified phone), school
// operations reminders (src/school-operations-notification-routes.js) and a
// parent's bus arrival notices (src/transport-routes.js). Every write goes
// straight to the API, never the offline queue: a failure says nothing changed.
// Homeschool and private-school sessions have no district settings.

const _prefs = '/api/me/notification-preferences';
const _start = '/api/me/phone-verification/start';
const _check = '/api/me/phone-verification/check';
const _ops = '/api/school-operations/notification-preferences';
const _bus = '/api/transport/arrival-alerts/preference';

/// Roles that are assigned school operations work, or get its unassigned
/// reminders: the command center's roles (src/unified-school-operations-routes.js).
// Who can get a school operations reminder: the people work can be assigned to, and principals and vice principals, who get
// unassigned work (src/school-operations-notification-routes.js). District roles are never sent one, so see no switches.
const schoolOperationsRoles = {'principal', 'vice_principal', 'maintenance', 'nurse', 'counselor', 'lunch_staff'};

final _e164 = RegExp(r'^\+[1-9]\d{7,14}$');
final _codeShape = RegExp(r'^\d{4,10}$');

const _errors = {
  'phone_must_be_e164': 'Enter the number with its country code, like +15551234567.',
  'invalid_verification_input': 'Enter the code from the text, numbers only.',
  'verification_not_approved': 'That code didn\'t work. Check it, or send a new code.',
  'verified_phone_required': 'Verify a phone number before turning on texts.',
  'verification_rate_limited': 'Too many tries. Wait a while, then try again.',
  'verification_not_started': 'Couldn\'t send the code. Try again later.',
  'verification_unavailable': 'Couldn\'t reach the text message service. Try again later.',
  'phone_verification_unavailable': 'Texts aren\'t available yet.',
};

String _say(ApiException e, String fallback) => e.isOffline
    ? 'You\'re offline. Nothing was saved.'
    : _errors[e.error] ?? (e.status == 429 ? _errors['verification_rate_limited']! : fallback);

class NotificationSettingsScreen extends StatelessWidget {
  const NotificationSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    return Scaffold(
      appBar: AppBar(title: const Text('Notifications')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (me == null || !me.inDistrict)
          const EmptyState('Notification settings belong to a school district account. This account has none to change.')
        else ...[
          const _PersonalCard(),
          if (schoolOperationsRoles.contains(me.role))
            const _SwitchesCard(
              title: 'School operations reminders',
              path: _ops,
              switches: [
                ('in_app_enabled', 'Reminders in Alerts', 'About school operations work assigned to you or your school.'),
                ('due_soon_enabled', 'Due soon', 'A task is due within a day.'),
                ('overdue_enabled', 'Overdue', 'A task is past its due date.'),
                ('escalation_enabled', 'Escalations', 'A task was escalated.'),
              ],
            ),
          if (me.role == 'parent')
            const _SwitchesCard(
              title: 'Bus',
              path: _bus,
              switches: [
                ('enabled', 'Bus arrival notices', 'A notice when your child\'s bus is a few minutes from the stop. The driver sets the times for each run.'),
              ],
            ),
        ],
      ]),
    );
  }
}

/// Email and texts, and the phone texts go to.
class _PersonalCard extends StatefulWidget {
  const _PersonalCard();

  @override
  State<_PersonalCard> createState() => _PersonalCardState();
}

class _PersonalCardState extends State<_PersonalCard> {
  Key _key = UniqueKey();
  bool _busy = false, _textsUnavailable = false;
  String? _codeFor; // the number a code was just sent to
  final _phone = TextEditingController(), _code = TextEditingController();

  @override
  void dispose() {
    _phone.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<Json> _load() async => obj((await AppScope.read(context).api.get(_prefs))['data']);

  void _reload() {
    setState(() {
      _key = UniqueKey();
    });
  }

  /// One write, straight to the API. Returns whether it was saved.
  Future<bool> _send(Future<Object?> Function(ApiClient api) call, String done, String fallback) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await call(AppScope.read(context).api);
      if (mounted) toast(context, done);
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      if (e.error == 'phone_verification_unavailable') {
        setState(() {
          _textsUnavailable = true;
        });
      }
      toast(context, _say(e, fallback));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _setEmail(bool on) async {
    final saved = await _send((api) => api.put(_prefs, {'emailEnabled': on}), on ? 'Email on.' : 'Email off.', 'Couldn\'t save. Nothing changed. Try again.');
    if (saved && mounted) _reload();
  }

  Future<void> _setTexts(bool on) async {
    final saved = await _send((api) => api.put(_prefs, {'smsEnabled': on}), on ? 'Texts on.' : 'Texts off.', 'Couldn\'t save. Nothing changed. Try again.');
    if (saved && mounted) _reload();
  }

  Future<void> _sendCode() async {
    final phone = _phone.text.replaceAll(RegExp(r'[\s().-]'), '');
    if (!_e164.hasMatch(phone)) {
      toast(context, _errors['phone_must_be_e164']!);
      return;
    }
    final sent = await _send((api) => api.post(_start, {'phoneE164': phone}), 'Code sent. It can take a minute to arrive.', 'Couldn\'t send the code. Try again.');
    if (sent && mounted) {
      setState(() {
        _codeFor = phone;
      });
      _code.clear();
    }
  }

  Future<void> _verify() async {
    final phone = _codeFor, code = _code.text.trim();
    if (phone == null) return;
    if (!_codeShape.hasMatch(code)) {
      toast(context, _errors['invalid_verification_input']!);
      return;
    }
    final ok = await _send((api) => api.post(_check, {'phoneE164': phone, 'code': code}), 'Phone verified.', 'Couldn\'t check the code. Try again.');
    if (ok && mounted) {
      _phone.clear();
      _code.clear();
      setState(() {
        _codeFor = null;
      });
      _reload();
    }
  }

  @override
  Widget build(BuildContext context) => InlineLoader<Json>(key: _key, load: _load, builder: _card);

  Widget _card(BuildContext context, Json p) {
    final text = Theme.of(context).textTheme;
    final phone = strOrNull(p['phoneE164']);
    final verified = phone != null && p['phoneVerifiedAt'] != null;
    return SectionCard(title: 'Email and text messages', children: [
      Text('Each message only says you have a new EduOS notification. The details stay in the app.', style: text.bodySmall),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('Email'),
        subtitle: const Text('EduOS will send you messages by email.'),
        value: boolean(p['emailEnabled']),
        onChanged: _busy ? null : _setEmail,
      ),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('Text messages'),
        subtitle: const Text('EduOS will send you messages by text. Message and data rates may apply.'),
        value: boolean(p['smsEnabled']),
        onChanged: verified && !_busy ? _setTexts : null,
      ),
      const Divider(),
      Semantics(header: true, child: Text('Phone for texts', style: text.titleSmall)),
      if (verified) Text('Verified: $phone') else Text('Verify a phone number to turn on texts.', style: text.bodySmall),
      if (_textsUnavailable)
        const Notice('Texts aren\'t available yet.')
      else if (_codeFor == null) ...[
        TextField(
          controller: _phone,
          maxLength: 20,
          keyboardType: TextInputType.phone,
          autofillHints: const [AutofillHints.telephoneNumber],
          decoration: InputDecoration(
              labelText: verified ? 'New phone number' : 'Phone number', helperText: 'With the country code, like +15551234567.'),
        ),
        if (verified) Text('A new number turns texts off until you turn them on again.', style: text.bodySmall),
        const SizedBox(height: 8),
        FilledButton(onPressed: _busy ? null : _sendCode, child: const Text('Send code')),
      ] else ...[
        Text('EduOS sent a code to $_codeFor.'),
        TextField(
          controller: _code,
          maxLength: 10,
          keyboardType: TextInputType.number,
          autofillHints: const [AutofillHints.oneTimeCode],
          decoration: const InputDecoration(labelText: 'Code from the text'),
        ),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton(onPressed: _busy ? null : _verify, child: const Text('Verify')),
          TextButton(
            onPressed: _busy
                ? null
                : () => setState(() {
                      _codeFor = null;
                    }),
            child: const Text('Use another number'),
          ),
        ]),
      ],
    ]);
  }
}

/// A card of on/off switches saved together with one PUT of every key. The
/// first switch turns the rest on or off. A role the API refuses (403) gets no card.
class _SwitchesCard extends StatefulWidget {
  const _SwitchesCard({required this.title, required this.path, required this.switches});
  final String title, path;

  /// (API key, label, what it means).
  final List<(String, String, String)> switches;

  @override
  State<_SwitchesCard> createState() => _SwitchesCardState();
}

class _SwitchesCardState extends State<_SwitchesCard> {
  Json? _saved;
  bool _busy = false;

  Future<Json?> _load() async {
    try {
      return obj((await AppScope.read(context).api.get(widget.path))['data']);
    } on ApiException catch (e) {
      if (e.status == 403) return null;
      rethrow;
    }
  }

  Future<void> _set(Json now, String key, bool on) async {
    if (_busy) return;
    setState(() => _busy = true);
    final next = {for (final s in widget.switches) s.$1: s.$1 == key ? on : boolean(now[s.$1])};
    try {
      final saved = obj((await AppScope.read(context).api.put(widget.path, next))['data']);
      if (!mounted) return;
      setState(() {
        _saved = saved;
      });
      toast(context, 'Saved.');
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was saved.' : 'Couldn\'t save. Nothing changed. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => InlineLoader<Json?>(
        load: _load,
        builder: (context, loaded) {
          final p = _saved ?? loaded;
          if (p == null) return const SizedBox.shrink();
          final first = boolean(p[widget.switches.first.$1]);
          return SectionCard(title: widget.title, children: [
            for (final (i, s) in widget.switches.indexed)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(s.$2),
                subtitle: Text(s.$3),
                value: boolean(p[s.$1]),
                onChanged: _busy || (i > 0 && !first) ? null : (v) => _set(p, s.$1, v),
              ),
          ]);
        },
      );
}
