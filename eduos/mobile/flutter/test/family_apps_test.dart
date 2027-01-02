// APP-02: a parent opens the school apps on the phone, as from the web's Children view.
import 'dart:async';

import 'package:eduos_mobile_branding/ui/screens/principal_apps_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch;

void main() {
  Map<String, Handler> api() => {
        'GET /api/home': (_) => {'data': {'children': [
              {'id': 'k1', 'display_name': 'Ava Lopez'},
            ]}},
        'GET /api/my/apps': (_) => {'data': [
              {'id': 'a2', 'name': 'Reader', 'category': 'Reading', 'integrationType': 'lti13'},
              {'id': 'a3', 'name': 'Typing', 'category': 'Skills', 'integrationType': 'link'},
            ]},
        'POST /api/apps/a3/launch': (_) => {'data': {'url': 'https://typing.example.test/start', 'integrationType': 'link'}},
      };

  List<Uri> stubOpener() {
    final opened = <Uri>[];
    final before = PrincipalAppsScreen.opener;
    PrincipalAppsScreen.opener = (u) async {
      opened.add(u);
      return true;
    };
    addTearDown(() => PrincipalAppsScreen.opener = before);
    return opened;
  }

  Future<void> tapIt(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  testWidgets('a link app opens from the children screen; an LTI tool is left to the web', (tester) async {
    final opened = stubOpener();
    final fake = FakeServer(api(), role: 'parent');
    await launch(tester, fake);
    expect(find.text('Your apps'), findsOneWidget);
    expect(find.bySemanticsLabel('Open Reader on the web'), findsOneWidget);
    await tapIt(tester, find.bySemanticsLabel('Open Typing'));
    expect(opened, [Uri.parse('https://typing.example.test/start')]);
    expect(fake.sent('POST', '/api/apps/a3/launch'), hasLength(1));
    expect(fake.sent('POST', '/api/apps/a2/launch'), isEmpty);
  });

  testWidgets('no apps, or a list that fails to load, leaves the card out and keeps the children', (tester) async {
    for (final Handler apps in [
      (_) => {'data': []},
      (_) => http.Response('{"error":"forbidden"}', 403),
    ]) {
      final routes = api()..['GET /api/my/apps'] = apps;
      final fake = FakeServer(routes, role: 'parent');
      await tester.pumpWidget(const SizedBox());
      await launch(tester, fake);
      expect(fake.sent('GET', '/api/my/apps'), hasLength(1));
      expect(find.text('Your apps'), findsNothing);
      expect(find.textContaining('Ava'), findsWidgets);
    }
  });

  testWidgets('an app whose launch answers after the card is gone still opens', (tester) async {
    final opened = stubOpener();
    final reply = Completer<Object?>();
    final routes = api()..['POST /api/apps/a3/launch'] = (_) => reply.future;
    await launch(tester, FakeServer(routes, role: 'parent'));
    await tapIt(tester, find.bySemanticsLabel('Open Typing'));
    await tester.pumpWidget(const SizedBox()); // a reload or a tab change removes the card
    reply.complete({'data': {'url': 'https://typing.example.test/start'}});
    await tester.pumpAndSettle();
    expect(opened, [Uri.parse('https://typing.example.test/start')]);
  });

  testWidgets('a refused launch says why, and an address that is not a web page is not opened', (tester) async {
    final opened = stubOpener();
    final routes = api()..['POST /api/apps/a3/launch'] = (_) => http.Response('{"error":"no_seats_available"}', 409);
    await launch(tester, FakeServer(routes, role: 'parent'));
    await tapIt(tester, find.bySemanticsLabel('Open Typing'));
    expect(find.text('All seats for this tool are in use.'), findsOneWidget);

    routes['POST /api/apps/a3/launch'] = (_) => {'data': {'url': 'javascript:alert(1)', 'integrationType': 'link'}};
    await tester.pumpWidget(const SizedBox());
    await launch(tester, FakeServer(routes, role: 'parent'));
    await tapIt(tester, find.bySemanticsLabel('Open Typing'));
    expect(find.text('Couldn\'t open it.'), findsOneWidget);
    expect(opened, isEmpty);
  });
}
