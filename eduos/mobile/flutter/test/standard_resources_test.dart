// LRN-01: a teacher finds the catalog resources approved for a state
// standard; a family gets no way in.
import 'package:eduos_mobile_branding/ui/screens/standard_resources_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch;

void main() {
  const sets = '/api/learning/state-standard-sets';
  Map<String, Handler> server() => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET $sets': (_) => {'data': [
              {'id': 'ss1', 'state_code': 'TX', 'subject': 'Math', 'title': 'TEKS Math', 'version': '2025', 'status': 'published'},
              {'id': 'ss0', 'state_code': 'TX', 'subject': 'Math', 'title': 'TEKS Math draft', 'version': '2026', 'status': 'draft'},
            ]},
        'GET $sets/ss1': (_) => {'data': {'id': 'ss1', 'status': 'published', 'standards': [
              {'id': 'st1', 'code': '3.4A', 'grade_level': '3', 'description': 'Multiply within 100.'},
              {'id': 'st2', 'code': '3.4B', 'grade_level': '3', 'description': 'Divide within 100.'},
            ]}},
        'GET /api/state-standards/st1/resources': (_) => {'data': [
              {'id': 'lr1', 'title': 'Fractions picture book', 'type': 'ebook', 'grades': ['2', '4'], 'source': {'name': 'Open Library'}, 'license': {'name': 'CC BY 4.0'}},
            ]},
        'GET /api/state-standards/st2/resources': (_) => {'data': []},
      };

  Finder screenList() => find.descendant(of: find.byType(StandardResourcesScreen), matching: find.byType(Scrollable)).first;

  Future<void> pick(WidgetTester tester, String label, String item) async {
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, label));
    await tester.pumpAndSettle();
    await tester.tap(find.text(item).last);
    await tester.pumpAndSettle();
  }

  testWidgets('a teacher picks a state standard and sees the resources approved for it', (tester) async {
    final fake = FakeServer(server(), role: 'teacher');
    await launch(tester, fake);
    await tester.scrollUntilVisible(find.text('Find resources'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Find resources'));
    await tester.pumpAndSettle();
    expect(find.text('TEKS Math draft (TX Math, 2026)'), findsNothing, reason: 'only published sets');
    expect(fake.sent('GET', '/api/state-standards/st1/resources'), isEmpty);

    await pick(tester, 'State standard', '3.4A · Multiply within 100.');
    expect(find.text('Fractions picture book'), findsOneWidget);
    expect(find.text('E-book · Grades 2–4 · Open Library · CC BY 4.0'), findsOneWidget);

    await pick(tester, 'State standard', '3.4B · Divide within 100.');
    await tester.scrollUntilVisible(find.text('No approved resources teach this standard yet.'), 300, scrollable: screenList());
    expect(find.text('Fractions picture book'), findsNothing);
  });

  testWidgets('a family gets no way in', (tester) async {
    final fake = FakeServer(server(), role: 'parent');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Find resources'), findsNothing);
    expect(fake.sent('GET', sets), isEmpty);
  });
}
