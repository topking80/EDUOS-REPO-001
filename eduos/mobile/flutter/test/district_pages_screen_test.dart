import 'package:eduos_mobile_branding/ui/screens/district_pages_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch;

// DIST-LINKS (db/333): the district's and schools' official pages, read-only, from Account.

const _path = '/api/district/pages';

Map<String, Object?> link(String title, String url, {String kind = 'home', String? schoolId}) =>
    {'id': title, 'kind': kind, 'title': title, 'url': url, 'schoolId': schoolId, 'addedBy': 'Pat Lee', 'addedAt': '2026-12-01T12:00:00Z'};

Map<String, Object?> pages({String? district = 'Maple District', bool districtCanEdit = false, List<Map<String, Object?>> districtLinks = const [], List<Map<String, Object?>> schools = const []}) => {
      'data': {
        'kinds': {'home': 'Home page', 'calendar': 'Calendar'},
        'district': {'name': district, 'canEdit': districtCanEdit, 'links': districtLinks},
        'schools': schools,
      },
    };

Future<void> openPages(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(find.text('District and school pages'), 200, scrollable: find.byType(Scrollable).last);
  await tester.tap(find.text('District and school pages'));
  await tester.pumpAndSettle();
}

void main() {
  final original = DistrictPagesScreen.opener;
  late List<Uri> opened;
  setUp(() {
    opened = [];
    DistrictPagesScreen.opener = (u) async { opened.add(u); return true; };
  });
  tearDown(() => DistrictPagesScreen.opener = original);

  testWidgets('a family reaches it from Account and sees the district and school links; a tap opens the https page', (tester) async {
    final fake = FakeServer({
      'GET /api/memberships': (_) => {'data': []},
      'GET $_path': (_) => pages(districtLinks: [link('District home', 'https://www.maple.example/')], schools: [
            {'id': 's1', 'name': 'Maple Elementary', 'mine': true, 'canEdit': false, 'links': [link('School calendar', 'https://maple-elem.example/calendar', kind: 'calendar', schoolId: 's1')]},
          ]),
    }, role: 'parent');
    await launch(tester, fake);
    await openPages(tester);

    expect(find.text('Maple District'), findsOneWidget);
    expect(find.text('District home'), findsOneWidget);
    expect(find.text('www.maple.example'), findsOneWidget);
    expect(find.text('Maple Elementary'), findsWidgets); // also the shell's school name
    expect(find.text('School calendar'), findsOneWidget);
    expect(find.text('maple-elem.example'), findsOneWidget);
    expect(find.textContaining('Add or change pages'), findsNothing);
    expect(fake.sent('GET', _path), hasLength(1));

    await tester.tap(find.text('School calendar'));
    await tester.pumpAndSettle();
    expect(opened, [Uri.parse('https://maple-elem.example/calendar')]);
  });

  testWidgets('an address that isn\'t https is not opened', (tester) async {
    await launch(tester, FakeServer({
      'GET /api/memberships': (_) => {'data': []},
      'GET $_path': (_) => pages(districtLinks: [link('Old site', 'http://old.maple.example/')]),
    }, role: 'teacher'));
    await openPages(tester);

    await tester.tap(find.text('Old site'));
    await tester.pumpAndSettle();
    expect(opened, isEmpty);
    expect(find.textContaining('isn\'t a secure https address'), findsOneWidget);
  });

  testWidgets('no pages yet: says so, and tells an editor where to add them', (tester) async {
    await launch(tester, FakeServer({
      'GET /api/memberships': (_) => {'data': []},
      'GET $_path': (_) => pages(district: null, schools: [
            {'id': 's1', 'name': 'Maple Elementary', 'mine': true, 'canEdit': true, 'links': []},
          ]),
    }, role: 'principal'));
    await openPages(tester);

    expect(find.text('Your district'), findsOneWidget);
    expect(find.text('No pages added yet.'), findsNWidgets(2));
    expect(find.text('Add or change pages on the EduOS website (Account, District and school pages).'), findsOneWidget);
  });

  testWidgets('no pages yet, read-only: no editing line', (tester) async {
    await launch(tester, FakeServer({
      'GET /api/memberships': (_) => {'data': []},
      'GET $_path': (_) => pages(),
    }, role: 'parent'));
    await openPages(tester);

    expect(find.text('No pages added yet.'), findsOneWidget);
    expect(find.textContaining('Add or change pages'), findsNothing);
  });

  test('only https addresses with a host pass the check', () {
    expect(DistrictPagesScreen.safeUrl('https://www.maple.example/board'), Uri.parse('https://www.maple.example/board'));
    for (final bad in ['http://www.maple.example/', 'javascript:alert(1)', 'https://', 'https://user:pw@maple.example/', 'ftp://maple.example/']) {
      expect(DistrictPagesScreen.safeUrl(bad), isNull, reason: bad);
    }
  });
}
