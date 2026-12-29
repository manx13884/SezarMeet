import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_select.dart';

class SezarAppSettings {
  final String serverUrl;
  final SezarThemeMode themeMode;
  final String transportOverride; // '', 'auto', 'tcp', 'tls'
  final String screenQuality; // 'low', 'medium', 'high'
  final String mirrorShield; // 'off', 'blur', 'brand'
  final bool minimizeToTray;
  final bool forceTransport;
  final String defaultTransport;

  const SezarAppSettings({
    required this.serverUrl,
    required this.themeMode,
    this.transportOverride = '',
    this.screenQuality = 'high',
    this.mirrorShield = 'blur',
    this.minimizeToTray = false,
    this.forceTransport = false,
    this.defaultTransport = 'auto',
  });

  SezarAppSettings copyWith({
    String? serverUrl,
    SezarThemeMode? themeMode,
    String? transportOverride,
    String? screenQuality,
    String? mirrorShield,
    bool? minimizeToTray,
  }) {
    return SezarAppSettings(
      serverUrl: serverUrl ?? this.serverUrl,
      themeMode: themeMode ?? this.themeMode,
      transportOverride: transportOverride ?? this.transportOverride,
      screenQuality: screenQuality ?? this.screenQuality,
      mirrorShield: mirrorShield ?? this.mirrorShield,
      minimizeToTray: minimizeToTray ?? this.minimizeToTray,
      forceTransport: forceTransport,
      defaultTransport: defaultTransport,
    );
  }
}

Future<void> showSettingsModal(
  BuildContext context, {
  required SezarAppSettings initial,
  required bool signedIn,
  required ValueChanged<SezarAppSettings> onSave,
  Future<String?> Function(String currentPw, String newPw)? onChangePassword,
  Future<void> Function()? onLogout,
  String? userDisplayName,
  String? userAvatarBase64,
  Future<String?> Function()? onUploadAvatar,
  Future<String?> Function()? onDeleteAvatar,
}) {
  return showDialog<void>(
    context: context,
    barrierColor: SezarColors.of(context).overlayBg,
    builder: (_) => _SettingsDialog(
      initial: initial,
      signedIn: signedIn,
      onSave: onSave,
      onChangePassword: onChangePassword,
      onLogout: onLogout,
      userDisplayName: userDisplayName,
      userAvatarBase64: userAvatarBase64,
      onUploadAvatar: onUploadAvatar,
      onDeleteAvatar: onDeleteAvatar,
    ),
  );
}

class _SettingsDialog extends StatefulWidget {
  final SezarAppSettings initial;
  final bool signedIn;
  final ValueChanged<SezarAppSettings> onSave;
  final Future<String?> Function(String, String)? onChangePassword;
  final Future<void> Function()? onLogout;
  final String? userDisplayName;
  final String? userAvatarBase64;
  final Future<String?> Function()? onUploadAvatar;
  final Future<String?> Function()? onDeleteAvatar;

  const _SettingsDialog({
    required this.initial,
    required this.signedIn,
    required this.onSave,
    this.onChangePassword,
    this.onLogout,
    this.userDisplayName,
    this.userAvatarBase64,
    this.onUploadAvatar,
    this.onDeleteAvatar,
  });

  @override
  State<_SettingsDialog> createState() => _SettingsDialogState();
}

class _SettingsDialogState extends State<_SettingsDialog> {
  late TextEditingController _serverCtrl;
  final TextEditingController _curPwCtrl = TextEditingController();
  final TextEditingController _newPwCtrl = TextEditingController();
  late SezarAppSettings _cfg;
  String? _pwMsg;
  bool _pwErr = false;

  @override
  void initState() {
    super.initState();
    _cfg = widget.initial;
    _serverCtrl = TextEditingController(text: _cfg.serverUrl);
  }

  @override
  void dispose() {
    _serverCtrl.dispose();
    _curPwCtrl.dispose();
    _newPwCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return SezarModalShell(
      title: 'Settings',
      maxWidth: 460,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _lbl(c, 'Server URL'),
          const SizedBox(height: 4),
          SezarInput(controller: _serverCtrl, mono: true, hint: 'https://webinar.example.com'),
          const SizedBox(height: 12),

          _lbl(c, 'Appearance'),
          const SizedBox(height: 4),
          SezarSegTabs<SezarThemeMode>(
            value: _cfg.themeMode,
            items: const [
              (SezarThemeMode.system, 'System', true),
              (SezarThemeMode.dark, 'Dark', true),
              (SezarThemeMode.light, 'Light', true),
            ],
            onChanged: (m) => setState(() => _cfg = _cfg.copyWith(themeMode: m)),
          ),
          const SizedBox(height: 12),

          _lbl(c, 'Transport Override'),
          const SizedBox(height: 4),
          SezarSelect<String>(
            compact: true,
            value: _cfg.transportOverride,
            options: const [
              SezarSelectOption(value: '', label: 'Server Default'),
              SezarSelectOption(value: 'auto', label: 'Auto (UDP Direct + Fallback)'),
              SezarSelectOption(value: 'tcp', label: 'TCP Only'),
              SezarSelectOption(value: 'tls', label: 'TLS / DTLS Encapsulated'),
            ],
            onChanged: (v) => setState(() => _cfg = _cfg.copyWith(transportOverride: v)),
          ),
          if (_cfg.forceTransport) ...[
            const SizedBox(height: 4),
            Text(
              'Server policy enforces ${_cfg.defaultTransport.toUpperCase()}.',
              style: TextStyle(color: c.warnText, fontSize: 10.5),
            ),
          ],
          const SizedBox(height: 12),

          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _lbl(c, 'Screen Share Quality'),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _cfg.screenQuality,
                      options: const [
                        SezarSelectOption(value: 'low', label: 'Low (720p · 10fps)'),
                        SezarSelectOption(value: 'medium', label: 'Medium (720p · 15fps)'),
                        SezarSelectOption(value: 'high', label: 'High (1080p · 15–30fps)'),
                      ],
                      onChanged: (v) => setState(() => _cfg = _cfg.copyWith(screenQuality: v)),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _lbl(c, 'Mirror Shield'),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _cfg.mirrorShield,
                      options: const [
                        SezarSelectOption(value: 'off', label: 'Off'),
                        SezarSelectOption(value: 'blur', label: 'Blur Preview'),
                        SezarSelectOption(value: 'brand', label: 'SezarMEET Veil'),
                      ],
                      onChanged: (v) => setState(() => _cfg = _cfg.copyWith(mirrorShield: v)),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),

          Row(
            children: [
              Expanded(child: Text('Minimize to tray on close', style: TextStyle(color: c.text, fontSize: 12.0))),
              SezarSwitch(
                value: _cfg.minimizeToTray,
                onChanged: (v) => setState(() => _cfg = _cfg.copyWith(minimizeToTray: v)),
              ),
            ],
          ),

          if (widget.signedIn) ...[
            const SizedBox(height: 14),
            Divider(color: c.borderSubtle, height: 1),
            const SizedBox(height: 12),
            Row(
              children: [
                SezarAvatar(
                  displayName: widget.userDisplayName ?? 'User',
                  size: 38,
                  online: true,
                  base64Data: widget.userAvatarBase64,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Profile Avatar', style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600)),
                      Text('JPEG/PNG/WebP/GIF · max 4 MB', style: TextStyle(color: c.textDim, fontSize: 10.5)),
                    ],
                  ),
                ),
                if (widget.onUploadAvatar != null)
                  SezarButton(compact: true, onPressed: () async { await widget.onUploadAvatar!(); }, child: const Text('Upload')),
                if (widget.onDeleteAvatar != null) ...[
                  const SizedBox(width: 6),
                  SezarButton(compact: true, variant: SezarButtonVariant.ghost, onPressed: () async { await widget.onDeleteAvatar!(); }, child: const Text('Remove')),
                ],
              ],
            ),
            const SizedBox(height: 12),
            _lbl(c, 'Change Password'),
            const SizedBox(height: 4),
            Row(
              children: [
                Expanded(child: SezarInput(controller: _curPwCtrl, obscureText: true, hint: 'Current password')),
                const SizedBox(width: 8),
                Expanded(child: SezarInput(controller: _newPwCtrl, obscureText: true, hint: 'New (min. 8 chars)')),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                if (_pwMsg != null)
                  Expanded(
                    child: Text(_pwMsg!, style: TextStyle(color: _pwErr ? c.dangerText : c.accentText, fontSize: 11.0)),
                  )
                else
                  const Spacer(),
                SezarButton(
                  compact: true,
                  onPressed: widget.onChangePassword == null
                      ? null
                      : () async {
                          final err = await widget.onChangePassword!(_curPwCtrl.text, _newPwCtrl.text);
                          if (!mounted) return;
                          setState(() {
                            _pwErr = err != null;
                            _pwMsg = err ?? 'Password updated.';
                            if (err == null) {
                              _curPwCtrl.clear();
                              _newPwCtrl.clear();
                            }
                          });
                        },
                  child: const Text('Update Password'),
                ),
              ],
            ),
          ],

          const SizedBox(height: 14),
          Row(
            children: [
              if (widget.signedIn && widget.onLogout != null)
                SezarButton(
                  compact: true,
                  variant: SezarButtonVariant.danger,
                  onPressed: () async {
                    Navigator.of(context).pop();
                    await widget.onLogout!();
                  },
                  child: const Text('Sign out'),
                ),
              const Spacer(),
              SezarButton(
                compact: true,
                onPressed: () => Navigator.of(context).pop(),
                child: const Text('Cancel'),
              ),
              const SizedBox(width: 8),
              SezarButton(
                compact: true,
                variant: SezarButtonVariant.primary,
                onPressed: () {
                  widget.onSave(_cfg.copyWith(serverUrl: _serverCtrl.text.trim()));
                  Navigator.of(context).pop();
                },
                child: const Text('Save Settings'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _lbl(SezarColors c, String text) => Text(
        text,
        style: TextStyle(color: c.textMuted, fontSize: 11.0, fontWeight: FontWeight.w500),
      );
}
