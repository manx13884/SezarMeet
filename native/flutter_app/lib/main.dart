import 'package:material_ui/material_ui.dart';
import 'screens/lobby_screen.dart';
import 'theme/sezar_theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SezarMeetApp());
}

class SezarMeetApp extends StatefulWidget {
  const SezarMeetApp({super.key});

  @override
  State<SezarMeetApp> createState() => _SezarMeetAppState();
}

class _SezarMeetAppState extends State<SezarMeetApp> {
  SezarThemeMode _themeMode = SezarThemeMode.dark;

  ThemeMode get _flutterThemeMode {
    switch (_themeMode) {
      case SezarThemeMode.dark:
        return ThemeMode.dark;
      case SezarThemeMode.light:
        return ThemeMode.light;
      case SezarThemeMode.system:
        return ThemeMode.system;
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'SezarMeet',
      debugShowCheckedModeBanner: false,
      themeMode: _flutterThemeMode,
      theme: SezarTheme.light(),
      darkTheme: SezarTheme.dark(),
      home: LobbyScreen(
        themeMode: _themeMode,
        onThemeModeChanged: (m) => setState(() => _themeMode = m),
      ),
    );
  }
}
