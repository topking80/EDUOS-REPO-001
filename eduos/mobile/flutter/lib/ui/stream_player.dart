import 'dart:async';

import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';

import '../core/api_client.dart';
import '../core/format.dart';
import '../core/models.dart';

/// WATCH-01 slice 6: watching a stream the school's check allowed. Plays the
/// streaming service's signed address (playback.hlsUrl, src/stream-playback.js)
/// with Flutter's video_player, and asks the check again a minute before the
/// address runs out: a refund, the stream switched off or closed to the
/// public stops the video and says why. Without a connected service it says
/// the video comes once the school connects one. Nothing starts playing on
/// its own.
class StreamWatchSheet extends StatefulWidget {
  const StreamWatchSheet(
      {super.key, required this.title, required this.first, required this.again, required this.errorText});

  final String title;

  /// The check's first answer (POST …/access).
  final Json first;

  /// Asks the check again; throws ApiException when it now says no.
  final Future<Json> Function() again;
  final String Function(ApiException) errorText;

  /// The video view, swapped out in widget tests (no video platform there).
  static Widget Function(Uri url, VoidCallback onError) player = (url, onError) => StreamVideo(url: url, onError: onError);

  @override
  State<StreamWatchSheet> createState() => _StreamWatchSheetState();
}

class _StreamWatchSheetState extends State<StreamWatchSheet> {
  late Json _access = widget.first;
  late String _playing = _url(widget.first);
  String? _stopped;
  Timer? _renew;
  DateTime _lastRetry = DateTime.fromMillisecondsSinceEpoch(0);

  static String _url(Json access) => str(obj(access['playback'])['hlsUrl']);

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  void _schedule() {
    _renew?.cancel();
    final expires = date(_access['expiresAt']);
    if (expires == null) return;
    final wait = expires.difference(DateTime.now()) - const Duration(minutes: 1);
    _renew = Timer(wait < const Duration(seconds: 30) ? const Duration(seconds: 30) : wait, () => unawaited(_askAgain()));
  }

  /// [restart]: the video failed, so play the new address; otherwise a playing video is left alone.
  Future<void> _askAgain({bool restart = false}) async {
    try {
      final next = await widget.again();
      if (!mounted) return;
      setState(() {
        _access = next;
        if (restart || _playing.isEmpty) _playing = _url(next);
      });
      _schedule();
    } on ApiException catch (e) {
      if (!mounted) return;
      _renew?.cancel();
      setState(() => _stopped = e.isOffline ? 'You\'re offline, so the stream stopped. Open it again when you\'re connected.' : widget.errorText(e));
    }
  }

  void _videoFailed() {
    // An expired or refused address: ask once more, at most every 30 seconds.
    final now = DateTime.now();
    if (now.difference(_lastRetry) < const Duration(seconds: 30)) return;
    _lastRetry = now;
    unawaited(_askAgain(restart: true));
  }

  @override
  void dispose() {
    _renew?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final masked = boolean(obj(_access['mediaPolicy'])['unconsentedExcludedOrBlurred']);
    final url = Uri.tryParse(_playing);
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(widget.title, style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 12),
          if (_stopped != null)
            Text(_stopped!)
          else if (url == null || !url.hasScheme)
            const Text('Your pass works. The video plays here once the school connects its streaming service.')
          else
            KeyedSubtree(key: ValueKey(_playing), child: StreamWatchSheet.player(url, _videoFailed)),
          if (_stopped == null) ...[
            if (masked) const Text('Students without media consent are hidden from the video.'),
            const SizedBox(height: 8),
            Text('This view is good until ${fmtTime(date(_access['expiresAt']))}. It renews while you watch.',
                style: Theme.of(context).textTheme.bodySmall),
          ],
          const SizedBox(height: 12),
          Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => Navigator.pop(context), child: const Text('Done'))),
        ]),
      ),
    );
  }
}

/// The video itself, with one play or pause button (44px and up, labelled).
class StreamVideo extends StatefulWidget {
  const StreamVideo({super.key, required this.url, required this.onError});
  final Uri url;
  final VoidCallback onError;

  @override
  State<StreamVideo> createState() => _StreamVideoState();
}

class _StreamVideoState extends State<StreamVideo> {
  late final VideoPlayerController _video = VideoPlayerController.networkUrl(widget.url);
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _video.addListener(_changed);
    _video.initialize().then((_) {
      if (mounted) setState(() {});
    }, onError: (Object _) => _fail());
  }

  void _changed() {
    if (_video.value.hasError) {
      _fail();
      return;
    }
    if (mounted) setState(() {});
  }

  void _fail() {
    if (!mounted || _failed) return;
    setState(() => _failed = true);
    widget.onError();
  }

  @override
  void dispose() {
    _video.removeListener(_changed);
    unawaited(_video.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) return const Text('The video stopped. Trying again…');
    final v = _video.value;
    if (!v.isInitialized) {
      return const SizedBox(height: 180, child: Center(child: CircularProgressIndicator(semanticsLabel: 'Loading the video')));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      AspectRatio(aspectRatio: v.aspectRatio, child: Semantics(label: 'School event video', child: VideoPlayer(_video))),
      Align(
        alignment: Alignment.centerLeft,
        child: IconButton(
          iconSize: 32,
          tooltip: v.isPlaying ? 'Pause' : 'Play',
          onPressed: () => v.isPlaying ? _video.pause() : _video.play(),
          icon: Icon(v.isPlaying ? Icons.pause_circle_outline : Icons.play_circle_outline),
        ),
      ),
    ]);
  }
}
