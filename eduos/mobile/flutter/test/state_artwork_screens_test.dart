import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:eduos_mobile_branding/ui/screens/state_artwork_screens.dart';

void main() {
  test('districtPickStates covers 50 states plus 5 territories with unique codes and sheets', () {
    expect(districtPickStatesOnly.length, 50);
    expect(districtPickStates.length, 55);
    expect(districtPickStates.map((s) => s.code).toSet().length, 55);
    expect(districtPickStates.map((s) => s.sheet).toSet().length, 55);
    expect(districtPickStatesOnly.any((s) => s.code == 'WY'), isTrue);
    for (final code in const ['AS', 'GU', 'MP', 'PR', 'VI']) {
      expect(districtPickStates.any((s) => s.code == code), isTrue);
      expect(districtPickStatesOnly.any((s) => s.code == code), isFalse);
    }
  });

  testWidgets('StatePickerScreen shows territories and states and navigates', (tester) async {
    tester.view.physicalSize = const Size(800, 3600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: StatePickerScreen()));
    await tester.pump();

    expect(find.text('Select your state or territory'), findsOneWidget);
    expect(find.text('Puerto Rico'), findsOneWidget);
    expect(find.text('California'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Wyoming'), 300);
    await tester.pumpAndSettle();
    expect(find.text('Wyoming'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('State index (50 states and D.C.)'), 300);
    await tester.pumpAndSettle();
    expect(find.text('State index (50 states and D.C.)'), findsOneWidget);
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
    expect(find.text('State index (50 states and D.C.)'), findsOneWidget);
    expect(find.text('Select a district'), findsOneWidget);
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
    expect(find.text('State index (50 states and D.C.)'), findsOneWidget);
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
    expect(find.text('State index (50 states and D.C.)'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Image && w.semanticLabel == 'Texas select a district artwork'), findsOneWidget);
  });

  testWidgets('DistrictPickerScreen renders Wyoming', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: DistrictPickerScreen(stateCode: 'WY')));
    await tester.pump();

    expect(find.text('Wyoming: select a district'), findsOneWidget);
    expect(find.text('Wyoming in state index'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Image && w.semanticLabel == 'Wyoming select a district artwork'), findsOneWidget);
  });

  for (final territory in territories) {
    testWidgets('DistrictPickerScreen avoids unsupported state index for ${territory.code}', (tester) async {
      tester.view.physicalSize = const Size(800, 2600);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(MaterialApp(home: DistrictPickerScreen(stateCode: territory.code)));
      await tester.pump();

      expect(find.text('${territory.name}: select a district'), findsOneWidget);
      expect(find.text('${territory.name} in state index'), findsNothing);
      expect(find.text('State index (50 states and D.C.)'), findsOneWidget);
      expect(find.textContaining('The state index does not yet cover this territory.'), findsOneWidget);
      final artwork = districtPickByCode(territory.code);
      expect(find.byWidgetPredicate((w) => w is Image && w.semanticLabel == artwork.alt), findsOneWidget);
    });
  }
}
