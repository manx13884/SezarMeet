import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_icon.dart';
import '../widgets/sezar_select.dart';
import '../widgets/sezar_titlebar.dart';

/// Exact 1:1 Lobby shell matching `desktop/src/renderer/index.html` (`v4.0.0`).
/// Ready for Phase 2 Rust FFI wiring (`ApiClient`, `EventsWs`, `Keystore`).
class LobbyScreen extends StatefulWidget {
  final SezarThemeMode themeMode;
  final ValueChanged<SezarThemeMode> onThemeModeChanged;
  final int e2eeKeySize;

  const LobbyScreen({
    super.key,
    required this.themeMode,
    required this.onThemeModeChanged,
    this.e2eeKeySize = 256,
  });

  @override
  State<LobbyScreen> createState() => _LobbyScreenState();
}

class _LobbyScreenState extends State<LobbyScreen> {
  final TextEditingController _serverCtrl = TextEditingController(text: 'https://webinar.example.com');
  String _selectedMic = 'default';
  String _selectedCam = 'default';
  String _engine = 'livekit';
  bool _micOn = true;
  bool _camOn = false;

  @override
  void dispose() {
    _serverCtrl.dispose();
    super.dispose();
  }

  String get _cipherLabel => widget.e2eeKeySize == 128 ? 'AES-128-GCM' : 'AES-256-GCM';

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Scaffold(
      backgroundColor: c.bgBase,
      body: Column(
        children: [
          SezarTitleBar(
            brand: 'SezarMeet',
            onMinimize: () {},
            onToggleMaximize: () {},
            onClose: () {},
          ),
          Expanded(
            child: Center(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 900),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // Lobby Header (exact match to `.lobby-header`, responsive)
                      Row(
                        children: [
                          Container(
                            width: 30,
                            height: 30,
                            decoration: BoxDecoration(
                              color: c.accentSoft,
                              borderRadius: BorderRadius.circular(7),
                              border: Border.all(color: c.accentBorder),
                            ),
                            alignment: Alignment.center,
                            child: Image.asset('assets/branding/tray.png', width: 18, height: 18),
                          ),
                          const SizedBox(width: 9),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('SezarMeet', overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleLarge),
                                Text(
                                  'Native Zero-Knowledge Webinar Client',
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(color: c.textMuted, fontSize: 11.0),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Flexible(
                            fit: FlexFit.loose,
                            child: Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              alignment: WrapAlignment.end,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                SezarStatusChip(
                                  label: 'E2EE Ready ($_cipherLabel)',
                                  variant: SezarChipVariant.ok,
                                ),
                                SezarButton(
                                  compact: true,
                                  onPressed: () {
                                    final next = c.isDark ? SezarThemeMode.light : SezarThemeMode.dark;
                                    widget.onThemeModeChanged(next);
                                  },
                                  child: SezarIcon(
                                    c.isDark ? 'wb_sun' : 'wb_moon',
                                    size: 13,
                                    color: c.textMuted,
                                  ),
                                ),
                                SezarButton(
                                  compact: true,
                                  onPressed: () {},
                                  child: SezarIcon('ui_08_lobby-settings-btn', size: 13, color: c.textMuted),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),

                      // Two-column Lobby Grid (1.08fr : 0.92fr matching `.lobby-grid`)
                      LayoutBuilder(
                        builder: (ctx, box) {
                          final wide = box.maxWidth >= 700;
                          final preview = _buildPreviewPanel(c);
                          final join = _buildConnectPanel(c);
                          if (!wide) {
                            return Column(
                              children: [preview, const SizedBox(height: 12), join],
                            );
                          }
                          return Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(flex: 108, child: preview),
                              const SizedBox(width: 12),
                              Expanded(flex: 92, child: join),
                            ],
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildPreviewPanel(SezarColors c) {
    return SezarPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AspectRatio(
            aspectRatio: 16 / 9,
            child: Container(
              decoration: BoxDecoration(
                color: c.bgVideo,
                borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                border: Border.all(color: c.borderSubtle),
              ),
              child: Stack(
                alignment: Alignment.center,
                children: [
                  Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SezarIcon('ui_09_preview-placeholder', size: 32, color: const Color(0xFF475569)),
                      const SizedBox(height: 6),
                      Text(
                        _camOn ? 'Camera ready' : 'Camera off',
                        style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5),
                      ),
                    ],
                  ),
                  Positioned(
                    bottom: 10,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        SezarButton(
                          compact: true,
                          active: _micOn,
                          onPressed: () => setState(() => _micOn = !_micOn),
                          child: SezarIcon('ui_10_preview-mic-btn', size: 13),
                        ),
                        const SizedBox(width: 6),
                        SezarButton(
                          compact: true,
                          active: _camOn,
                          onPressed: () => setState(() => _camOn = !_camOn),
                          child: SezarIcon('ui_11_preview-cam-btn', size: 13),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Microphone', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _selectedMic,
                      options: const [
                        SezarSelectOption(value: 'default', label: 'Default microphone', group: 'Audio Input'),
                      ],
                      onChanged: (v) => setState(() => _selectedMic = v),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Camera', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _selectedCam,
                      options: const [
                        SezarSelectOption(value: 'default', label: 'Default camera', group: 'Video'),
                      ],
                      onChanged: (v) => setState(() => _selectedCam = v),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              const SezarStatusChip(label: 'Auto (UDP Direct)', tiny: true),
              SezarStatusChip(label: _cipherLabel, tiny: true),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildConnectPanel(SezarColors c) {
    return SezarPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Connect', style: TextStyle(color: c.textMuted, fontSize: 11.0, fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          Text('Server URL', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
          const SizedBox(height: 4),
          SezarInput(
            controller: _serverCtrl,
            mono: true,
            hint: 'https://webinar.example.com',
          ),
          const SizedBox(height: 10),
          Text('Protocol', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
          const SizedBox(height: 4),
          SezarSegTabs<String>(
            value: _engine,
            items: const [
              ('livekit', 'LiveKit', true),
              ('turn', 'TURN', true),
            ],
            onChanged: (v) => setState(() => _engine = v),
          ),
          const SizedBox(height: 12),
          SezarButton(
            variant: SezarButtonVariant.primary,
            onPressed: () {},
            child: const Center(child: Text('Connect to Server')),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              SezarIcon('ui_16_e2ee-badge-btn', size: 13, color: c.accentText),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  'Zero-knowledge E2EE · $_cipherLabel.',
                  style: TextStyle(color: c.textDim, fontSize: 11.0),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
