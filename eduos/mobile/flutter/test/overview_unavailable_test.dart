// APP-04: a dashboard feed that fails must not read as a healthy zero.
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, launch;

void main() {
  testWidgets('APP-04 during failover the refused counts say Unavailable with no Retry', (tester) async {
    Object refused(_) => http.Response('{"error":"not_available_during_failover"}', 503);
    await launch(tester, FakeServer({
      'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary'}},
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/christie/review': refused,
      'GET /api/comms/reports': refused,
      'GET /api/learning/approvals': refused,
    }, role: 'principal'));
    expect(find.text('Unavailable'), findsNWidgets(3));
    expect(find.text('Retry counts'), findsNothing);
  });

  testWidgets('APP-04 one refused count does not hide Retry for another that failed', (tester) async {
    await launch(tester, FakeServer({
      'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary'}},
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/christie/review': (_) => http.Response('{"error":"not_available_during_failover"}', 503),
      'GET /api/comms/reports': (_) => http.Response('{"error":"internal_error"}', 500),
      'GET /api/learning/approvals': (_) => {'data': {'lessons': [], 'sources': [], 'skills': []}},
    }, role: 'principal'));
    expect(find.text('Unavailable'), findsNWidgets(2));
    expect(find.text('Retry counts'), findsOneWidget);
  });

  testWidgets('APP-04 failed counts say Unavailable, and Retry reads them again', (tester) async {
    var failing = true;
    Object answer(Object data) => failing ? http.Response('{"error":"internal_error"}', 500) : {'data': data};
    await launch(tester, FakeServer({
      'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 12, 'pending_invitations': 0}},
      'GET /api/transport/today': (_) => answer({'routes': []}),
      'GET /api/christie/review': (_) => answer([]),
      'GET /api/comms/reports': (_) => answer([]),
      'GET /api/learning/approvals': (_) => answer({'lessons': [], 'sources': [], 'skills': []}),
    }, role: 'principal'));
    expect(find.text('Unavailable'), findsNWidgets(3));
    expect(find.text('Bus status unavailable.'), findsOneWidget);

    failing = false;
    await tester.tap(find.text('Retry counts'));
    await tester.pumpAndSettle();
    expect(find.text('Unavailable'), findsNothing);
    expect(find.text('0 bus runs today · 0 of 0 riders on board now'), findsOneWidget);
    expect(find.text('Retry counts'), findsNothing);
  });
}
