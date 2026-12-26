import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:geolocator_platform_interface/geolocator_platform_interface.dart';

import 'api_client.dart';
import 'format.dart';

// TRN-GPS slice 2 (owner's answers, 24 December 2026): while the assigned
// driver's own run is open and the run screen is on screen, the phone sends
// the bus's position. Foreground only; never a rider's location; never queued.

/// The phone's location service; tests swap in a fake.
abstract class BusLocationSource {
  Future<LocationPermission> checkPermission();
  Future<LocationPermission> requestPermission();
  Future<LocationAccuracyStatus> accuracy();
  Stream<Position> positions();
}

/// Baseflow's geolocator (its Android and Apple parts). Plain [LocationSettings]
/// only: no Android foreground-service notification, no Apple background updates.
class PhoneBusLocationSource implements BusLocationSource {
  const PhoneBusLocationSource();

  GeolocatorPlatform get _geo => GeolocatorPlatform.instance;

  @override
  Future<LocationPermission> checkPermission() => _geo.checkPermission();

  @override
  Future<LocationPermission> requestPermission() => _geo.requestPermission();

  @override
  Future<LocationAccuracyStatus> accuracy() => _geo.getLocationAccuracy();

  @override
  Stream<Position> positions() => _geo.getPositionStream(locationSettings: const LocationSettings());
}

const busLocationMinGap = Duration(seconds: 15);
const busLocationMinMoveM = 25.0;
const busLocationMaxAccuracyM = 100.0;
/// Used only when the server sends no sharingEndsAt (a server older than db/404).
const busLocationMaxSharing = Duration(hours: 3);

const busLocationExplanation = 'While your run is open, EduOS sends this bus\'s location so families get the arrival '
    'notices you set. It stops when you finish the run.';
const busLocationOff = 'Location is off: arrival notices won\'t be sent for this run.';
const busLocationOffInSettings = '$busLocationOff Allow location for EduOS in the phone\'s settings.';
const busLocationPreciseOff = 'Location is off: arrival notices need precise location, so none will be sent for this run.';
const busLocationNoSignal = 'Location paused: no signal.';
const busLocationServiceOff = 'Location paused: location is turned off on this phone.';
const busLocationLocked = 'Location paused: the phone was locked.';
const busLocationScreenLeft = 'Location paused: the run screen isn\'t open.';
const busLocationStopped = 'Sharing stopped. Arrival notices won\'t be sent until you resume.';
const busLocationRefused = 'Sharing stopped: EduOS no longer accepts this bus\'s location for this run.';
const busLocationTimeUp = 'Sharing stopped after 3 hours. Tap Finish run when the run is over.';
const busLocationSubstitute = 'Location sharing is off for substitute runs.';
const busLocationSubstituteUnknown = 'Location sharing is off until substitute coverage is checked.';

/// What to post for [fix], or null to drop it: accuracy unknown or worse than
/// 100 m, under 15 s since the last post, or under 25 m from the last position
/// sent. Coordinates are rounded to 4 decimals (about 11 m), accuracy to whole
/// metres; heading and speed are left out when the phone doesn't know them.
Map<String, Object?>? busLocationBody(Position fix, {required DateTime now, DateTime? lastPostAt, ({double lat, double lng})? lastSent}) {
  if (!fix.latitude.isFinite || !fix.longitude.isFinite) return null;
  if (!fix.hasAccuracy || !(fix.accuracy >= 0 && fix.accuracy <= busLocationMaxAccuracyM)) return null;
  if (lastPostAt != null && now.difference(lastPostAt) < busLocationMinGap) return null;
  final lat = _round4(fix.latitude), lng = _round4(fix.longitude);
  if (lastSent != null && GeolocatorPlatform.instance.distanceBetween(lastSent.lat, lastSent.lng, lat, lng) < busLocationMinMoveM) {
    return null;
  }
  return {
    'lat': lat,
    'lng': lng,
    'accuracyM': fix.accuracy.round(),
    if (fix.hasHeading && fix.heading >= 0 && fix.heading < 360) 'headingDeg': fix.heading,
    if (fix.hasSpeed && fix.speed >= 0 && fix.speed <= 100) 'speedMps': fix.speed,
  };
}

double _round4(double v) => (v * 10000).round() / 10000;

enum BusShare {
  /// No open run of the driver's on this screen.
  idle,

  /// Sending (or waiting for the next good fix).
  sharing,

  /// Will resume on its own: no signal, phone locked or screen left.
  paused,

  /// Permission declined, approximate only, or location turned off: the driver
  /// can try again with Resume, and it is tried again when the app comes back.
  off,

  /// Stopped for this run: by the driver (Resume restarts), a server refusal, 3 hours, or a substitute run.
  stopped,
}

/// When sharing first started for each run on this phone, for the 3-hour stop when the server sends no end.
// shortcut: kept in memory, so restarting the app mid-run starts the fallback 3 hours again; the server's cap (#1045) still holds.
final Map<String, DateTime> _sharingSince = {};

const _screen = MethodChannel('eduos/screen');

/// Server answers that mean this run takes no more positions from this phone.
const _refusals = {'run_not_in_progress', 'not_your_run', 'run_not_found', 'app_session_required'};

/// Shares the bus position for the driver's open run while the run screen is
/// on screen, and keeps the screen awake only while it does.
class BusLocationSharing extends ChangeNotifier with WidgetsBindingObserver {
  BusLocationSharing({required this.send, required this.explain, BusLocationSource? source, DateTime Function()? clock})
      : _source = source ?? const PhoneBusLocationSource(),
        _clock = clock ?? DateTime.now {
    final s = WidgetsBinding.instance.lifecycleState;
    _inFront = s != AppLifecycleState.hidden && s != AppLifecycleState.paused && s != AppLifecycleState.detached;
    WidgetsBinding.instance.addObserver(this);
  }

  /// Posts one position (never through the offline queue).
  final Future<Object?> Function(String path, Map<String, Object?> body) send;

  /// Shows the one-sentence explanation before the system permission prompt.
  final Future<void> Function() explain;

  final BusLocationSource _source;
  final DateTime Function() _clock;

  BusShare mode = BusShare.idle;
  String text = '';
  DateTime? lastSentAt;

  /// Stop sharing is offered while sharing or paused; Resume after the driver
  /// stopped it, or after location was declined.
  bool get canStop => mode == BusShare.sharing || mode == BusShare.paused;
  bool get canResume => mode == BusShare.off || _stoppedByDriver;

  String? _runId;
  bool? _substitute;

  /// The server's sharing end for this run (GET /api/transport/today run.sharingEndsAt): 3 hours from the run's start,
  /// or 1 hour after an approved field trip linked to the route is back (db/404).
  DateTime? _endsAt;
  bool _inFront = true, _tabOpen = true, _explained = false, _sending = false, _stoppedByDriver = false, _disposed = false;
  int _gen = 0;
  StreamSubscription<Position>? _sub;
  DateTime? _lastPostAt;
  ({double lat, double lng})? _lastSent;

  bool get _onScreen => _inFront && _tabOpen;

  /// Follows the driver's open run: [runId] null when none is open, [substitute]
  /// null when coverage couldn't be checked. [ask] allows the permission prompt
  /// (the driver just tapped to start the run). [endsAt] is the server's sharing
  /// end for the run, when it sent one.
  void follow(String? runId, {required bool? substitute, bool ask = false, DateTime? endsAt}) {
    if (_disposed) return;
    if (runId == _runId && substitute == _substitute) {
      // The same run again (a reload): take a newer end from the server, and stop now if it has passed.
      if (endsAt != null) _endsAt = endsAt;
      if (runId != null && mode == BusShare.sharing) _timeUp(runId);
      return;
    }
    _halt();
    if (runId != _runId) {
      _lastPostAt = null;
      _lastSent = null;
      lastSentAt = null;
      _endsAt = null;
    }
    if (endsAt != null) _endsAt = endsAt;
    _runId = runId;
    _substitute = substitute;
    if (runId == null) return _set(BusShare.idle, '');
    if (substitute != false) return _set(BusShare.stopped, substitute == null ? busLocationSubstituteUnknown : busLocationSubstitute);
    unawaited(_start(ask: ask));
  }

  /// The driver's "Stop sharing".
  void stop() {
    if (_runId == null || !canStop) return;
    _halt();
    _set(BusShare.stopped, busLocationStopped, byDriver: true);
  }

  /// The driver's "Resume sharing".
  void resume() {
    if (_runId == null || !canResume) return;
    unawaited(_start(ask: true));
  }

  /// The run screen's tab is shown or hidden (tabs stay built in the shell).
  void setTabOpen(bool open) {
    if (open == _tabOpen) return;
    _tabOpen = open;
    _onScreenChanged(busLocationScreenLeft);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final front = state == AppLifecycleState.resumed || (state == AppLifecycleState.inactive && _inFront);
    if (front == _inFront) return;
    _inFront = front;
    _onScreenChanged(busLocationLocked);
  }

  void _onScreenChanged(String pausedText) {
    if (_runId == null || mode == BusShare.stopped) return;
    if (!_onScreen) {
      _halt();
      return _set(BusShare.paused, pausedText);
    }
    unawaited(_start());
  }

  Future<void> _start({bool ask = false}) async {
    _halt();
    final gen = _gen, runId = _runId;
    if (runId == null) return;
    if (!_onScreen) return _set(BusShare.paused, _inFront ? busLocationScreenLeft : busLocationLocked);
    if (_timeUp(runId)) return;
    var permission = LocationPermission.denied;
    var accuracy = LocationAccuracyStatus.unknown;
    try {
      permission = await _source.checkPermission();
      if (gen != _gen) return;
      if (permission == LocationPermission.denied && ask) {
        if (!_explained) {
          _explained = true;
          await explain();
          if (gen != _gen) return;
        }
        permission = await _source.requestPermission();
        if (gen != _gen) return;
      }
      if (permission == LocationPermission.whileInUse || permission == LocationPermission.always) {
        accuracy = await _source.accuracy();
        if (gen != _gen) return;
      }
    } on Exception {
      // No location service on this device (TV, Windows) or a prompt already open.
      if (gen == _gen) _set(BusShare.off, busLocationOff);
      return;
    }
    if (permission != LocationPermission.whileInUse && permission != LocationPermission.always) {
      return _set(BusShare.off, permission == LocationPermission.deniedForever ? busLocationOffInSettings : busLocationOff);
    }
    if (accuracy == LocationAccuracyStatus.reduced) return _set(BusShare.off, busLocationPreciseOff);
    _sharingSince.putIfAbsent(runId, _clock);
    _sub = _source.positions().listen(_onFix, onError: _onError, onDone: () {
      if (gen != _gen) return;
      _halt();
      _set(BusShare.paused, busLocationNoSignal);
    });
    _keepScreenOn(true);
    _set(BusShare.sharing, _sharingText());
  }

  bool _timeUp(String runId) {
    final ends = _endsAt, since = _sharingSince[runId];
    final up = ends != null ? !_clock().isBefore(ends) : since != null && _clock().difference(since) >= busLocationMaxSharing;
    if (!up) return false;
    _halt();
    _set(BusShare.stopped, busLocationTimeUp);
    return true;
  }

  void _onFix(Position fix) {
    final runId = _runId;
    if (runId == null || _sub == null || _sending || _timeUp(runId)) return;
    final now = _clock();
    final body = busLocationBody(fix, now: now, lastPostAt: _lastPostAt, lastSent: _lastSent);
    if (body != null) unawaited(_post(runId, body, now));
  }

  Future<void> _post(String runId, Map<String, Object?> body, DateTime now) async {
    final gen = _gen;
    _sending = true;
    _lastPostAt = now;
    try {
      await send('/api/transport/runs/$runId/bus-location', body);
      if (gen != _gen) return;
      _lastSent = (lat: body['lat'] as double, lng: body['lng'] as double);
      lastSentAt = _clock();
      _set(BusShare.sharing, _sharingText());
    } on ApiException catch (e) {
      if (gen != _gen) return;
      if (e.error == 'sharing_time_up') {
        // The server's sharing end for the run (it also covers an app restarted mid-run, or a phone clock that is off).
        _halt();
        _set(BusShare.stopped, busLocationTimeUp);
      } else if (_refusals.contains(e.error) || const {401, 403, 404, 409}.contains(e.status)) {
        _halt();
        _set(BusShare.stopped, busLocationRefused);
      } else if (e.isOffline || e.status >= 500) {
        // Dropped, never queued: the next fix after the signal returns is sent.
        _set(BusShare.paused, busLocationNoSignal);
      }
      // Anything else (400, 429): this fix is dropped and the next one is tried.
    } finally {
      if (gen == _gen) _sending = false;
    }
  }

  void _onError(Object error) {
    if (_sub == null) return;
    if (error is PermissionDeniedException) {
      _halt();
      return _set(BusShare.off, busLocationOff);
    }
    if (error is LocationServiceDisabledException) {
      _halt();
      return _set(BusShare.off, busLocationServiceOff);
    }
    _set(BusShare.paused, busLocationNoSignal);
  }

  String _sharingText() {
    final at = lastSentAt;
    return at == null ? 'Sharing bus location for this run' : 'Sharing bus location for this run · last sent ${fmtTime(at)}';
  }

  /// Stops listening and sending, and lets the screen sleep again.
  void _halt() {
    _gen++;
    _sending = false;
    final sub = _sub;
    _sub = null;
    if (sub != null) {
      unawaited(sub.cancel());
      _keepScreenOn(false);
    }
  }

  void _set(BusShare next, String message, {bool byDriver = false}) {
    if (_disposed) return;
    mode = next;
    text = message;
    _stoppedByDriver = byDriver;
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _halt();
    super.dispose();
  }
}

/// MainActivity (Android) and AppDelegate (iOS) handle 'eduos/screen' keepOn.
void _keepScreenOn(bool on) {
  unawaited(() async {
    try {
      await _screen.invokeMethod<void>('keepOn', on);
    } on MissingPluginException {
      // Windows, TV builds and tests: nothing keeps the screen on.
    } on PlatformException {
      // The phone refused; sharing still works while the screen is on.
    }
  }());
}
