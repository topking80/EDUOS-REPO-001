import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'district_pages_screen.dart';
import 'web_fallback_screen.dart';

class TerritoryArt {
  const TerritoryArt({required this.id, required this.code, required this.name, required this.sheet, required this.alt});
  final String id;
  final String code;
  final String name;
  final String sheet;
  final String alt;
  String get asset => 'assets/artwork/$sheet';
}

class DistrictPickStateArt {
  const DistrictPickStateArt({required this.code, required this.name, required this.sheet, required this.alt});
  final String code;
  final String name;
  final String sheet;
  final String alt;
  String get asset => 'assets/artwork/$sheet';
}

const territories = <TerritoryArt>[
  TerritoryArt(id: 'pr', code: 'PR', name: 'Puerto Rico', sheet: '132-puerto-rico-home.webp', alt: 'Puerto Rico home screen artwork'),
  TerritoryArt(id: 'as', code: 'AS', name: 'American Samoa', sheet: '133-american-samoa-home.webp', alt: 'American Samoa home screen artwork'),
  TerritoryArt(id: 'vi', code: 'VI', name: 'U.S. Virgin Islands', sheet: '134-us-virgin-islands-home.webp', alt: 'U.S. Virgin Islands home screen artwork'),
  TerritoryArt(id: 'gu', code: 'GU', name: 'Guam', sheet: '135-guam-home.webp', alt: 'Guam home screen artwork'),
  TerritoryArt(id: 'mp', code: 'MP', name: 'Northern Mariana Islands', sheet: '136-northern-mariana-islands-home.webp', alt: 'Northern Mariana Islands home screen artwork'),
];

const districtPickStates = <DistrictPickStateArt>[
  DistrictPickStateArt(code: 'AL', name: 'Alabama', sheet: '139-alabama-select-a-district.webp', alt: 'Alabama select a district artwork'),
  DistrictPickStateArt(code: 'AK', name: 'Alaska', sheet: '142-alaska-select-a-district.webp', alt: 'Alaska select a district artwork'),
  DistrictPickStateArt(code: 'AZ', name: 'Arizona', sheet: '138-arizona-select-a-district.webp', alt: 'Arizona select a district artwork'),
  DistrictPickStateArt(code: 'AR', name: 'Arkansas', sheet: '140-arkansas-select-a-district.webp', alt: 'Arkansas select a district artwork'),
  DistrictPickStateArt(code: 'CA', name: 'California', sheet: '141-california-select-a-district.webp', alt: 'California select a district artwork'),
  DistrictPickStateArt(code: 'CO', name: 'Colorado', sheet: '145-colorado-select-a-district.webp', alt: 'Colorado select a district artwork'),
  DistrictPickStateArt(code: 'CT', name: 'Connecticut', sheet: '143-connecticut-select-a-district.webp', alt: 'Connecticut select a district artwork'),
  DistrictPickStateArt(code: 'DE', name: 'Delaware', sheet: '149-delaware-select-a-district.webp', alt: 'Delaware select a district artwork'),
  DistrictPickStateArt(code: 'FL', name: 'Florida', sheet: '147-florida-select-a-district.webp', alt: 'Florida select a district artwork'),
  DistrictPickStateArt(code: 'GA', name: 'Georgia', sheet: '144-georgia-select-a-district.webp', alt: 'Georgia select a district artwork'),
  DistrictPickStateArt(code: 'HI', name: 'Hawaii', sheet: '150-hawaii-select-a-district.webp', alt: 'Hawaii select a district artwork'),
  DistrictPickStateArt(code: 'ID', name: 'Idaho', sheet: '154-idaho-select-a-district.webp', alt: 'Idaho select a district artwork'),
  DistrictPickStateArt(code: 'IL', name: 'Illinois', sheet: '153-illinois-select-a-district.webp', alt: 'Illinois select a district artwork'),
  DistrictPickStateArt(code: 'IN', name: 'Indiana', sheet: '152-indiana-select-a-district.webp', alt: 'Indiana select a district artwork'),
  DistrictPickStateArt(code: 'IA', name: 'Iowa', sheet: '151-iowa-select-a-district.webp', alt: 'Iowa select a district artwork'),
  DistrictPickStateArt(code: 'KS', name: 'Kansas', sheet: '157-kansas-select-a-district.webp', alt: 'Kansas select a district artwork'),
  DistrictPickStateArt(code: 'KY', name: 'Kentucky', sheet: '158-kentucky-select-a-district.webp', alt: 'Kentucky select a district artwork'),
  DistrictPickStateArt(code: 'LA', name: 'Louisiana', sheet: '159-louisiana-select-a-district.webp', alt: 'Louisiana select a district artwork'),
  DistrictPickStateArt(code: 'ME', name: 'Maine', sheet: '156-maine-select-a-district.webp', alt: 'Maine select a district artwork'),
  DistrictPickStateArt(code: 'MD', name: 'Maryland', sheet: '155-maryland-select-a-district.webp', alt: 'Maryland select a district artwork'),
  DistrictPickStateArt(code: 'MA', name: 'Massachusetts', sheet: '161-massachusetts-select-a-district.webp', alt: 'Massachusetts select a district artwork'),
  DistrictPickStateArt(code: 'MI', name: 'Michigan', sheet: '160-michigan-select-a-district.webp', alt: 'Michigan select a district artwork'),
  DistrictPickStateArt(code: 'MN', name: 'Minnesota', sheet: '164-minnesota-select-a-district.webp', alt: 'Minnesota select a district artwork'),
  DistrictPickStateArt(code: 'MS', name: 'Mississippi', sheet: '165-mississippi-select-a-district.webp', alt: 'Mississippi select a district artwork'),
  DistrictPickStateArt(code: 'MO', name: 'Missouri', sheet: '163-missouri-select-a-district.webp', alt: 'Missouri select a district artwork'),
  DistrictPickStateArt(code: 'MT', name: 'Montana', sheet: '162-montana-select-a-district.webp', alt: 'Montana select a district artwork'),
  DistrictPickStateArt(code: 'NE', name: 'Nebraska', sheet: '166-nebraska-select-a-district.webp', alt: 'Nebraska select a district artwork'),
  DistrictPickStateArt(code: 'NV', name: 'Nevada', sheet: '170-nevada-select-a-district.webp', alt: 'Nevada select a district artwork'),
  DistrictPickStateArt(code: 'NH', name: 'New Hampshire', sheet: '168-new-hampshire-select-a-district.webp', alt: 'New Hampshire select a district artwork'),
  DistrictPickStateArt(code: 'NJ', name: 'New Jersey', sheet: '169-new-jersey-select-a-district.webp', alt: 'New Jersey select a district artwork'),
  DistrictPickStateArt(code: 'NM', name: 'New Mexico', sheet: '171-new-mexico-select-a-district.webp', alt: 'New Mexico select a district artwork'),
  DistrictPickStateArt(code: 'NY', name: 'New York', sheet: '167-new-york-select-a-district.webp', alt: 'New York select a district artwork'),
  DistrictPickStateArt(code: 'NC', name: 'North Carolina', sheet: '176-north-carolina-select-a-district.webp', alt: 'North Carolina select a district artwork'),
  DistrictPickStateArt(code: 'ND', name: 'North Dakota', sheet: '172-north-dakota-select-a-district.webp', alt: 'North Dakota select a district artwork'),
  DistrictPickStateArt(code: 'OH', name: 'Ohio', sheet: '173-ohio-select-a-district.webp', alt: 'Ohio select a district artwork'),
  DistrictPickStateArt(code: 'OK', name: 'Oklahoma', sheet: '174-oklahoma-select-a-district.webp', alt: 'Oklahoma select a district artwork'),
  DistrictPickStateArt(code: 'OR', name: 'Oregon', sheet: '175-oregon-select-a-district.webp', alt: 'Oregon select a district artwork'),
  DistrictPickStateArt(code: 'PA', name: 'Pennsylvania', sheet: '177-pennsylvania-select-a-district.webp', alt: 'Pennsylvania select a district artwork'),
  DistrictPickStateArt(code: 'RI', name: 'Rhode Island', sheet: '178-rhode-island-select-a-district.webp', alt: 'Rhode Island select a district artwork'),
  DistrictPickStateArt(code: 'SC', name: 'South Carolina', sheet: '182-south-carolina-select-a-district.webp', alt: 'South Carolina select a district artwork'),
  DistrictPickStateArt(code: 'SD', name: 'South Dakota', sheet: '179-south-dakota-select-a-district.webp', alt: 'South Dakota select a district artwork'),
  DistrictPickStateArt(code: 'TN', name: 'Tennessee', sheet: '181-tennessee-select-a-district.webp', alt: 'Tennessee select a district artwork'),
  DistrictPickStateArt(code: 'TX', name: 'Texas', sheet: '180-texas-select-a-district.webp', alt: 'Texas select a district artwork'),
  DistrictPickStateArt(code: 'UT', name: 'Utah', sheet: '183-utah-select-a-district.webp', alt: 'Utah select a district artwork'),
  DistrictPickStateArt(code: 'VT', name: 'Vermont', sheet: '189-vermont-select-a-district.webp', alt: 'Vermont select a district artwork'),
  DistrictPickStateArt(code: 'VA', name: 'Virginia', sheet: '192-virginia-select-a-district.webp', alt: 'Virginia select a district artwork'),
  DistrictPickStateArt(code: 'WA', name: 'Washington', sheet: '188-washington-select-a-district.webp', alt: 'Washington select a district artwork'),
  DistrictPickStateArt(code: 'WV', name: 'West Virginia', sheet: '190-west-virginia-select-a-district.webp', alt: 'West Virginia select a district artwork'),
  DistrictPickStateArt(code: 'WI', name: 'Wisconsin', sheet: '191-wisconsin-select-a-district.webp', alt: 'Wisconsin select a district artwork'),
  DistrictPickStateArt(code: 'WY', name: 'Wyoming', sheet: '198-wyoming-select-a-district.webp', alt: 'Wyoming select a district artwork'),
  DistrictPickStateArt(code: 'AS', name: 'American Samoa', sheet: '194-american-samoa-select-a-district.webp', alt: 'American Samoa select a district artwork'),
  DistrictPickStateArt(code: 'GU', name: 'Guam', sheet: '195-guam-select-a-district.webp', alt: 'Guam select a district artwork'),
  DistrictPickStateArt(code: 'MP', name: 'Northern Mariana Islands', sheet: '193-northern-mariana-islands-select-a-district.webp', alt: 'Northern Mariana Islands select a district artwork'),
  DistrictPickStateArt(code: 'PR', name: 'Puerto Rico', sheet: '197-puerto-rico-select-a-district.webp', alt: 'Puerto Rico select a district artwork'),
  DistrictPickStateArt(code: 'VI', name: 'U.S. Virgin Islands', sheet: '196-us-virgin-islands-select-a-district.webp', alt: 'U.S. Virgin Islands select a district artwork'),
];

const territoryPickCodes = {'AS', 'GU', 'MP', 'PR', 'VI'};
List<DistrictPickStateArt> get districtPickStatesOnly => districtPickStates.where((s) => !territoryPickCodes.contains(s.code)).toList();

TerritoryArt territoryById(String id) => territories.firstWhere((t) => t.id == id, orElse: () => territories.first);
DistrictPickStateArt districtPickByCode(String code) => districtPickStates.firstWhere((s) => s.code == code, orElse: () => districtPickStates.first);

class _ArtworkCard extends StatelessWidget {
  const _ArtworkCard({required this.asset, required this.alt, required this.caption});
  final String asset;
  final String alt;
  final String caption;
  @override
  Widget build(BuildContext context) {
    return SectionCard(children: [
      ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: Image.asset(
          asset,
          fit: BoxFit.fitWidth,
          semanticLabel: alt,
          errorBuilder: (context, error, stack) => Container(
            height: 160,
            alignment: Alignment.center,
            color: Theme.of(context).colorScheme.surfaceContainerHighest,
            child: Text(alt, textAlign: TextAlign.center),
          ),
        ),
      ),
      const SizedBox(height: 8),
      Text(caption, style: Theme.of(context).textTheme.bodySmall),
    ]);
  }
}

class _NavTile extends StatelessWidget {
  const _NavTile({required this.title, this.subtitle, required this.onTap, this.icon = Icons.chevron_right});
  final String title;
  final String? subtitle;
  final VoidCallback onTap;
  final IconData icon;
  @override
  Widget build(BuildContext context) {
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 44),
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(title),
        subtitle: subtitle == null ? null : Text(subtitle!),
        trailing: Icon(icon),
        onTap: onTap,
      ),
    );
  }
}

class StatePickerScreen extends StatelessWidget {
  const StatePickerScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Select your state or territory')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        const _ArtworkCard(
          asset: 'assets/artwork/137-select-your-state-or-territory.webp',
          alt: 'Select your state or territory picker artwork showing territories and states.',
          caption: 'Artwork reference (sheet 137). Choose a real destination below.',
        ),
        SectionCard(title: 'Territories', children: [
          for (final t in territories)
            _NavTile(
              title: t.name,
              subtitle: 'Open territory home screen',
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => TerritoryHomeScreen(territoryId: t.id))),
            ),
        ]),
        SectionCard(title: 'States with district pickers', children: [
          for (final s in districtPickStatesOnly)
            _NavTile(
              title: s.name,
              subtitle: 'Open Select a District',
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DistrictPickerScreen(stateCode: s.code))),
            ),
        ]),
        SectionCard(title: 'More', children: [
          _NavTile(
            title: 'State index (50 states and D.C.)',
            subtitle: 'Closest real destination (opens web)',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/states'),
          ),
        ]),
      ]),
    );
  }
}

class TerritoryHomeScreen extends StatelessWidget {
  const TerritoryHomeScreen({super.key, required this.territoryId});
  final String territoryId;

  @override
  Widget build(BuildContext context) {
    final t = territoryById(territoryId);
    final hasPicker = districtPickStates.any((s) => s.code == t.code);
    return Scaffold(
      appBar: AppBar(title: Text('${t.name} home')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        _ArtworkCard(asset: t.asset, alt: t.alt, caption: 'Artwork reference (${t.sheet.replaceAll('.webp', '')}).'),
        SectionCard(title: 'Go to', children: [
          Text('No live territory-specific data exists in the app. These links go to the closest real pages.',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          _NavTile(
            title: 'State index (50 states and D.C.)',
            subtitle: 'Official links and records rules (closest real page, opens web)',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/states'),
          ),
          if (hasPicker)
            _NavTile(
              title: 'Select a district',
              subtitle: 'Artwork picker for this state/territory',
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DistrictPickerScreen(stateCode: t.code))),
            ),
          _NavTile(
            title: 'School notices and calendar',
            subtitle: 'Closest real destination (opens web)',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/schoolnotices'),
          ),
          _NavTile(
            title: 'Help',
            subtitle: 'Closest real destination (opens web)',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/help'),
          ),
        ]),
      ]),
    );
  }
}

class DistrictPickerScreen extends StatefulWidget {
  const DistrictPickerScreen({super.key, required this.stateCode});
  final String stateCode;

  @override
  State<DistrictPickerScreen> createState() => _DistrictPickerScreenState();
}

class _DistrictPickerScreenState extends State<DistrictPickerScreen> {
  late final Future<Json?> _mine = _loadMine();
  final _search = TextEditingController();

  // The federal district list (GET /api/directory/districts), in memory only.
  // _release stays null when it can't load, so the screen is as it was.
  Json? _release;
  List<Json> _records = const [];
  int? _nextOffset;
  String _query = '';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _busy = true;
    _loadDirectory(query: '', offset: 0);
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _loadDirectory({required String query, required int offset}) async {
    if (context.getElementForInheritedWidgetOfExactType<AppScope>() == null) return;
    final path = Uri(path: '/api/directory/districts', queryParameters: {
      'state': widget.stateCode,
      if (query.isNotEmpty) 'q': query,
      'offset': '$offset',
    }).toString();
    try {
      final d = obj((await AppScope.read(context).api.get(path))['data']);
      if (!mounted) return;
      final release = d['release'];
      setState(() {
        _busy = false;
        _release = release is Map ? obj(release) : null;
        _query = query;
        _records = offset == 0 ? objs(d['records']) : [..._records, ...objs(d['records'])];
        _nextOffset = d['nextOffset'] is num ? integer(d['nextOffset']) : null;
      });
    } on Object {
      if (!mounted) return;
      setState(() => _busy = false);
      // The first load only adds a card, so its failure shows nothing; a later one keeps what is shown.
      if (_release != null) toast(context, 'Couldn\'t load districts. Try again.');
    }
  }

  void _more(String query, int offset) {
    if (_busy) return;
    setState(() => _busy = true);
    _loadDirectory(query: query, offset: offset);
  }

  void _find() => _more(_search.text.trim(), 0);

  Future<void> _open(Uri u) async {
    var ok = false;
    try { ok = await DistrictPagesScreen.opener(u); } catch (_) {}
    if (!ok && mounted) toast(context, 'Couldn\'t open that link.');
  }

  Widget _districtRow(Json r) {
    final website = r['website'];
    final url = website is String ? DistrictPagesScreen.safeUrl(website) : null;
    final city = str(r['city']).trim();
    final subtitle = [if (city.isNotEmpty) city, if (url == null) 'No secure website listed'].join(' · ');
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 44),
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(str(r['name'])),
        subtitle: subtitle.isEmpty ? null : Text(subtitle),
        trailing: url == null ? null : const Icon(Icons.open_in_new, semanticLabel: 'Opens the district\'s website'),
        onTap: url == null ? null : () => _open(url),
      ),
    );
  }

  /// The signed-in district (GET /api/district/pages) when it is in this state.
  /// It only adds a shortcut, so any failure (offline, signed out) leaves the screen as it was.
  Future<Json?> _loadMine() async {
    if (context.getElementForInheritedWidgetOfExactType<AppScope>() == null) return null;
    try {
      final d = obj(obj((await AppScope.read(context).api.get('/api/district/pages'))['data'])['district']);
      return d['stateCode'] == widget.stateCode ? d : null;
    } on Object {
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = districtPickByCode(widget.stateCode);
    return Scaffold(
      appBar: AppBar(title: Text('${s.name}: select a district')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        _ArtworkCard(asset: s.asset, alt: s.alt, caption: 'Artwork reference (${s.sheet.replaceAll('.webp', '')}).'),
        SectionCard(title: 'Districts', children: [
          FutureBuilder<Json?>(
            future: _mine,
            builder: (context, snap) {
              final d = snap.data;
              if (d == null) return const SizedBox.shrink();
              return _NavTile(
                title: 'Your district: ${str(d['name'], 'Your district')}',
                subtitle: 'Its home page, calendar, athletics and more',
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const DistrictPagesScreen())),
              );
            },
          ),
          Text('District names on the artwork are pictures only. Real districts and their official links appear below when the district directory is imported.',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          if (!territoryPickCodes.contains(s.code))
            _NavTile(
              title: '${s.name} in state index',
              subtitle: 'Opens web',
              icon: Icons.open_in_new,
              onTap: () => openWebApp(context, path: '/app/#/stateinfo/${s.code}'),
            )
          else
            Text('The state index does not yet cover this territory. District directory entries appear here when a directory is imported.',
                style: Theme.of(context).textTheme.bodySmall),
          _NavTile(
            title: 'State index (50 states and D.C.)',
            subtitle: 'Opens web',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/states'),
          ),
        ]),
        if (_release != null)
          SectionCard(title: 'All districts in ${s.name}', children: [
            TextField(
              controller: _search,
              decoration: const InputDecoration(labelText: 'Search districts', counterText: ''),
              maxLength: 120, // the server's limit
              textInputAction: TextInputAction.search,
              onSubmitted: (_) => _find(),
            ),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerLeft,
              child: FilledButton.tonal(
                style: FilledButton.styleFrom(minimumSize: const Size(88, 44)),
                onPressed: _busy ? null : _find,
                child: const Text('Search'),
              ),
            ),
            const SizedBox(height: 8),
            Text('From the federal NCES list, ${str(_release!['reportingYear'])}.', style: Theme.of(context).textTheme.bodySmall),
            Text('Websites open in your browser. EduOS keeps the links only and sends these sites no student information.',
                style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 8),
            if (_records.isEmpty) const Text('No districts match.'),
            for (final r in _records) _districtRow(r),
            if (_nextOffset != null)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  style: TextButton.styleFrom(minimumSize: const Size(88, 44)),
                  onPressed: _busy ? null : () => _more(_query, _nextOffset!),
                  child: const Text('Show more'),
                ),
              ),
          ]),
      ]),
    );
  }
}
