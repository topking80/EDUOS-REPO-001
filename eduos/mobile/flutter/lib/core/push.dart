import 'dart:async';
import 'dart:math';

import 'api_client.dart';
import 'key_value_store.dart';

/// Where this phone's push token comes from (db/214 on the server).
///
/// The app is built without one: a token needs the publisher's Firebase
/// project (Android, FCM) and Apple push entitlement (iOS, APNs). Plug a
/// source into `AppController(push: ...)` in main.dart, for example one built
/// on firebase_messaging, and the app registers the phone after sign-in and
/// unregisters it at sign-out. A push only ever says "You have a new EduOS
/// notification"; the person reads it in the app.
abstract class PushTokenSource {
  /// 'ios' or 'android'.
  String get platform;

  /// The bundle id / package name, one of the server's PUSH_APP_IDS.
  String get appId;

  /// 'development' for APNs sandbox builds.
  String get environment => 'production';

  /// The token, after asking the person if the platform needs to; null if
  /// they said no or push isn't available.
  Future<String?> token();

  /// New tokens when Apple or Google rotate them.
  Stream<String> get tokenRefreshes;
}

/// Registers this install with the server, and unregisters it at sign-out.
/// The install id is random, made once and kept in secure storage.
class PushRegistrar {
  PushRegistrar(this._store, this._source);

  static const _installKey = 'eduos.push.install';
  final KeyValueStore _store;
  final PushTokenSource? _source;
  StreamSubscription<String>? _refreshes;

  bool get available => _source != null;

  Future<String> installId() async {
    final existing = await _store.read(_installKey);
    if (existing != null && RegExp(r'^[A-Za-z0-9._:-]{16,128}$').hasMatch(existing)) return existing;
    final rnd = Random.secure();
    final id = List.generate(32, (_) => rnd.nextInt(16).toRadixString(16)).join();
    await _store.write(_installKey, id);
    return id;
  }

  Future<bool> _send(ApiClient api, String token) async {
    final source = _source!;
    try {
      await api.put('/api/push/devices/${await installId()}', {
        'platform': source.platform,
        'token': token,
        'appId': source.appId,
        'environment': source.environment,
      });
      return true;
    } on ApiException {
      return false; // push is off on this server, or offline: the app works the same without it
    }
  }

  /// After sign-in. True if the server took it.
  Future<bool> register(ApiClient api) async {
    final source = _source;
    if (source == null) return false;
    final token = await source.token();
    if (token == null || token.isEmpty) return false;
    await _refreshes?.cancel();
    _refreshes = source.tokenRefreshes.listen((t) => unawaited(_send(api, t)));
    return _send(api, token);
  }

  /// Before sign-out, so this phone stops getting this person's notices.
  Future<void> unregister(ApiClient api) async {
    await _refreshes?.cancel();
    _refreshes = null;
    if (_source == null) return;
    try {
      await api.delete('/api/push/devices/${await installId()}');
    } on ApiException {
      // Offline: the server also stops when the account or membership ends.
    }
  }
}
