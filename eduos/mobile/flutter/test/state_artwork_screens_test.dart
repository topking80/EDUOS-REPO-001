import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:eduos_mobile_branding/ui/screens/state_artwork_screens.dart';

void main() {
  test('districtPickStates covers 49 states with unique codes and sheets', () {
    expect(districtPickStates.length, 49);
    expect(districtPickStates.map((s) => s.code).toSet().length, 49);
    expect(districtPickStates.map((s) => s.sheet).toSet().length, 49);
  });

  testWidgets('StatePickerScreen shows territories and states and navigates', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: StatePickerScreen()));
    await tester.pump();

    expect(find.text('Select your state or territory'), findsOneWidget);
    expect(find.text('Puerto Rico'), findsOneWidget);
    expect(find.text('California'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('All states and territories index'), 300);
    await tester.pumpAndSettle();
    expect(find.text('All states and territories index'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Puerto Rico'), -300);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Puerto Rico'));
    await tester.pumpAndSettle();
    expect(find.text('Puerto Rico home'), findsOneWidget);
  });

  testWidgets('TerritoryHomeScreen shows artwork and closest real actions', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: TerritoryHomeScreen(territoryId: 'gu')));
    await tester.pump();

    expect(find.text('Guam home'), findsOneWidget);
    expect(find.text('States and territories index'), findsOneWidget);
    expect(find.text('School notices and calendar'), findsOneWidget);
    expect(find.text('Help'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Image && w.semanticLabel == 'Guam home screen artwork'), findsOneWidget);
  });

  testWidgets('DistrictPickerScreen shows artwork and state index action', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: DistrictPickerScreen(stateCode: 'CA')));
    await tester.pump();

    expect(find.text('California: select a district'), findsOneWidget);
    expect(find.text('California in state index'), findsOneWidget);
    expect(find.text('All states and territories index'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Image && w.semanticLabel == 'California select a district artwork'), findsOneWidget);
  });

  testWidgets('DistrictPickerScreen renders a newly added Texas state', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: DistrictPickerScreen(stateCode: 'TX')));
    await tester.pump();

    expect(find.text('Texas: select a district'), findsOneWidget);
    expect(find.text('Texas in state index'), findsOneWidget);
    expect(find.text('All states and territories index'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Image && w.semanticLabel == 'Texas select a district artwork'), findsOneWidget);
  });
}
