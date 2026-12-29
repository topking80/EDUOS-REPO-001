import 'package:eduos_mobile_branding/ui/screens/work_page.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final facility = {'domain': 'facilities', 'school_id': 's1', 'status': 'open', 'id': 'repair'};
  WorkPage active() => WorkPage(center: true, domain: 'facilities', schoolId: 's1');

  test('active filters apply before both list limits and history remains reachable', () {
    for (final center in [true, false]) {
      final work = WorkPage(center: center, domain: 'facilities');
      final url = Uri.parse(work.path);
      expect(url.path, center ? '/api/school-operations/command-center' : '/api/school-operations/facilities');
      final query = url.queryParameters;
      expect(query, {if (center) 'domain': 'facilities', 'status': 'active', 'limit': '50', 'offset': '0'});
      final all = [
        for (int i = 0; i < (center ? 250 : 100); i++)
          {...facility, 'id': 'old$i', if (center) 'domain': 'meal_service' else 'status': 'completed'},
        facility,
      ];
      final selected = all.where((r) => r['domain'] == (query['domain'] ?? 'facilities') &&
          (query['status'] != 'active' || r['status'] == 'open')).take(50).toList();
      work.append({
        'data': center ? {'work': selected} : selected,
        'page': {'offset': 0, 'limit': 50, 'returned': selected.length, 'nextOffset': null},
      });
      expect(work.rows.single['id'], 'repair');
      expect(work.next, isNull);
    }
    for (final status in ['open', 'in_progress', 'completed', 'cancelled']) {
      final history = WorkPage(center: false, domain: 'facilities', status: status);
      expect(Uri.parse(history.path).queryParameters['status'], status);
      history.append({'data': [{...facility, 'status': status}]});
      expect(history.rows.single['status'], status);
    }
  });

  test('wrong scope, filter, duplicate or corrupt continuation never commits a partial batch', () {
    final work = active();
    final meta = {'offset': 0, 'limit': 50, 'returned': 1, 'nextOffset': null};
    for (final row in [
      {...facility, 'school_id': 's2'},
      {...facility, 'domain': 'meal_service'},
      {...facility, 'status': 'completed'},
      facility,
    ]) {
      expect(() => work.append({
        'data': {'work': [facility, identical(row, facility) ? row : {...row, 'id': 'other'}]},
        'page': {...meta, 'returned': 2},
      }), throwsFormatException);
    }
    for (final bad in [{'offset': 50}, {'returned': 0}, {'nextOffset': 1}]) {
      expect(() => work.append({'data': {'work': [facility]}, 'page': {...meta, ...bad}}), throwsFormatException);
    }
    expect(work.rows, isEmpty);
    expect(work.next, 0);
  });

  test('a legacy empty prefix cannot confirm there is no work', () {
    final work = active()..append({'data': {'work': [{...facility, 'domain': 'meal_service'}]}});
    expect(work.rows, isEmpty);
    expect(work.legacy, isTrue);
    expect(work.next, isNull);
  });
}
