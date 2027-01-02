import 'package:flutter/material.dart';
import 'package:rive/rive.dart' hide Image;

enum EduOsRosterCharacter {
  anna(
    displayName: 'Anna',
    artboardName: 'EduOS_Anna_Actions',
    assetKey: 'anna',
  ),
  aurora(
    displayName: 'Aurora',
    artboardName: 'EduOS_Aurora_Actions',
    assetKey: 'aurora',
  ),
  bia(
    displayName: 'Bia',
    artboardName: 'EduOS_Bia_Actions',
    assetKey: 'bia',
  ),
  castle(
    displayName: 'Castle',
    artboardName: 'EduOS_Castle_Actions',
    assetKey: 'castle',
  ),
  christie(
    displayName: 'Christie',
    artboardName: 'EduOS_Christie_Actions',
    assetKey: 'christie',
  ),
  david(
    displayName: 'David',
    artboardName: 'EduOS_David_Actions',
    assetKey: 'david',
  ),
  eden(
    displayName: 'EDEN',
    artboardName: 'EduOS_EDEN_Actions',
    assetKey: 'eden',
  ),
  edison(
    displayName: 'Edison',
    artboardName: 'EduOS_Edison_Actions',
    assetKey: 'edison',
  ),
  elizabeth(
    displayName: 'Elizabeth',
    artboardName: 'EduOS_Elizabeth_Actions',
    assetKey: 'elizabeth',
  ),
  helios(
    displayName: 'Helios',
    artboardName: 'EduOS_Helios_Actions',
    assetKey: 'helios',
  ),
  helpDesk(
    displayName: 'Help-Desk',
    artboardName: 'EduOS_Help_Desk_Actions',
    assetKey: 'help_desk',
  ),
  juan(
    displayName: 'Juan',
    artboardName: 'EduOS_Juan_Actions',
    assetKey: 'juan',
  ),
  leo(
    displayName: 'Leo',
    artboardName: 'EduOS_Leo_Actions',
    assetKey: 'leo',
  ),
  plato(
    displayName: 'Plato',
    artboardName: 'EduOS_Plato_Actions',
    assetKey: 'plato',
  ),
  rue(
    displayName: 'Rue',
    artboardName: 'EduOS_Rue_Actions',
    assetKey: 'rue',
  ),
  vulcan(
    displayName: 'Vulcan',
    artboardName: 'EduOS_Vulcan_Actions',
    assetKey: 'vulcan',
  );

  final String displayName;
  final String artboardName;
  final String assetKey;

  const EduOsRosterCharacter({
    required this.displayName,
    required this.artboardName,
    required this.assetKey,
  });

  String get rivAssetPath => 'assets/branding/eduos_roster_$assetKey.riv';
  String get webpAssetPath => 'assets/branding/eduos_roster_$assetKey.webp';
}

enum EduOsRosterAction {
  idle(status: ''),
  greet(status: 'greeting'),
  listen(status: 'listening'),
  think(status: 'thinking'),
  work(status: 'working'),
  present(status: 'presenting'),
  reviewReady(status: 'ready for human review'),
  blocked(status: 'blocked'),
  complete(status: 'complete');

  final String status;
  const EduOsRosterAction({required this.status});
}

class EduOsRosterCharacterView extends StatefulWidget {
  final EduOsRosterCharacter character;
  final EduOsRosterAction action;
  final double height;
  final String? semanticLabel;
  final VoidCallback? onAssetUnavailable;

  const EduOsRosterCharacterView({
    super.key,
    required this.character,
    this.action = EduOsRosterAction.idle,
    this.height = 240,
    this.semanticLabel,
    this.onAssetUnavailable,
  });

  @override
  State<EduOsRosterCharacterView> createState() => _EduOsRosterCharacterViewState();
}

class _RosterClip extends RiveAnimationController<RuntimeArtboard> {
  _RosterClip(this.animation, {required this.hold});
  final LinearAnimation animation;
  final bool hold; // reduced motion: hold the static pose
  late final LinearAnimationInstance _instance = LinearAnimationInstance(animation);
  @override
  bool init(RuntimeArtboard artboard) { isActive = true; return true; }
  @override
  void apply(RuntimeArtboard artboard, double elapsedSeconds) {
    _instance.animation.apply(_instance.time, coreContext: artboard, mix: 1);
    if (!hold) _instance.advance(elapsedSeconds);
  }
}

class _EduOsRosterCharacterViewState extends State<EduOsRosterCharacterView> with WidgetsBindingObserver {
  Artboard? _artboard;
  Artboard? _artboardSource;
  _RosterClip? _controller;
  bool _isResumed = true;
  int _loadId = 0;
  AssetBundle? _bundle;

  @override
  void initState() {
    super.initState();
    final state = WidgetsBinding.instance.lifecycleState;
    _isResumed = state == null || state == AppLifecycleState.resumed;
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _disposeController();
    super.dispose();
  }

  void _disposeController() {
    if (_controller != null) {
      _artboard?.removeController(_controller!);
      _controller!.dispose();
      _controller = null;
    }
    _artboard = null;
    _artboardSource = null;
  }

  @override
  void didUpdateWidget(covariant EduOsRosterCharacterView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.character != widget.character) {
      setState(() {
        _disposeController();
      });
      _loadRive();
    } else if (oldWidget.action != widget.action) {
      _updateController();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final isResumed = state == AppLifecycleState.resumed;
    setState(() {
      _isResumed = isResumed;
    });
    if (isResumed) {
      _artboard?.play();
    } else {
      _artboard?.pause();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final bundle = DefaultAssetBundle.of(context);
    if (_bundle != bundle) {
      _bundle = bundle;
      _loadRive();
    } else {
      _updateController();
    }
  }

  Future<void> _loadRive() async {
    final int loadId = ++_loadId;
    final bundle = _bundle;
    if (bundle == null) return;
    try {
      final data = await bundle.load(widget.character.rivAssetPath);
      final file = RiveFile.import(data, loadCdnAssets: false);
      final artboardSource = file.artboardByName(widget.character.artboardName);
      if (artboardSource == null) {
        if (mounted && loadId == _loadId) {
          setState(_disposeController);
          widget.onAssetUnavailable?.call();
        }
        return;
      }
      
      final linearAnimations = artboardSource.animations.whereType<LinearAnimation>().toList();
      if (linearAnimations.length < 18) {
        if (mounted && loadId == _loadId) {
          setState(_disposeController);
          widget.onAssetUnavailable?.call();
        }
        return;
      }

      final artboard = artboardSource.instance();
      
      if (mounted && loadId == _loadId) {
        setState(() {
          _disposeController();
          _artboardSource = artboardSource;
          _artboard = artboard;
          _updateController();
          if (!_isResumed) _artboard?.pause();
        });
      }
    } catch (_) {
      if (mounted && loadId == _loadId) {
        setState(_disposeController);
        widget.onAssetUnavailable?.call();
      }
    }
  }

  void _updateController() {
    if (_artboard == null || _artboardSource == null) return;
    
    if (_controller != null) {
      _artboard!.removeController(_controller!);
      _controller!.dispose();
      _controller = null;
    }

    final mediaQuery = MediaQuery.maybeOf(context);
    final bool reducedMotion = mediaQuery != null && (mediaQuery.disableAnimations || mediaQuery.accessibleNavigation);
    
    final int actionIndex = widget.action.index;
    
    final animations = _artboardSource!.animations.whereType<LinearAnimation>().toList();
    final animation = animations[reducedMotion ? 2 * actionIndex + 1 : 2 * actionIndex];
    
    _controller = _RosterClip(animation, hold: reducedMotion);
    _artboard!.addController(_controller!);
  }

  @override
  Widget build(BuildContext context) {
    final String status = widget.action.status;
    final String displayName = widget.character.displayName;
    final base = widget.semanticLabel ?? displayName;
    final String label = status.isEmpty ? base : '$base, $status';

    final Widget stillImage = Image.asset(
      widget.character.webpAssetPath,
      fit: BoxFit.contain,
      errorBuilder: (context, error, stackTrace) => const SizedBox.shrink(),
    );

    final Widget riveWidget = _artboard != null
        ? Rive(artboard: _artboard!, fit: BoxFit.contain)
        : const SizedBox.shrink();

    return Semantics(
      image: true,
      excludeSemantics: true,
      label: label,
      child: SizedBox(
        height: widget.height,
        width: widget.height * 2 / 3,
        child: Stack(
          fit: StackFit.expand,
          children: [
            stillImage,
            riveWidget,
          ],
        ),
      ),
    );
  }
}
