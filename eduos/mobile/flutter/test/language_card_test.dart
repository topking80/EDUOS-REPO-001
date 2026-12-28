import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, launch;

const _me = {'userId': 'u-p', 'displayName': 'Pat Parent', 'role': 'parent', 'districtId': 'd1'};
const _english = {'tag': 'en', 'name': 'English', 'nativeName': 'English'};
const _spanish = {'tag': 'es', 'name': 'Spanish', 'nativeName': 'Español'};

FakeServer _server(List<Map<String, String>> languages) => FakeServer({
  'GET /api/me': (_) => _me,
  'GET /api/memberships': (_) => {'data': []},
  'GET /api/languages': (_) => http.Response.bytes(utf8.encode(jsonEncode({'data': {'base': 'en', 'languages': languages}})), 200,
      headers: {'content-type': 'application/json; charset=utf-8'}),
  'GET /api/me/language': (_) => {'data': {'language': 'en'}},
}, role: 'parent');

Future<void> _account(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('the language card stays hidden while English is the only one', (tester) async {
    await launch(tester, _server([_english]));
    await _account(tester);
    expect(find.text('Pat Parent'), findsOneWidget);
    expect(find.text('Show EduOS in'), findsNothing);
  });

  testWidgets('a parent picks a language and a refusal says so', (tester) async {
    tester.view.physicalSize = const Size(800, 4000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = _server([_english, _spanish]);
    var refused = true;
    fake.routes['PUT /api/me/language'] = (_) => refused
        ? http.Response('{"error":"language_not_offered"}', 400)
        : {'data': {'language': 'es'}};
    await launch(tester, fake);
    await _account(tester);
    await tester.tap(find.text('Español'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save language'));
    await tester.pumpAndSettle();
    expect(find.text("Couldn't save your language."), findsOneWidget);
    refused = false;
    await tester.tap(find.text('Save language'));
    await tester.pumpAndSettle();
    expect(fake.requests.where((r) => r.method == 'PUT').map((r) => r.body), List.filled(2, '{"language":"es"}'));
  });
}
