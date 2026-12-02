import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/push.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

// Push (db/214): the phone registers after sign-in, re-registers when its
// token rotates, and unregisters before sign-out. Without a token source the
// app sends nothing.
final server = Uri.parse('https://eduos.example.test');

class FakeSource extends PushTokenSource {
  FakeSource(this._token);
  final String? _token;
  int tokenRequests = 0;
  final refreshes = StreamController<String>.broadcast();
  @override
  String get platform => 'android';
  @override
  String get appId => 'org.eduos.app';
  @override
  Future<String?> token() async { tokenRequests++; return _token; }
  @override
  Stream<String> get tokenRefreshes => refreshes.stream;
}

Future<(AppController, List<http.Request>)> signedIn(PushTokenSource? push, {bool pushEnabled = true}) async {
  final requests = <http.Request>[];
  final client = MockClient((r) async {
    requests.add(r);
    final path = r.url.path;
    if (path == '/api/push/devices' && r.method == 'GET') return http.Response(jsonEncode({'data': {'enabled': pushEnabled, 'devices': []}}), 200);
    if (path == '/api/me') return http.Response(jsonEncode({'userId': 'u1', 'displayName': 'Parent A', 'role': 'parent', 'districtId': 'd1', 'schoolId': 's1'}), 200);
    if (path.startsWith('/api/push/devices/')) return http.Response(jsonEncode({'data': {'registered': true, 'enabled': true}}), 200);
    return http.Response('{"data":{}}', 200);
  });
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: () => client, safetyPollInterval: null, push: push);
  await app.start();
  await Future<void>.delayed(const Duration(milliseconds: 10));
  return (app, requests);
}

List<http.Request> pushCalls(List<http.Request> rs, String method) => rs.where((r) => r.method == method && r.url.path.startsWith('/api/push/devices/')).toList();

void main() {
  test('registers after sign-in, again when the token rotates, and unregisters before sign-out', () async {
    final source = FakeSource('fcm-token-000000000000000001');
    final (app, requests) = await signedIn(source);
    final put = pushCalls(requests, 'PUT');
    expect(put, hasLength(1));
    expect(jsonDecode(put.single.body), {'platform': 'android', 'token': 'fcm-token-000000000000000001', 'appId': 'org.eduos.app', 'environment': 'production'});
    final install = put.single.url.pathSegments.last;
    expect(install, matches(RegExp(r'^[0-9a-f]{32}$')));

    source.refreshes.add('fcm-token-000000000000000002');
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(pushCalls(requests, 'PUT').map((r) => jsonDecode(r.body)['token']), ['fcm-token-000000000000000001', 'fcm-token-000000000000000002']);
    expect(pushCalls(requests, 'PUT').map((r) => r.url.pathSegments.last).toSet(), {install}, reason: 'the same install id');

    await app.signOut();
    final del = pushCalls(requests, 'DELETE');
    expect(del.map((r) => r.url.pathSegments.last), [install]);
    final logout = requests.indexWhere((r) => r.url.path == '/auth/logout');
    expect(requests.indexOf(del.single), lessThan(logout), reason: 'unregistered while still signed in');
    app.dispose();
  });

  test('server push-off mode is checked before asking for a device token', () async {
    final (app, requests) = await signedIn(FakeSource('fcm-token-000000000000000001'), pushEnabled: false);
    expect(pushCalls(requests, 'PUT'), isEmpty);
    await app.signOut();
    app.dispose();
  });

  test('no token source, or the person said no: nothing is sent', () async {
    final (app1, r1) = await signedIn(null);
    expect(pushCalls(r1, 'PUT'), isEmpty);
    await app1.signOut();
    expect(pushCalls(r1, 'DELETE'), isEmpty);
    app1.dispose();
    final (app2, r2) = await signedIn(FakeSource(null));
    expect(pushCalls(r2, 'PUT'), isEmpty);
    app2.dispose();
  });
}
