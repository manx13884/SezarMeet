import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';
import 'package:sezarmeet_app/whiteboard/inkzero_engine.dart';

void main() {
  testWidgets('InkZero hot path triggers zero static rebuilds during 200Hz pen stroke', (tester) async {
    final controller = InkZeroController();

    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: Scaffold(
          body: SizedBox(
            width: 800,
            height: 600,
            child: InkZeroCanvasSurface(controller: controller),
          ),
        ),
      ),
    );

    await tester.pump();
    final initialStaticRebuilds = controller.rebuildCountForTest;
    expect(initialStaticRebuilds, 1);

    // Simulate 200 Hz stylus stroke (60 samples over 300ms)
    controller.onPointerDown(const PenSample(x: 50, y: 50, pressure: 0.4, timestampUs: 0));
    final batch = List<PenSample>.generate(
      60,
      (i) => PenSample(
        x: 50.0 + i * 6.0,
        y: 50.0 + (i % 7) * 4.0,
        pressure: 0.3 + (i % 10) * 0.06,
        timestampUs: (i + 1) * 5000,
      ),
    );
    for (final sample in batch) {
      controller.onPointerMoveBatch([sample]);
    }
    await tester.pump();

    // Static layer MUST NOT have rebuilt while pen is moving!
    expect(controller.rebuildCountForTest, initialStaticRebuilds);
    expect(controller.activePoints.length, 61);
    expect(controller.predictedPoint, isNotNull);

    // Commit stroke => static layer rebuilds exactly once.
    controller.onPointerUp();
    await tester.pump();
    expect(controller.rebuildCountForTest, initialStaticRebuilds + 1);
    expect(controller.committedStrokes.length, 1);

    controller.dispose();
  });

  test('InkZero Pen 1 auto-swaps black/white on canvas theme flip', () {
    final c = InkZeroController();
    expect(c.penColors[0], InkZeroConstants.chalkWhite);
    expect(c.penColors[1], InkZeroConstants.penRed);
    expect(c.penColors[2], InkZeroConstants.penGreen);
    expect(c.penWidths, everyElement(InkZeroConstants.sizePresets[2]));
    c.setDarkCanvas(false);
    expect(c.penColors[0], InkZeroConstants.inkBlack);
    c.setDarkCanvas(true);
    expect(c.penColors[0], InkZeroConstants.chalkWhite);
    c.dispose();
  });
}
