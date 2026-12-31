import 'dart:async';
import 'dart:convert';
import 'dart:io' show SocketException;
import 'dart:isolate';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'offline_queue.dart';
import 'session.dart';

class ApiException implements Exception {
  const ApiException(this.status, [this.error, this.body]);

  /// HTTP status; 0 when the server couldn't be reached.
  final int status;

  /// The server's machine-readable error code ({"error": "..."}), if any.
  final String? error;

  /// The whole JSON error answer, for the few errors that carry more than a
  /// code (TEACH-02's may_mention_students lists the matching words, a
  /// TEACH-03 edit_conflict carries the current draft). Left out of
  /// [toString], so logs never hold what it says.
  final Map<String, Object?>? body;

  bool get isUnauthorized => status == 401;
  bool get isOffline => status == 0;

  @override
  String toString() => 'ApiException($status${error == null ? '' : ', $error'})';
}

/// Result of a write: either the server's JSON, or "kept on this phone".
class WriteResult {
  const WriteResult(this.json, {this.queued = false});
  final Map<String, Object?>? json;
  final bool queued;
  Object? get data => json?['data'];
}

/// EduOS API client for the native app. Authenticates with the session token
/// as "Authorization: Bearer" (never a cookie), sends the session's CSRF token
/// on every write exactly like the web app, and routes the small offline
/// allowlist through [OfflineQueue] when the network or server is down.
class ApiClient {
  ApiClient({
    required Session Function() session,
    required this.queue,
    QueueOwner? Function()? owner,
    http.Client? httpClient,
    this.onUnauthorized,
    this.onCsrfRefreshed,
    this.timeout = const Duration(seconds: 20),
    Random? random,
    DateTime Function()? clock,
  })  : _session = session,
        _owner = owner ?? (() => null),
        _http = httpClient ?? http.Client(),
        _random = random ?? Random.secure(),
        _clock = clock ?? DateTime.now;

  final Session Function() _session;

  /// The identity offline writes are saved under and may be replayed by.
  final QueueOwner? Function() _owner;
  final http.Client _http;
  final OfflineQueue queue;
  final Duration timeout;
  final Random _random;
  final DateTime Function() _clock;

  /// Called when the server says the session is gone (expired, revoked, idle).
  final void Function()? onUnauthorized;

  /// Called with a fresh CSRF token after the server rejected a stale one.
  final void Function(String csrfToken)? onCsrfRefreshed;

  Uri _uri(String path) => _session().serverUrl.resolve(path);

  /// The server's own address for a path it handed back, such as an invitation link.
  Uri link(String path) => _uri(path);

  Map<String, String> _headers({bool write = false, String? csrf}) {
    final s = _session();
    return {
      'accept': 'application/json',
      'authorization': 'Bearer ${s.token}',
      if (write) 'content-type': 'application/json',
      if (write) 'x-csrf-token': csrf ?? s.csrfToken,
    };
  }

  /// GETs on the wire right now, by path. Two screens (or a screen and the
  /// status poll) asking for the same thing at once share one request.
  final Map<String, Future<Map<String, Object?>>> _inflight = {};

  Future<Map<String, Object?>> get(String path) {
    final pending = _inflight[path];
    if (pending != null) return pending;
    final request = () async {
      final res = await _send(() => _http.get(_uri(path), headers: _headers()));
      return _decodeAsync(res);
    }();
    _inflight[path] = request;
    request.whenComplete(() => _inflight.remove(path)).ignore();
    return request;
  }

  /// Responses at least this big are parsed off the UI thread, so a large
  /// roster or gradebook doesn't drop frames while it's decoded.
  static const backgroundDecodeBytes = 48 * 1024;

  Future<Map<String, Object?>> _decodeAsync(http.Response res) async {
    if (res.statusCode < 200 || res.statusCode >= 300 || res.bodyBytes.length < backgroundDecodeBytes) return _decode(res);
    final bytes = res.bodyBytes;
    final json = await Isolate.run(() => jsonDecode(utf8.decode(bytes)));
    return json is Map<String, Object?> ? json : {'data': json};
  }

  /// POST. Allowlisted writes are queued instead of failing when offline.
  /// [idempotencyKey] lets a screen send the same entry again after a lost reply.
  Future<WriteResult> post(String path, [Map<String, Object?> body = const {}, String? idempotencyKey]) async {
    if (!OfflineQueue.isQueueable('POST', path)) {
      return WriteResult(await _writeJson('POST', path, body, idempotencyKey));
    }
    final owner = _owner();
    final write = QueuedWrite(path: path, body: body, idempotencyKey: newIdempotencyKey(), queuedAt: _clock(), owner: owner);
    try {
      final res = await _sendRaw(() => _http.post(_uri(path), headers: _replayHeaders(write), body: jsonEncode(body)));
      if (const {502, 503, 504}.contains(res.statusCode) && owner != null) {
        await queue.enqueue(write);
        return const WriteResult(null, queued: true);
      }
      return WriteResult(_decode(res));
    } on ApiException catch (e) {
      // Without a known identity there's no one to replay it as: fail instead.
      if (!e.isOffline || owner == null) rethrow;
      await queue.enqueue(write);
      return const WriteResult(null, queued: true);
    }
  }

  /// PUT (never queued: quiz answers must reach the server while the attempt is open).
  Future<Map<String, Object?>> put(String path, [Map<String, Object?> body = const {}]) => _writeJson('PUT', path, body);

  /// PATCH (never queued).
  Future<Map<String, Object?>> patch(String path, [Map<String, Object?> body = const {}]) => _writeJson('PATCH', path, body);

  /// DELETE (never queued).
  Future<Map<String, Object?>> delete(String path) => _writeJson('DELETE', path, const {});

  /// Authorized GET that does not follow a redirect: returns where the server
  /// points (e.g. a short-lived signed photo URL), resolved against the server.
  /// The session token is only ever sent to the EduOS server, never to the
  /// storage host the redirect names. Null when the server answers without one.
  Future<Uri?> location(String path) async {
    final res = await _send(() async {
      final req = http.Request('GET', _uri(path))
        ..followRedirects = false
        ..headers.addAll(_headers());
      return http.Response.fromStream(await _http.send(req));
    });
    if (res.statusCode >= 300 && res.statusCode < 400) {
      final to = res.headers['location'];
      return to == null ? null : _uri(to);
    }
    if (res.statusCode < 200 || res.statusCode >= 300) throw ApiException(res.statusCode, _errorCode(res));
    return null;
  }

  /// CS-02: fetches a one-time Class Share link. The link is the key, so no
  /// session token is sent with it. Refuses anything bigger than [maxBytes].
  Future<Uint8List> download(String path, {required int maxBytes}) async {
    final res = await _sendRaw(() => _http.get(_uri(path), headers: const {'accept': '*/*'}));
    if (res.statusCode < 200 || res.statusCode >= 300) throw ApiException(res.statusCode, _errorCode(res));
    if (res.bodyBytes.length > maxBytes) throw const ApiException(502, 'file_too_large');
    return res.bodyBytes;
  }

  /// Sends queued writes now (call when the app resumes or the network returns).
  /// Only the current identity's writes are sent; anyone else's stay put.
  Future<FlushResult> flushQueue() => queue.flush(_owner(), (write) async {
        try {
          final res = await _sendRaw(() => _http.post(_uri(write.path), headers: _replayHeaders(write), body: jsonEncode(write.body)));
          final code = res.statusCode;
          if (code >= 200 && code < 300) return ReplayOutcome.done;
          if (code == 401) {
            onUnauthorized?.call();
            return ReplayOutcome.retryLater;
          }
          if (code == 403 && _errorCode(res) == 'csrf_validation_failed') {
            await refreshCsrf();
            return ReplayOutcome.retryLater;
          }
          if (code == 429 || code >= 500) return ReplayOutcome.retryLater;
          return ReplayOutcome.rejected; // e.g. 409 queued_write_too_old, 400, 403, 404
        } on ApiException {
          return ReplayOutcome.retryLater;
        }
      });

  Future<String> refreshCsrf() async {
    final json = await get('/api/csrf');
    final token = json['csrfToken'];
    if (token is! String) throw const ApiException(500, 'invalid_csrf_response');
    onCsrfRefreshed?.call(token);
    return token;
  }

  Future<Map<String, Object?>> _writeJson(String method, String path, Map<String, Object?> body, [String? key]) async {
    Future<http.Response> send(String csrf) => switch (method) {
          'PUT' => _http.put(_uri(path), headers: _headers(write: true, csrf: csrf), body: jsonEncode(body)),
          'PATCH' => _http.patch(_uri(path), headers: _headers(write: true, csrf: csrf), body: jsonEncode(body)),
          'DELETE' => _http.delete(_uri(path), headers: _headers(write: true, csrf: csrf)),
          _ => _http.post(_uri(path), headers: {..._headers(write: true, csrf: csrf), if (key != null) 'idempotency-key': key}, body: jsonEncode(body)),
        };
    var res = await _send(() => send(_session().csrfToken));
    if (res.statusCode == 403 && _errorCode(res) == 'csrf_validation_failed') {
      final fresh = await refreshCsrf();
      res = await _send(() => send(fresh));
    }
    return _decode(res);
  }

  Map<String, String> _replayHeaders(QueuedWrite write) => {
        ..._headers(write: true),
        'idempotency-key': write.idempotencyKey,
        'x-eduos-queued-at': write.queuedAt.toUtc().toIso8601String(),
      };

  String newIdempotencyKey() => List.generate(16, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();

  /// Keys for writes that haven't been answered yet, so sending the same entry
  /// again can't count it twice. Held here so leaving a screen doesn't drop them.
  final _unanswered = <String, String>{};
  String keyFor(String path, Object body) => _unanswered['$path ${jsonEncode(body)}'] ??= newIdempotencyKey();
  void answered(String path, Object body) => _unanswered.remove('$path ${jsonEncode(body)}');
  void forget(String path) => _unanswered.removeWhere((k, _) => k.startsWith('$path '));

  Future<http.Response> _sendRaw(Future<http.Response> Function() request) async {
    try {
      return await request().timeout(timeout);
    } on SocketException {
      throw const ApiException(0, 'offline');
    } on TimeoutException {
      throw const ApiException(0, 'timeout');
    } on http.ClientException {
      throw const ApiException(0, 'offline');
    }
  }

  Future<http.Response> _send(Future<http.Response> Function() request) async {
    final res = await _sendRaw(request);
    if (res.statusCode == 401) {
      onUnauthorized?.call();
      throw ApiException(401, _errorCode(res));
    }
    return res;
  }

  Map<String, Object?> _decode(http.Response res) {
    if (res.statusCode == 401) {
      onUnauthorized?.call();
      throw ApiException(401, _errorCode(res));
    }
    if (res.statusCode < 200 || res.statusCode >= 300) throw ApiException(res.statusCode, _errorCode(res), _errorBody(res));
    if (res.body.isEmpty) return const {};
    final json = jsonDecode(utf8.decode(res.bodyBytes));
    return json is Map<String, Object?> ? json : {'data': json};
  }

  Map<String, Object?>? _errorBody(http.Response res) {
    try {
      final json = jsonDecode(res.body);
      return json is Map<String, Object?> ? json : null;
    } on FormatException {
      return null;
    }
  }

  String? _errorCode(http.Response res) {
    try {
      final json = jsonDecode(res.body);
      return json is Map && json['error'] is String ? json['error'] as String : null;
    } on FormatException {
      return null;
    }
  }

  void close() => _http.close();
}
