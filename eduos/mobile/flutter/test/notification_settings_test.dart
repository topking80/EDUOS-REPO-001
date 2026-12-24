// NTF-01: a person's own notification settings on the phone. Email on and off;
// texts only after the person verifies a phone with the code the server texts;
// "texts aren't available yet" when the district hasn't set texts up; school
// operations reminders for the roles that get that work; a parent's bus arrival
// notices. Writes go straight to the API, never the offline queue. A teacher gets
// no bus switch, and a homeschool or private-school session gets no district
// settings. The API's own tests (notification-routes, school-operations-authz,
// transport-eta-alerts) prove who may read or write.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/account_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/notification_settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, server;

const _prefs = '/api/me/notification-preferences';
const _start = '/api/me/phone-verification/start';
const _check = '/api/me/phone-verification/check';
const _ops = '/api/school-operations/notification-preferences';
const _bus = '/api/transport/arrival-alerts/preference';

Future<(FakeServer, AppController)> _pump(WidgetTester tester, String role, Widget screen, Map<String, Handler> routes,
    {String tenantKind = 'district'}) async {
  tester.view.physicalSize = const Size(800, 3000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer({'GET /api/memberships': (_) => {'data': []}, ...routes}, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(
      serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8)), tenantKind: tenantKind));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: MaterialApp(home: Scaffold(body: screen))));
  await tester.pumpAndSettle();
  return (fake, app);
}

Map<String, Object?> _mine({bool email = false, bool sms = false, String? phone}) => {
      'data': {
        'emailEnabled': email, 'emailConsentedAt': email ? '2026-12-24T12:00:00Z' : null,
        'phoneE164': phone, 'phoneVerifiedAt': phone == null ? null : '2026-12-24T12:00:00Z',
        'smsEnabled': sms, 'smsConsentedAt': sms ? '2026-12-24T12:00:00Z' : null,
      }
    };

http.Response _refused(int status, String error) => http.Response('{"error":"$error"}', status, headers: {'content-type': 'application/json'});

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Finder _switch(String label) => find.widgetWithText(SwitchListTile, label);
SwitchListTile _tile(WidgetTester tester, String label) => tester.widget<SwitchListTile>(_switch(label));
Object? _body(http.Request r) => jsonDecode(r.body);

void main() {
  test('notification writes are never queued offline', () {
    for (final path in [_start, _check]) {
      expect(OfflineQueue.isQueueable('POST', path), isFalse, reason: path);
    }
  });

  testWidgets('Account opens Notifications in a district session', (tester) async {
    await _pump(tester, 'parent', const AccountScreen(), {'GET $_prefs': (_) => _mine(), 'GET $_bus': (_) => {'data': {'enabled': true}}});
    await _tap(tester, find.widgetWithText(ListTile, 'Notifications'));
    expect(find.text('Email and text messages'), findsOneWidget);
  });

  testWidgets('email turns on and off, and says what turning it on means', (tester) async {
    var email = false;
    final (fake, _) = await _pump(tester, 'teacher', const NotificationSettingsScreen(), {
      'GET $_prefs': (_) => _mine(email: email),
      'PUT $_prefs': (r) {
        email = obj(_body(r))['emailEnabled'] == true;
        return _mine(email: email);
      },
    });
    expect(find.text('EduOS will send you messages by email.'), findsOneWidget);
    expect(_tile(tester, 'Email').value, isFalse);
    await _tap(tester, _switch('Email'));
    expect(_body(fake.sent('PUT', _prefs).single), {'emailEnabled': true});
    expect(find.text('Email on.'), findsOneWidget);
    expect(_tile(tester, 'Email').value, isTrue);
    await _tap(tester, _switch('Email'));
    expect(_body(fake.sent('PUT', _prefs).last), {'emailEnabled': false});
    expect(_tile(tester, 'Email').value, isFalse);
  });

  testWidgets('texts wait for a verified phone: send a code, type it, then turn texts on', (tester) async {
    String? phone;
    var sms = false;
    var tries = 0;
    final (fake, app) = await _pump(tester, 'parent', const NotificationSettingsScreen(), {
      'GET $_prefs': (_) => _mine(phone: phone, sms: sms),
      'GET $_bus': (_) => {'data': {'enabled': true}},
      'POST $_start': (_) => {'data': {'status': 'pending'}},
      'POST $_check': (r) {
        if (tries++ == 0) return _refused(400, 'verification_not_approved');
        phone = str(obj(_body(r))['phoneE164']);
        return {'data': {'phoneE164': phone, 'phoneVerifiedAt': '2026-12-24T12:00:00Z', 'smsEnabled': false}};
      },
      'PUT $_prefs': (r) {
        sms = obj(_body(r))['smsEnabled'] == true;
        return _mine(phone: phone, sms: sms);
      },
    });
    expect(find.text('EduOS will send you messages by text. Message and data rates may apply.'), findsOneWidget);
    expect(_tile(tester, 'Text messages').onChanged, isNull, reason: 'no verified phone yet');
    expect(find.text('Verify a phone number to turn on texts.'), findsOneWidget);

    // A number without its country code is never sent.
    await tester.enterText(find.widgetWithText(TextField, 'Phone number'), '555 555 0123');
    await _tap(tester, find.widgetWithText(FilledButton, 'Send code'));
    expect(find.text('Enter the number with its country code, like +15551234567.'), findsOneWidget);
    expect(fake.sent('POST', _start), isEmpty);

    await tester.enterText(find.widgetWithText(TextField, 'Phone number'), '+1 (555) 555-0123');
    await _tap(tester, find.widgetWithText(FilledButton, 'Send code'));
    expect(_body(fake.sent('POST', _start).single), {'phoneE164': '+15555550123'});
    expect(find.text('EduOS sent a code to +15555550123.'), findsOneWidget);
    final codeField = tester.widget<TextField>(find.widgetWithText(TextField, 'Code from the text'));
    expect(codeField.keyboardType, TextInputType.number);
    expect(codeField.autofillHints, contains(AutofillHints.oneTimeCode));

    await tester.enterText(find.widgetWithText(TextField, 'Code from the text'), '000000');
    await _tap(tester, find.widgetWithText(FilledButton, 'Verify'));
    expect(find.text('That code didn\'t work. Check it, or send a new code.'), findsOneWidget);
    expect(_tile(tester, 'Text messages').onChanged, isNull);

    await tester.enterText(find.widgetWithText(TextField, 'Code from the text'), '123456');
    await _tap(tester, find.widgetWithText(FilledButton, 'Verify'));
    expect(_body(fake.sent('POST', _check).last), {'phoneE164': '+15555550123', 'code': '123456'});
    expect(find.text('Phone verified.'), findsOneWidget);
    expect(find.text('Verified: +15555550123'), findsOneWidget);

    await _tap(tester, _switch('Text messages'));
    expect(_body(fake.sent('PUT', _prefs).single), {'smsEnabled': true});
    expect(_tile(tester, 'Text messages').value, isTrue);
    expect(await app.queue.length, 0);
  });

  testWidgets('without texts set up, the screen says texts aren\'t available yet', (tester) async {
    final (fake, app) = await _pump(tester, 'teacher', const NotificationSettingsScreen(), {
      'GET $_prefs': (_) => _mine(email: true),
      'POST $_start': (_) => _refused(503, 'phone_verification_unavailable'),
    });
    await tester.enterText(find.widgetWithText(TextField, 'Phone number'), '+15555550123');
    await _tap(tester, find.widgetWithText(FilledButton, 'Send code'));
    expect(fake.sent('POST', _start), hasLength(1));
    expect(find.text('Texts aren\'t available yet.'), findsWidgets);
    expect(find.widgetWithText(FilledButton, 'Send code'), findsNothing);
    expect(_tile(tester, 'Email').value, isTrue, reason: 'email still works');
    expect(await app.queue.length, 0);
  });

  testWidgets('a principal sets school operations reminders; the first switch turns the rest on or off', (tester) async {
    Map<String, Object?> ops = {'in_app_enabled': true, 'due_soon_enabled': true, 'overdue_enabled': true, 'escalation_enabled': true};
    final (fake, _) = await _pump(tester, 'principal', const NotificationSettingsScreen(), {
      'GET $_prefs': (_) => _mine(),
      'GET $_ops': (_) => {'data': ops},
      'PUT $_ops': (r) {
        ops = obj(_body(r));
        return {'data': ops};
      },
    });
    expect(find.text('School operations reminders'), findsOneWidget);
    for (final label in ['Reminders in Alerts', 'Due soon', 'Overdue', 'Escalations']) {
      expect(_tile(tester, label).value, isTrue, reason: label);
    }
    await _tap(tester, _switch('Overdue'));
    expect(_body(fake.sent('PUT', _ops).single),
        {'in_app_enabled': true, 'due_soon_enabled': true, 'overdue_enabled': false, 'escalation_enabled': true});
    expect(_tile(tester, 'Overdue').value, isFalse);

    await _tap(tester, _switch('Reminders in Alerts'));
    expect(_body(fake.sent('PUT', _ops).last),
        {'in_app_enabled': false, 'due_soon_enabled': true, 'overdue_enabled': false, 'escalation_enabled': true});
    expect(_tile(tester, 'Due soon').onChanged, isNull);
    expect(_tile(tester, 'Escalations').onChanged, isNull);
    expect(find.text('Bus arrival notices'), findsNothing, reason: 'parents only');
    expect(fake.sent('GET', _bus), isEmpty);
  });

  testWidgets('a parent turns bus arrival notices off and gets no school operations reminders', (tester) async {
    var enabled = true;
    final (fake, _) = await _pump(tester, 'parent', const NotificationSettingsScreen(), {
      'GET $_prefs': (_) => _mine(),
      'GET $_bus': (_) => {'data': {'enabled': enabled}},
      'PUT $_bus': (r) {
        enabled = obj(_body(r))['enabled'] == true;
        return {'data': {'enabled': enabled}};
      },
    });
    expect(_tile(tester, 'Bus arrival notices').value, isTrue);
    await _tap(tester, _switch('Bus arrival notices'));
    expect(_body(fake.sent('PUT', _bus).single), {'enabled': false});
    expect(_tile(tester, 'Bus arrival notices').value, isFalse);
    expect(find.text('School operations reminders'), findsNothing);
    expect(fake.sent('GET', _ops), isEmpty);
  });

  for (final role in ['teacher', 'superintendent', 'it_admin']) {
    testWidgets('a $role gets no bus switch and no school operations reminders', (tester) async {
      final (fake, _) = await _pump(tester, role, const NotificationSettingsScreen(), {'GET $_prefs': (_) => _mine()});
      expect(find.text('Email and text messages'), findsOneWidget);
      expect(find.text('Bus arrival notices'), findsNothing);
      expect(find.text('School operations reminders'), findsNothing);
      expect(fake.sent('GET', _bus), isEmpty);
      expect(fake.sent('GET', _ops), isEmpty, reason: 'nobody sends $role a reminder');
    });
  }

  for (final (kind, me) in [
    ('homeschool_family', {'userId': 'u1', 'displayName': 'Maria Lopez', 'role': 'family_member', 'districtId': null, 'tenantKind': 'homeschool_family', 'familyRole': 'owner'}),
    ('private_school', {'userId': 'u1', 'displayName': 'Grace Hall', 'role': 'private_school_member', 'districtId': null, 'tenantKind': 'private_school', 'privateSchoolRole': 'guardian'}),
  ]) {
    testWidgets('a $kind session gets no district notification settings', (tester) async {
      final (fake, _) = await _pump(tester, 'parent', const AccountScreen(), {'GET /api/me': (_) => me}, tenantKind: kind);
      expect(find.widgetWithText(ListTile, 'Notifications'), findsNothing);
      Navigator.of(tester.element(find.byType(AccountScreen))).push(MaterialPageRoute<void>(builder: (_) => const NotificationSettingsScreen()));
      await tester.pumpAndSettle();
      expect(find.text('Notification settings belong to a school district account. This account has none to change.'), findsOneWidget);
      for (final path in [_prefs, _ops, _bus]) {
        expect(fake.sent('GET', path), isEmpty, reason: path);
      }
    });
  }
}
