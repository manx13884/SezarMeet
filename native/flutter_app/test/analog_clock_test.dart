import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sezarmeet_app/clock/analog_clock.dart';

void main() {
  testWidgets('All 6 analog clock models render cleanly', (tester) async {
    expect(ClockModelSpec.all.length, 6);
    for (final spec in ClockModelSpec.all) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Center(
              child: SezarAnalogClock(modelId: spec.id, size: 140),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byType(SezarAnalogClock), findsOneWidget);
    }
  });
}
