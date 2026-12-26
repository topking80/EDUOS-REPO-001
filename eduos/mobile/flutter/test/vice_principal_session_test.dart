import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:flutter_test/flutter_test.dart';

// A vice principal's /api/me says role 'principal' (src/auth.js authorityRole)
// and keeps the membership in membershipRole. Audit 12 December 2026, FLT-1.
void main() {
  test('a vice principal session acts as principal but shows as vice principal', () {
    final me = Me.fromJson({'userId': 'u1', 'role': 'principal', 'membershipRole': 'vice_principal', 'districtId': 'd1', 'schoolId': 's1'});
    expect(me.role, 'principal');
    expect(me.isVicePrincipal, isTrue);
    expect(me.viewRole, 'vice_principal');
  });

  test('a principal, and an older server without membershipRole, are not vice principals', () {
    final principal = Me.fromJson({'userId': 'u1', 'role': 'principal', 'membershipRole': 'principal', 'districtId': 'd1'});
    final older = Me.fromJson({'userId': 'u1', 'role': 'teacher', 'districtId': 'd1'});
    expect(principal.isVicePrincipal, isFalse);
    expect(principal.viewRole, 'principal');
    expect(older.membershipRole, 'teacher');
    expect(older.viewRole, 'teacher');
  });

  test("vice principal tabs come first, then the principal's, each once", () {
    final ids = [for (final t in tabsFor('vice_principal')) t.id];
    expect(ids, [
      for (final t in roleTabs['vice_principal']!) t.id,
      for (final t in roleTabs['principal']!) if (!roleTabs['vice_principal']!.any((v) => v.id == t.id)) t.id,
    ]);
    expect(ids.toSet().length, ids.length);
    expect(ids, containsAll(['operations', 'attendance', 'safety', 'overview', 'pickup', 'transport', 'budgets', 'payables', 'grants', 'alerts']));
    expect([for (final t in tabsFor('vice_principal', tv: true)) t.id], isNot(contains('attendance')));
    expect(tabsFor('principal'), roleTabs['principal']);
  });
}
