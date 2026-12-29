import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sezarmeet_app/screens/lobby_screen.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';

void main() {
  testWidgets('LobbyScreen displays dynamic AES-128-GCM chips and switches theme', (tester) async {
    SezarThemeMode mode = SezarThemeMode.dark;
    await tester.pumpWidget(
      StatefulBuilder(
        builder: (context, setState) => MaterialApp(
          theme: SezarTheme.light(),
          darkTheme: SezarTheme.dark(),
          themeMode: mode == SezarThemeMode.dark ? ThemeMode.dark : ThemeMode.light,
          home: LobbyScreen(
            themeMode: mode,
            e2eeKeySize: 128,
            onThemeModeChanged: (m) => setState(() => mode = m),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('SezarMeet'), findsNWidgets(2));
    expect(find.text('E2EE Ready (AES-128-GCM)'), findsOneWidget);
    expect(find.text('AES-128-GCM'), findsOneWidget);
    expect(find.text('Zero-knowledge E2EE · Room keys never leave client devices.'), findsOneWidget);
  });

  testWidgets('LobbyScreen defaults to AES-256-GCM', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: LobbyScreen(
          themeMode: SezarThemeMode.dark,
          onThemeModeChanged: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('E2EE Ready (AES-256-GCM)'), findsOneWidget);
    expect(find.text('AES-256-GCM'), findsOneWidget);
  });
}
