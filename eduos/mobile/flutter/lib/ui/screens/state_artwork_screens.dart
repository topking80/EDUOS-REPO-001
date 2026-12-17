import 'package:flutter/material.dart';

import '../widgets.dart';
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
  DistrictPickStateArt(code: 'CT', name: 'Connecticut', sheet: '143-connecticut-select-a-district.webp', alt: 'Connecticut select a district artwork'),
  DistrictPickStateArt(code: 'GA', name: 'Georgia', sheet: '144-georgia-select-a-district.webp', alt: 'Georgia select a district artwork'),
];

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
      Semantics(
        label: alt,
        image: true,
        child: ClipRRect(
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
          for (final s in districtPickStates)
            _NavTile(
              title: s.name,
              subtitle: 'Open Select a District',
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DistrictPickerScreen(stateCode: s.code))),
            ),
        ]),
        SectionCard(title: 'More', children: [
          _NavTile(
            title: 'All states and territories index',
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
            title: 'States and territories index',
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

class DistrictPickerScreen extends StatelessWidget {
  const DistrictPickerScreen({super.key, required this.stateCode});
  final String stateCode;

  @override
  Widget build(BuildContext context) {
    final s = districtPickByCode(stateCode);
    return Scaffold(
      appBar: AppBar(title: Text('${s.name}: select a district')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        _ArtworkCard(asset: s.asset, alt: s.alt, caption: 'Artwork reference (${s.sheet.replaceAll('.webp', '')}).'),
        SectionCard(title: 'Districts', children: [
          Text('District names shown in the artwork are not connected to a live district directory. Use the state index for real official links while district data is unavailable.',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          _NavTile(
            title: '${s.name} in state index',
            subtitle: 'Closest real destination (opens web)',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/states'),
          ),
          _NavTile(
            title: 'All states and territories index',
            subtitle: 'Opens web',
            icon: Icons.open_in_new,
            onTap: () => openWebApp(context, path: '/app/#/states'),
          ),
        ]),
      ]),
    );
  }
}
