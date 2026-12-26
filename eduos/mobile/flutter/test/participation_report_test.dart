// ATH-15: the athletic participation report shows counts only, says
// "Fewer than 10" where the server hides a count, asks for the school year
// that is picked, and gives a teacher who isn't the athletic director no way in.
import 'package:eduos_mobile_branding/ui/screens/participation_report_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch;

void main() {
  const path = '/api/athletics/participation-report';
  Map<String, Object?> counts(int? participants) => {
        'participants': {'count': participants, 'suppressed': participants == null},
        'approvedTeamRegistrations': 3, 'contestsScheduled': 12, 'contestsVerified': 9, 'forfeits': 1, 'contestsCancelled': 2,
        'contestsWithApprovedOfficials': 10, 'stateEntriesConfirmed': 1, 'statePlacements': 1, 'nationalEntriesConfirmed': 0, 'nationalPlacements': 0,
      };
  Map<String, Handler> server({required bool director}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}, {'id': 's2', 'name': 'Oak Middle'}]},
        'GET $path': (r) => {'data': {
              'districtId': 'd1',
              'schools': [{'schoolId': 's1', ...counts(41)}, {'schoolId': 's2', ...counts(null)}],
              if (r.url.queryParameters['schoolId'] == null) 'districtTotal': counts(null),
            }},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Participation report'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Participation report'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent sees counts per school, hidden small counts and the district total', (tester) async {
    final fake = FakeServer(server(director: false), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    final year = schoolYearOf(DateTime.now());
    expect(fake.sent('GET', path).single.url.queryParameters, {'schoolYear': year});
    expect(find.text('Maple Elementary'), findsWidgets);
    expect(find.text('41'), findsOneWidget);
    expect(find.text('Fewer than 10'), findsWidgets);
    await tester.scrollUntilVisible(find.text('District total'), 300, scrollable: find.descendant(of: find.byType(ParticipationReportScreen), matching: find.byType(Scrollable)).first);
    expect(find.text('District total'), findsOneWidget);
  });

  testWidgets('a past year says its roster count is today\'s', (tester) async {
    final fake = FakeServer(server(director: false), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    final first = int.parse(schoolYearOf(DateTime.now()).substring(0, 4)), past = '${first - 1}-$first';
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text(past).last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', path).last.url.queryParameters, {'schoolYear': past});
    expect(find.text('Students on today\'s rosters'), findsWidgets);
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Participation report'), findsNothing);
    expect(find.byType(ParticipationReportEntry), findsOneWidget);
    expect(fake.sent('GET', path), isEmpty);
  });
}
