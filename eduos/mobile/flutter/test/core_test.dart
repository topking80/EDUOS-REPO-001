import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/api_client.dart';
import 'package:eduos_mobile_branding/core/auth_service.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/pkce.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

final server = Uri.parse('https://eduos.example.test');
Session session([String token = 'tok-1', String csrf = 'csrf-1']) =>
    Session(serverUrl: server, token: token, csrfToken: csrf, expiresAt: DateTime.now().add(const Duration(hours: 8)));
const runPath = '/api/transport/runs/11111111-2222-4333-8444-555555555555/checkins';

const owner = QueueOwner(server: 'https://eduos.example.test', userId: 'u-teacher', districtId: 'd1', role: 'teacher', schoolId: 's1');

void main() {
  group('PKCE', () {
    test('matches the RFC 7636 appendix B test vector', () {
      expect(Pkce.challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    });
    test('generates a 64-char URL-safe verifier and a 43-char challenge', () {
      final p = Pkce.generate();
      expect(p.verifier, matches(RegExp(r'^[A-Za-z0-9_-]{64}$')));
      expect(p.challenge, matches(RegExp(r'^[A-Za-z0-9_-]{43}$')));
      expect(Pkce.generate().verifier, isNot(p.verifier));
    });
  });

  group('Session store', () {
    test('round-trips, and drops expired or corrupt sessions', () async {
      final kv = MemoryKeyValueStore();
      final store = SessionStore(kv);
      await store.save(session());
      expect((await store.load())!.token, 'tok-1');
      await store.save(Session(serverUrl: server, token: 't', csrfToken: 'c', expiresAt: DateTime.now().subtract(const Duration(seconds: 1))));
      expect(await store.load(), isNull);
      expect(kv.values.containsKey('eduos.session'), isFalse);
      kv.values['eduos.session'] = '{not json';
      expect(await store.load(), isNull);
    });
  });

  group('Offline queue', () {
    test('only the web app\'s allowlist is queueable, and only POST', () {
      expect(OfflineQueue.isQueueable('POST', runPath), isTrue);
      expect(OfflineQueue.isQueueable('POST', '/api/attendance'), isTrue);
      expect(OfflineQueue.isQueueable('POST', '/api/safety/incidents/11111111-2222-4333-8444-555555555555/rollcall'), isTrue);
      expect(OfflineQueue.isQueueable('POST', '/api/safety/incidents/11111111-2222-4333-8444-555555555555/room-status'), isTrue);
      expect(OfflineQueue.isQueueable('GET', '/api/attendance'), isFalse);
      expect(OfflineQueue.isQueueable('POST', '/api/pickup/tags'), isFalse, reason: 'pick-up is online-only');
      expect(OfflineQueue.isQueueable('POST', '/api/attendance/x'), isFalse);
    });

    test('drops writes older than 24 hours and caps at 200', () async {
      var now = DateTime(2026, 11, 14, 8);
      final q = OfflineQueue(MemoryKeyValueStore(), clock: () => now);
      await q.enqueue(QueuedWrite(path: '/api/attendance', body: const {}, idempotencyKey: 'old', queuedAt: now, owner: owner));
      now = now.add(const Duration(hours: 24, seconds: 1));
      expect(await q.length, 0);
      for (var i = 0; i < OfflineQueue.maxEntries; i++) {
        await q.enqueue(QueuedWrite(path: '/api/attendance', body: {'studentId': 's$i'}, idempotencyKey: 'k$i', queuedAt: now, owner: owner));
      }
      await expectLater(q.enqueue(QueuedWrite(path: '/api/attendance', body: const {}, idempotencyKey: 'x', queuedAt: now, owner: owner)), throwsA(isA<OfflineQueueFullException>()));
      expect(() => q.enqueue(QueuedWrite(path: '/api/pickup/tags', body: const {}, idempotencyKey: 'y', queuedAt: now, owner: owner)), throwsArgumentError);
    });

    test('flush sends oldest first, stops at retryLater, removes rejected, keeps writes queued meanwhile', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      final at = DateTime.now();
      for (final k in ['a', 'b', 'c', 'd']) {
        await q.enqueue(QueuedWrite(path: '/api/attendance', body: {'k': k}, idempotencyKey: k, queuedAt: at, owner: owner));
      }
      final seen = <String>[];
      final r = await q.flush(owner, (w) async {
        seen.add(w.idempotencyKey);
        if (w.idempotencyKey == 'a') await q.enqueue(QueuedWrite(path: '/api/attendance', body: const {}, idempotencyKey: 'late', queuedAt: at, owner: owner));
        return switch (w.idempotencyKey) { 'a' => ReplayOutcome.done, 'b' => ReplayOutcome.rejected, _ => ReplayOutcome.retryLater };
      });
      expect(seen, ['a', 'b', 'c']);
      expect([r.sent, r.rejected, r.remaining], [1, 1, 3]);
      expect((await q.entries()).map((e) => e.idempotencyKey), ['c', 'd', 'late']);
    });
  });

  group('Offline queue speed', () {
    QueuedWrite mark(String key, String student, String status) => QueuedWrite(path: '/api/attendance',
        body: {'studentId': student, 'eventDate': '2026-11-16', 'status': status}, idempotencyKey: key, queuedAt: DateTime.now(), owner: owner);

    test('concurrent enqueues preserve both distinct marks in memory and storage', () async {
      final kv = MemoryKeyValueStore();
      final q = OfflineQueue(kv);
      await Future.wait([q.enqueue(mark('a', 'ada', 'present')), q.enqueue(mark('b', 'ben', 'absent'))]);
      for (final queue in [q, OfflineQueue(kv)]) {
        expect((await queue.entries()).map((e) => e.idempotencyKey), ['a', 'b']);
      }
    });

    test('enqueue during replay is durable and does not resurrect a sent mark', () async {
      final kv = _GatedWrites();
      final q = OfflineQueue(kv);
      await q.enqueue(mark('a', 'ada', 'present'));
      final sending = Completer<void>(), finishSend = Completer<void>();
      final replay = q.flush(owner, (w) async {
        if (w.idempotencyKey != 'a') return ReplayOutcome.retryLater;
        sending.complete();
        await finishSend.future;
        return ReplayOutcome.done;
      });
      await sending.future;
      kv.gateNextWrite = true;
      final enqueue = q.enqueue(mark('b', 'ben', 'absent'));
      await kv.writeStarted.future;
      finishSend.complete();
      // Give replay its opportunity to remove the acknowledged write before
      // the delayed keystore write finishes.
      await Future<void>.delayed(Duration.zero);
      kv.finishWrite.complete();
      await enqueue;
      final result = await replay;
      expect([result.sent, result.remaining], [1, 1]);
      for (final queue in [q, OfflineQueue(kv)]) {
        expect((await queue.entries()).map((e) => e.idempotencyKey), ['b']);
      }
    });

    test('clear waits for a pending keystore write and erases it durably', () async {
      final kv = _GatedWrites()..gateNextWrite = true;
      final q = OfflineQueue(kv);
      final enqueue = q.enqueue(mark('a', 'ada', 'present'));
      await kv.writeStarted.future;
      final clear = q.clear();
      await Future<void>.delayed(Duration.zero);
      kv.finishWrite.complete();
      await Future.wait([enqueue, clear]);
      expect(await q.length, 0);
      expect(await OfflineQueue(kv).length, 0);
      expect(kv.values.containsKey(OfflineQueue.storageKey), isFalse);
    });

    test('clear overlapping an active replay keeps the queue empty', () async {
      final kv = MemoryKeyValueStore();
      final q = OfflineQueue(kv);
      await q.enqueue(mark('a', 'ada', 'present'));
      await q.enqueue(mark('b', 'ada', 'absent'));
      final started = Completer<void>(), finish = Completer<void>();
      final seen = <String>[];
      final replay = q.flush(owner, (w) async {
        seen.add(w.idempotencyKey);
        if (!started.isCompleted) started.complete();
        await finish.future;
        return ReplayOutcome.done;
      });
      await started.future;
      await q.clear();
      finish.complete();
      await replay;
      expect(seen, ['a']);
      expect(await q.length, 0);
      expect(await OfflineQueue(kv).length, 0);
    });

    test('a repeated tap is kept once; a change and a change back are both kept', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      await q.enqueue(mark('1', 'ada', 'present'));
      await q.enqueue(mark('2', 'ada', 'present'));
      expect((await q.entries()).map((e) => e.idempotencyKey), ['1'], reason: 'the same mark twice in a row');
      await q.enqueue(mark('3', 'ada', 'absent'));
      await q.enqueue(mark('4', 'ada', 'present'));
      await q.enqueue(mark('5', 'ben', 'present'));
      expect((await q.entries()).map((e) => e.idempotencyKey), ['1', '3', '4', '5'], reason: 'present, absent, present must all reach the server');
    });

    test('different students go side by side; one student\'s marks stay in order', () async {
      final q = OfflineQueue(MemoryKeyValueStore(), concurrency: 3);
      for (final (k, s, st) in [('a1', 'ada', 'present'), ('a2', 'ada', 'absent'), ('b1', 'ben', 'present'), ('c1', 'cy', 'tardy'), ('d1', 'dee', 'present')]) {
        await q.enqueue(mark(k, s, st));
      }
      final rounds = <List<String>>[];
      var current = <String>[];
      var inFlight = 0, maxInFlight = 0;
      await q.flush(owner, (w) async {
        current.add(w.idempotencyKey);
        inFlight++;
        maxInFlight = inFlight > maxInFlight ? inFlight : maxInFlight;
        await Future<void>.delayed(const Duration(milliseconds: 5));
        inFlight--;
        if (inFlight == 0) {
          rounds.add(current);
          current = [];
        }
        return ReplayOutcome.done;
      });
      expect(maxInFlight, 3);
      expect(rounds.first, ['a1', 'b1', 'c1'], reason: "ada's second mark waits for her first");
      expect(rounds.expand((r) => r).toList().indexOf('a2'), greaterThan(rounds.expand((r) => r).toList().indexOf('a1')));
      expect(await q.length, 0);
    });

    test('a write that must wait holds back that student\'s later marks, not other students\'', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      for (final (k, s, st) in [('a1', 'ada', 'present'), ('a2', 'ada', 'absent'), ('b1', 'ben', 'present')]) {
        await q.enqueue(mark(k, s, st));
      }
      final seen = <String>[];
      final r = await q.flush(owner, (w) async {
        seen.add(w.idempotencyKey);
        return w.idempotencyKey == 'a1' ? ReplayOutcome.retryLater : ReplayOutcome.done;
      });
      expect(seen, ['a1', 'b1']);
      expect(r.sent, 1);
      expect((await q.entries()).map((e) => e.idempotencyKey), ['a1', 'a2']);
    });

    test('the keystore is read once', () async {
      var reads = 0;
      final kv = _CountingReads(() => reads++);
      final q = OfflineQueue(kv);
      for (var i = 0; i < 20; i++) {
        await q.enqueue(mark('k$i', 's$i', 'present'));
      }
      await q.flush(owner, (_) async => ReplayOutcome.done);
      expect(reads, 1);
    });
  });

  group('Offline queue identity', () {
    QueuedWrite w(String k, QueueOwner? who) => QueuedWrite(path: '/api/attendance', body: {'k': k}, idempotencyKey: k, queuedAt: DateTime.now(), owner: who);
    const other = QueueOwner(server: 'https://eduos.example.test', userId: 'u-other', districtId: 'd1', role: 'teacher', schoolId: 's1');

    test('a write is never queued without an owner', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      expect(() => q.enqueue(w('a', null)), throwsArgumentError);
    });

    test('owner survives storage, and the same identity matches exactly', () async {
      final kv = MemoryKeyValueStore();
      await OfflineQueue(kv).enqueue(w('a', owner));
      final back = (await OfflineQueue(kv).entries()).single.owner;
      expect(back, owner);
      for (final changed in [
        const QueueOwner(server: 'https://other.example.test', userId: 'u-teacher', districtId: 'd1', role: 'teacher', schoolId: 's1'),
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-teacher', districtId: 'd2', role: 'teacher', schoolId: 's1'),
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-teacher', districtId: 'd1', role: 'principal', schoolId: 's1'),
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-teacher', districtId: 'd1', role: 'teacher', schoolId: 's2'),
        other,
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'family_member', tenantKind: 'homeschool_family', contextId: 'family-a'),
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'family_member', tenantKind: 'homeschool_family', contextId: 'family-b'),
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'private_school_member', tenantKind: 'private_school', contextId: 'school-a'),
        const QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'private_school_member', tenantKind: 'private_school', contextId: 'school-b'),
      ]) {
        expect(changed == owner, isFalse, reason: changed.key);
      }
    });

    test('a district write queued before PARENT-08 (no tenantKind or contextId saved) still replays after the update', () async {
      final kv = MemoryKeyValueStore();
      const district = QueueOwner(server: 'https://eduos.example.test', userId: 'u-teacher', districtId: 'd1', role: 'teacher', schoolId: 's1');
      // Exactly the owner JSON the app saved before this change.
      final old = {'path': '/api/attendance', 'body': {'studentId': 'k1'}, 'idempotencyKey': 'before-update', 'queuedAt': DateTime.now().toUtc().toIso8601String(),
        'owner': {'server': 'https://eduos.example.test', 'userId': 'u-teacher', 'districtId': 'd1', 'role': 'teacher', 'schoolId': 's1'}};
      await kv.write(OfflineQueue.storageKey, jsonEncode([old]));
      final q = OfflineQueue(kv);
      expect(await q.lengthFor(district), 1);
      final sent = <String>[];
      await q.flush(district, (e) async { sent.add(e.idempotencyKey); return ReplayOutcome.done; });
      expect(sent, ['before-update']);
    });

    test('homeschool and private-school memberships have isolated persisted queue owners', () async {
      const familyA = QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'family_member', tenantKind: 'homeschool_family', contextId: 'family-a');
      const familyB = QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'family_member', tenantKind: 'homeschool_family', contextId: 'family-b');
      const schoolA = QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'private_school_member', tenantKind: 'private_school', contextId: 'school-a');
      const schoolB = QueueOwner(server: 'https://eduos.example.test', userId: 'u-parent', districtId: '', role: 'private_school_member', tenantKind: 'private_school', contextId: 'school-b');
      final q = OfflineQueue(MemoryKeyValueStore());
      await q.enqueue(w('family-a-write', familyA));
      await q.enqueue(w('family-b-write', familyB));
      await q.enqueue(w('school-a-write', schoolA));
      await q.enqueue(w('school-b-write', schoolB));
      final replayed = <String>[];
      final result = await q.flush(familyB, (entry) async { replayed.add(entry.idempotencyKey); return ReplayOutcome.done; });
      expect(replayed, ['family-b-write']);
      expect([result.sent, result.remaining, result.held], [1, 0, 3]);
      expect(await q.lengthFor(familyA), 1);
      expect(await q.lengthFor(schoolA), 1);
      expect(await q.lengthFor(schoolB), 1);
      final restored = (await q.entries()).map((entry) => entry.owner).toList();
      expect(restored, [familyA, schoolA, schoolB]);
    });

    test('flush sends only the current identity\'s writes and holds everyone else\'s', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      await q.enqueue(w('mine-1', owner));
      await q.enqueue(w('theirs', other));
      await q.enqueue(w('mine-2', owner));
      final sent = <String>[];
      final r = await q.flush(other, (x) async {
        sent.add(x.idempotencyKey);
        return ReplayOutcome.done;
      });
      expect(sent, ['theirs']);
      expect([r.sent, r.remaining, r.held], [1, 0, 2]);
      expect((await q.entries()).map((e) => e.idempotencyKey), ['mine-1', 'mine-2'], reason: 'the teacher\'s own work is kept for them');
      expect(await q.lengthFor(owner), 2);
      expect(await q.lengthFor(other), 0);
    });

    test('nothing is sent without a known identity, and older ownerless entries are never sent', () async {
      final kv = MemoryKeyValueStore();
      await kv.write(OfflineQueue.storageKey, jsonEncode([
        {'path': '/api/attendance', 'body': {}, 'idempotencyKey': 'legacy', 'queuedAt': DateTime.now().toUtc().toIso8601String()},
      ]));
      final q = OfflineQueue(kv);
      var calls = 0;
      expect((await q.flush(null, (_) async { calls++; return ReplayOutcome.done; })).held, 1);
      expect((await q.flush(owner, (_) async { calls++; return ReplayOutcome.done; })).held, 1);
      expect(calls, 0);
    });

    test('the API client stamps its identity on a queued write and replays only its own', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      var who = owner;
      var online = false;
      final sent = <String>[];
      final api = ApiClient(
        session: session,
        owner: () => who,
        queue: q,
        httpClient: MockClient((r) async {
          if (!online) throw http.ClientException('offline');
          sent.add(r.headers['idempotency-key']!);
          return http.Response('{"data":{}}', 201);
        }),
      );
      expect((await api.post('/api/attendance', const {'status': 'present'})).queued, isTrue);
      expect((await q.entries()).single.owner, owner);
      online = true;
      who = other; // a different teacher signs in on the same phone
      final r = await api.flushQueue();
      expect(sent, isEmpty);
      expect([r.remaining, r.held], [0, 1]);
      who = owner; // the original teacher signs back in
      expect((await api.flushQueue()).sent, 1);
      expect(sent, hasLength(1));
    });

    test('with no identity loaded, an offline write fails instead of being queued', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      final api = ApiClient(session: session, owner: () => null, queue: q, httpClient: MockClient((r) async => throw http.ClientException('offline')));
      await expectLater(api.post('/api/attendance', const {}), throwsA(isA<ApiException>()));
      expect(await q.length, 0);
    });
  });

  group('API client', () {
    test('sends the bearer token, never a cookie, and CSRF only on writes', () async {
      final seen = <http.Request>[];
      final api = ApiClient(
        session: session,
        owner: () => owner,
        queue: OfflineQueue(MemoryKeyValueStore()),
        httpClient: MockClient((r) async {
          seen.add(r);
          return http.Response('{"data":{"ok":true}}', 200);
        }),
      );
      await api.get('/api/me');
      await api.post('/api/comms/threads', {'subject': 's'});
      expect(seen[0].url.toString(), 'https://eduos.example.test/api/me');
      expect(seen[0].headers['authorization'], 'Bearer tok-1');
      expect(seen[0].headers.containsKey('x-csrf-token'), isFalse);
      expect(seen[0].headers.containsKey('cookie'), isFalse);
      expect(seen[1].headers['x-csrf-token'], 'csrf-1');
      expect(jsonDecode(seen[1].body), {'subject': 's'});
    });

    test('a stale CSRF token is refreshed once and the write retried', () async {
      var csrfCalls = 0;
      String? refreshed;
      final api = ApiClient(
        session: session,
        owner: () => owner,
        queue: OfflineQueue(MemoryKeyValueStore()),
        onCsrfRefreshed: (t) => refreshed = t,
        httpClient: MockClient((r) async {
          if (r.url.path == '/api/csrf') {
            csrfCalls++;
            return http.Response('{"csrfToken":"csrf-2"}', 200);
          }
          return r.headers['x-csrf-token'] == 'csrf-2'
              ? http.Response('{"data":{}}', 201)
              : http.Response('{"error":"csrf_validation_failed"}', 403);
        }),
      );
      final res = await api.post('/api/pickup/adults', const {});
      expect(res.queued, isFalse);
      expect(csrfCalls, 1);
      expect(refreshed, 'csrf-2');
    });

    test('401 reports the session as gone; other errors carry the server code', () async {
      var gone = 0;
      final api = ApiClient(
        session: session,
        owner: () => owner,
        queue: OfflineQueue(MemoryKeyValueStore()),
        onUnauthorized: () => gone++,
        httpClient: MockClient((r) async => r.url.path == '/api/me'
            ? http.Response('{"error":"invalid_session"}', 401)
            : http.Response('{"error":"adult_already_listed"}', 409)),
      );
      await expectLater(api.get('/api/me'), throwsA(isA<ApiException>().having((e) => e.status, 'status', 401)));
      expect(gone, 1);
      await expectLater(api.post('/api/pickup/adults', const {}), throwsA(isA<ApiException>().having((e) => e.error, 'error', 'adult_already_listed')));
    });

    test('an allowlisted write is queued when offline or the server is down, then replayed with the same key', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      var mode = 'offline';
      final sent = <http.Request>[];
      final api = ApiClient(
        session: session,
        owner: () => owner,
        queue: q,
        httpClient: MockClient((r) async {
          sent.add(r);
          if (mode == 'offline') throw const SocketException('no route');
          if (mode == 'down') return http.Response('bad gateway', 502);
          return http.Response('{"data":{"queued":true}}', 201);
        }),
      );
      final first = await api.post(runPath, {'studentId': 's1', 'event': 'boarded'});
      expect(first.queued, isTrue);
      mode = 'down';
      expect((await api.post(runPath, {'studentId': 's2', 'event': 'boarded'})).queued, isTrue);
      expect(await q.length, 2);
      // Non-allowlisted writes are never queued.
      mode = 'offline';
      await expectLater(api.post('/api/pickup/tags', const {}), throwsA(isA<ApiException>().having((e) => e.isOffline, 'offline', isTrue)));
      expect(await q.length, 2);

      final original = (await q.entries()).first;
      mode = 'online';
      sent.clear();
      final r = await api.flushQueue();
      expect([r.sent, r.remaining], [2, 0]);
      expect(sent.first.headers['idempotency-key'], original.idempotencyKey);
      expect(sent.first.headers['x-eduos-queued-at'], original.queuedAt.toUtc().toIso8601String());
      expect(sent.first.headers['idempotency-key'], matches(RegExp(r'^[0-9a-f]{32}$')));
      expect(jsonDecode(sent.first.body), {'studentId': 's1', 'event': 'boarded'});
    });

    test('replays refused by the server are dropped; busy or signed-out replays wait', () async {
      final q = OfflineQueue(MemoryKeyValueStore());
      for (final k in ['a', 'b']) {
        await q.enqueue(QueuedWrite(path: runPath, body: {'k': k}, idempotencyKey: k, queuedAt: DateTime.now(), owner: owner));
      }
      var status = 409;
      final api = ApiClient(session: session, owner: () => owner, queue: q, httpClient: MockClient((r) async => http.Response('{"error":"queued_write_too_old"}', status)));
      expect((await api.flushQueue()).rejected, 2);
      await q.enqueue(QueuedWrite(path: runPath, body: const {}, idempotencyKey: 'c', queuedAt: DateTime.now(), owner: owner));
      for (status in [401, 429, 503]) {
        expect((await api.flushQueue()).remaining, 1, reason: '$status keeps the write');
      }
    });
  });

  group('Auth service', () {
    test('builds the native login URL the server expects', () {
      final p = Pkce.generate();
      final u = AuthService.loginUrl(server, p);
      expect(u.path, '/auth/login');
      expect(u.queryParameters, {'next': 'native', 'app_challenge': p.challenge, 'app_challenge_method': 'S256', 'app_redirect': nativeRedirectUri});
    });

    test('redeems the code with the verifier and returns a session', () async {
      final pkce = Pkce.generate();
      late Map<String, dynamic> redeemed;
      final auth = AuthService(
        authenticate: ({required url, required callbackUrlScheme}) async {
          expect(callbackUrlScheme, 'org.eduos.app');
          expect(Uri.parse(url).queryParameters['app_challenge'], pkce.challenge);
          return 'org.eduos.app:/oauth2redirect?code=handoff-123';
        },
        httpClient: MockClient((r) async {
          expect(r.url.toString(), 'https://eduos.example.test/auth/native/token');
          redeemed = jsonDecode(r.body) as Map<String, dynamic>;
          return http.Response(jsonEncode({'tokenType': 'Bearer', 'sessionToken': 'S', 'csrfToken': 'C', 'expiresAt': '2030-01-01T00:00:00Z', 'role': 'parent'}), 200);
        }),
      );
      final s = await auth.signIn(server, pkce: pkce);
      expect(redeemed, {'code': 'handoff-123', 'code_verifier': pkce.verifier});
      expect([s.token, s.csrfToken, s.serverUrl], ['S', 'C', server]);
    });

    test('explains failures and recognises cancellation', () async {
      Future<SignInException> fail(AuthService a) async {
        try {
          await a.signIn(server);
        } on SignInException catch (e) {
          return e;
        }
        throw StateError('expected failure');
      }

      final cancelled = await fail(AuthService(authenticate: ({required url, required callbackUrlScheme}) async => throw PlatformException(code: 'CANCELED')));
      expect(cancelled.cancelled, isTrue);
      final noCode = await fail(AuthService(authenticate: ({required url, required callbackUrlScheme}) async => 'org.eduos.app:/oauth2redirect'));
      expect(noCode.message, contains('sign-in code'));
      final expired = await fail(AuthService(
        authenticate: ({required url, required callbackUrlScheme}) async => 'org.eduos.app:/oauth2redirect?code=x',
        httpClient: MockClient((_) async => http.Response('{"error":"invalid_grant"}', 400)),
      ));
      expect(expired.message, contains('expired'));
    });
  });

  group('Server address', () {
    test('defaults to https, keeps only scheme, host and port', () {
      expect(AppController.parseServerUrl('eduos.district.org').toString(), 'https://eduos.district.org');
      expect(AppController.parseServerUrl(' https://eduos.district.org/app/#/x ').toString(), 'https://eduos.district.org');
      expect(AppController.parseServerUrl('https://eduos.district.org:8443').toString(), 'https://eduos.district.org:8443');
    });
    test('refuses plain http to real hosts and nonsense', () {
      expect(() => AppController.parseServerUrl('http://eduos.district.org'), throwsFormatException);
      expect(() => AppController.parseServerUrl(''), throwsFormatException);
      expect(() => AppController.parseServerUrl('ftp://x.org'), throwsFormatException);
    });
  });
}

class _CountingReads extends MemoryKeyValueStore {
  _CountingReads(this.onRead);
  final void Function() onRead;
  @override
  Future<String?> read(String key) {
    onRead();
    return super.read(key);
  }
}

class _GatedWrites extends MemoryKeyValueStore {
  bool gateNextWrite = false;
  final writeStarted = Completer<void>();
  final finishWrite = Completer<void>();

  @override
  Future<void> write(String key, String value) async {
    if (gateNextWrite) {
      gateNextWrite = false;
      writeStarted.complete();
      await finishWrite.future;
    }
    await super.write(key, value);
  }
}
