import 'package:flutter/widgets.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:rive/rive.dart';

const eduOsElizabethRiveAsset = 'assets/branding/eduos_elizabeth.riv';
const eduOsElizabethArtboard = 'EduOS_Elizabeth';
const eduOsElizabethFallbackSvg = 'assets/branding/elizabeth-agent.svg';
const eduOsLeoRiveAsset = 'assets/branding/eduos_leo.riv';
const eduOsLeoArtboard = 'EduOS_Leo';
const eduOsLeoFallbackSvg = 'assets/branding/leo-agent.svg';
const eduOsAgentStateMachine = 'Agent_Controller';

enum EduOsAgentIdentity { elizabeth, leo }

enum EduOsAgentAction { none, activate, complete }

double clampAgentIntensity(double value) => value.clamp(0.0, 1.0).toDouble();
double clampAgentLook(double value) => value.clamp(-100.0, 100.0).toDouble();

({String asset, String artboard, String fallbackSvg, String label})
    eduOsAgentSpecFor(EduOsAgentIdentity agent) => switch (agent) {
          EduOsAgentIdentity.elizabeth => (
              asset: eduOsElizabethRiveAsset,
              artboard: eduOsElizabethArtboard,
              fallbackSvg: eduOsElizabethFallbackSvg,
              label: 'Elizabeth, language analysis assistant',
            ),
          EduOsAgentIdentity.leo => (
              asset: eduOsLeoRiveAsset,
              artboard: eduOsLeoArtboard,
              fallbackSvg: eduOsLeoFallbackSvg,
              label: 'Leo, instructional feedback assistant',
            ),
        };

class EduOsAgentAvatar extends StatefulWidget {
  const EduOsAgentAvatar({
    super.key,
    required this.agent,
    this.size = 96,
    this.intensity = 0,
    this.lookX = 0,
    this.lookY = 0,
    this.action = EduOsAgentAction.none,
    this.actionSequence = 0,
    this.semanticLabel,
    this.onAssetUnavailable,
  });

  final EduOsAgentIdentity agent;
  final double size;
  final double intensity;
  final double lookX;
  final double lookY;
  final EduOsAgentAction action;

  /// Increment to repeat the same action.
  final int actionSequence;
  final String? semanticLabel;
  final ValueChanged<Object>? onAssetUnavailable;

  @override
  State<EduOsAgentAvatar> createState() => _EduOsAgentAvatarState();
}

class _EduOsAgentAvatarState extends State<EduOsAgentAvatar>
    with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  Artboard? _artboard;
  StateMachineController? _machine;
  int _loadId = 0;
  AssetBundle? _bundle;
  bool _foreground = true;
  bool _reduceMotion = false;
  bool get _canPlay => _foreground && !_reduceMotion;
  late final _motion = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2400),
  );
  late final _scale = Tween(begin: 1.0, end: 1.015).animate(_motion);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final state = WidgetsBinding.instance.lifecycleState;
    _foreground = state == null || state == AppLifecycleState.resumed;
  }

  Future<void> _load() async {
    _machine?.dispose();
    _machine = null;
    _artboard = null;
    final id = ++_loadId;
    final spec = eduOsAgentSpecFor(widget.agent);
    try {
      final bytes = await (_bundle ?? rootBundle).load(spec.asset);
      final file = RiveFile.import(bytes, loadCdnAssets: false);
      if (!mounted || id != _loadId) return;
      final board = file.artboardByName(spec.artboard) ?? file.mainArtboard;
      final machine = StateMachineController.fromArtboard(
        board,
        eduOsAgentStateMachine,
      );
      if (machine == null) throw StateError('Missing $eduOsAgentStateMachine');
      _machine = machine;
      board.addController(machine);
      _applyInputs();
      _fireAction();
      setState(() => _artboard = board);
      _syncPlayback();
    } on Object catch (error) {
      if (!mounted || id != _loadId) return;
      _machine?.dispose();
      _machine = null;
      _artboard = null;
      _syncPlayback();
      widget.onAssetUnavailable?.call(error);
    }
  }

  void _applyInputs() {
    _machine?.findSMI<SMINumber>('intensity')?.value =
        clampAgentIntensity(widget.intensity);
    _machine?.findSMI<SMINumber>('lookX')?.value = clampAgentLook(widget.lookX);
    _machine?.findSMI<SMINumber>('lookY')?.value = clampAgentLook(widget.lookY);
  }

  void _fireAction() {
    if (!_canPlay) return;
    switch (widget.action) {
      case EduOsAgentAction.activate:
        _machine?.findSMI<SMITrigger>('onActivate')?.fire();
      case EduOsAgentAction.complete:
        _machine?.findSMI<SMITrigger>('onComplete')?.fire();
      case EduOsAgentAction.none:
        return;
    }
  }

  @override
  void didUpdateWidget(EduOsAgentAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.agent != widget.agent) {
      _load();
      _syncPlayback();
      return;
    }
    if (oldWidget.intensity != widget.intensity ||
        oldWidget.lookX != widget.lookX ||
        oldWidget.lookY != widget.lookY) {
      _applyInputs();
    }
    if (oldWidget.action != widget.action ||
        oldWidget.actionSequence != widget.actionSequence) {
      _fireAction();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final media = MediaQuery.maybeOf(context);
    final bundle = DefaultAssetBundle.of(context);
    if (_bundle != bundle) {
      _bundle = bundle;
      _load();
    }
    _reduceMotion = (media?.disableAnimations ?? false) ||
        (media?.accessibleNavigation ?? false);
    _syncPlayback();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _syncPlayback();
  }

  void _syncPlayback() {
    if (_canPlay && _artboard == null) {
      if (!_motion.isAnimating) _motion.repeat(reverse: true);
    } else {
      _motion.stop();
    }
    if (_canPlay) {
      _artboard?.play();
    } else {
      _artboard?.pause();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _machine?.dispose();
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final spec = eduOsAgentSpecFor(widget.agent);
    final board = _artboard;
    final status = switch (widget.action) {
      EduOsAgentAction.none => '',
      EduOsAgentAction.activate => ', active',
      EduOsAgentAction.complete => ', complete',
    };
    return Semantics(
      image: true,
      excludeSemantics: true,
      label: '${widget.semanticLabel ?? spec.label}$status',
      child: SizedBox.square(
        dimension: widget.size,
        child: board == null
            ? ScaleTransition(
                scale: _scale,
                child: SvgPicture.asset(spec.fallbackSvg),
              )
            : Rive(artboard: board, fit: BoxFit.contain),
      ),
    );
  }
}
