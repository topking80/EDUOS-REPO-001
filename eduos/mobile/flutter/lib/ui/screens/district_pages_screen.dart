import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'state_artwork_screens.dart';

/// DIST-LINKS (db/333): the district's and each school's official web pages,
/// read-only. Staff add and change them on the website. GET /api/district/pages.
/// Nothing here is kept on the phone.
class DistrictPagesScreen extends StatelessWidget {
  const DistrictPagesScreen({super.key});

  /// Opens a page in the device's browser. Tests replace it.
  static Future<bool> Function(Uri) opener = (u) => launchUrl(u, mode: LaunchMode.externalApplication);

  /// Staff type these addresses, so check again before handing one to the browser.
  static Uri? safeUrl(String url) {
    final u = Uri.tryParse(url);
    return u != null && u.scheme == 'https' && u.host.isNotEmpty && u.userInfo.isEmpty ? u : null;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('District and school pages')),
      body: Loader<Json>(
        load: () async => obj((await AppScope.read(context).api.get('/api/district/pages'))['data']),
        builder: (context, d, _) {
          final district = obj(d['district']);
          final schools = objs(d['schools']);
          final canEdit = district['canEdit'] == true || schools.any((s) => s['canEdit'] == true);
          final stateCode = str(district['stateCode']);
          final hasState = districtPickStates.any((s) => s.code == stateCode);
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text('Official websites of your district and schools. They open in your browser. '
                'EduOS keeps the links only and sends these sites no student information.',
                style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 12),
            _PagesCard(title: str(district['name'], 'Your district'), links: objs(district['links'])),
            if (hasState)
              SectionCard(title: 'Your state', children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${districtPickByCode(stateCode).name}: select a district'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DistrictPickerScreen(stateCode: stateCode))),
                ),
              ]),
            for (final s in schools.where((s) => s['mine'] == true || objs(s['links']).isNotEmpty)) _PagesCard(title: str(s['name'], 'Your school'), links: objs(s['links'])),
            if (canEdit) const Notice('Add or change pages on the EduOS website (Account, District and school pages).'),
          ]);
        },
      ),
    );
  }
}

class _PagesCard extends StatelessWidget {
  const _PagesCard({required this.title, required this.links});
  final String title;
  final List<Json> links;

  @override
  Widget build(BuildContext context) => SectionCard(title: title, children: [
        if (links.isEmpty) const Text('No pages added yet.'),
        for (final l in links)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(str(l['title'])),
            subtitle: Text(Uri.tryParse(str(l['url']))?.host ?? ''),
            trailing: const Icon(Icons.open_in_new, semanticLabel: 'Opens in your browser'),
            onTap: () async {
              final u = DistrictPagesScreen.safeUrl(str(l['url']));
              if (u == null) {
                toast(context, 'This link isn\'t a secure https address, so EduOS won\'t open it.');
                return;
              }
              var ok = false;
              try { ok = await DistrictPagesScreen.opener(u); } catch (_) {}
              if (!ok && context.mounted) toast(context, 'Couldn\'t open that link.');
            },
          ),
      ]);
}
