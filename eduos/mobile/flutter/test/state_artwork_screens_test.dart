import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:eduos_mobile_branding/ui/screens/state_artwork_screens.dart';

void main() {
  testWidgets('StatePickerScreen shows territories and states and navigates', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: StatePickerScreen()));
    await tester.pump();

    expect(find.text('Select your state or territory'), findsOneWidget);
    expect(find.text('Puerto Rico'), findsOneWidget);
    expect(find.text('California'), findsOneWidget);
    expect(find.text('All states and territories index'), findsOneWidget);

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
}
