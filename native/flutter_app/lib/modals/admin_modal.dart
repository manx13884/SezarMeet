import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_select.dart';

class AdminUserRow {
  final String id;
  final String username;
  final String displayName;
  final String role;
  final bool online;

  const AdminUserRow({
    required this.id,
    required this.username,
    required this.displayName,
    required this.role,
    required this.online,
  });

  factory AdminUserRow.fromJson(Map<String, dynamic> j) => AdminUserRow(
        id: j['id']?.toString() ?? '',
        username: j['username']?.toString() ?? '',
        displayName: j['displayName']?.toString() ?? '',
        role: j['role']?.toString() ?? 'user',
        online: j['online'] == true,
      );
}

/// Exact 1:1 `Admin · Users & Access` modal matching `v30_admin_modal.png`
/// with fixed self-refresh `Reset PW` action.
Future<void> showAdminModal(
  BuildContext context, {
  required String currentUserId,
  required List<AdminUserRow> initialUsers,
  required String initialPairingCode,
  required Future<String?> Function(String username, String displayName, String password, String role) onCreateUser,
  required Future<String?> Function(String userId, String newPassword) onResetPassword,
  required Future<String?> Function(String userId) onDeleteUser,
  required Future<(String?, String?)> Function() onRotatePairing,
  required Future<(List<AdminUserRow>, String)> Function() onRefresh,
}) {
  return showDialog<void>(
    context: context,
    barrierColor: SezarColors.of(context).overlayBg,
    builder: (_) => _AdminDialog(
      currentUserId: currentUserId,
      initialUsers: initialUsers,
      initialPairingCode: initialPairingCode,
      onCreateUser: onCreateUser,
      onResetPassword: onResetPassword,
      onDeleteUser: onDeleteUser,
      onRotatePairing: onRotatePairing,
      onRefresh: onRefresh,
    ),
  );
}

class _AdminDialog extends StatefulWidget {
  final String currentUserId;
  final List<AdminUserRow> initialUsers;
  final String initialPairingCode;
  final Future<String?> Function(String, String, String, String) onCreateUser;
  final Future<String?> Function(String, String) onResetPassword;
  final Future<String?> Function(String) onDeleteUser;
  final Future<(String?, String?)> Function() onRotatePairing;
  final Future<(List<AdminUserRow>, String)> Function() onRefresh;

  const _AdminDialog({
    required this.currentUserId,
    required this.initialUsers,
    required this.initialPairingCode,
    required this.onCreateUser,
    required this.onResetPassword,
    required this.onDeleteUser,
    required this.onRotatePairing,
    required this.onRefresh,
  });

  @override
  State<_AdminDialog> createState() => _AdminDialogState();
}

class _AdminDialogState extends State<_AdminDialog> {
  final TextEditingController _userCtrl = TextEditingController();
  final TextEditingController _nameCtrl = TextEditingController();
  final TextEditingController _pwCtrl = TextEditingController();
  String _role = 'user';
  late List<AdminUserRow> _users;
  late String _pairingCode;
  String? _statusMsg;
  bool _isErr = false;

  @override
  void initState() {
    super.initState();
    _users = List.of(widget.initialUsers);
    _pairingCode = widget.initialPairingCode;
  }

  @override
  void dispose() {
    _userCtrl.dispose();
    _nameCtrl.dispose();
    _pwCtrl.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    final (u, code) = await widget.onRefresh();
    if (!mounted) return;
    setState(() {
      _users = u;
      _pairingCode = code;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return SezarModalShell(
      title: 'Admin · Users & Access',
      maxWidth: 640,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _hdr(c, 'USERNAME'),
                    const SizedBox(height: 4),
                    SezarInput(controller: _userCtrl, hint: 'username (e.g. bob)'),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _hdr(c, 'DISPLAY NAME'),
                    const SizedBox(height: 4),
                    SezarInput(controller: _nameCtrl, hint: 'Display name'),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _hdr(c, 'PASSWORD'),
                    const SizedBox(height: 4),
                    SezarInput(controller: _pwCtrl, obscureText: true, hint: 'Min. 8 chars'),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _hdr(c, 'ROLE'),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _role,
                      options: const [
                        SezarSelectOption(value: 'user', label: 'User'),
                        SezarSelectOption(value: 'host', label: 'Host'),
                        SezarSelectOption(value: 'admin', label: 'Admin'),
                      ],
                      onChanged: (v) => setState(() => _role = v),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          SezarButton(
            variant: SezarButtonVariant.primary,
            onPressed: () async {
              final err = await widget.onCreateUser(
                _userCtrl.text.trim(),
                _nameCtrl.text.trim(),
                _pwCtrl.text,
                _role,
              );
              if (!mounted) return;
              if (err != null) {
                setState(() {
                  _isErr = true;
                  _statusMsg = err;
                });
              } else {
                final created = _userCtrl.text.trim();
                _userCtrl.clear();
                _nameCtrl.clear();
                _pwCtrl.clear();
                setState(() {
                  _isErr = false;
                  _statusMsg = 'Created @$created.';
                });
                await _reload();
              }
            },
            child: const Center(child: Text('Create User')),
          ),
          if (_statusMsg != null) ...[
            const SizedBox(height: 8),
            Text(
              _statusMsg!,
              style: TextStyle(color: _isErr ? c.dangerText : c.accentText, fontSize: 11.5),
            ),
          ],
          const SizedBox(height: 12),

          // Table header matching v30_admin_modal.png
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
            decoration: BoxDecoration(
              color: c.bgElevated,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(SezarColors.radiusSm)),
              border: Border.all(color: c.border),
            ),
            child: Row(
              children: [
                Expanded(flex: 3, child: _hdr(c, 'USER')),
                Expanded(flex: 2, child: _hdr(c, 'ROLE')),
                Expanded(flex: 2, child: _hdr(c, 'STATUS')),
                Expanded(flex: 4, child: _hdr(c, 'ACTIONS')),
              ],
            ),
          ),
          Container(
            decoration: BoxDecoration(
              border: Border(
                left: BorderSide(color: c.border),
                right: BorderSide(color: c.border),
                bottom: BorderSide(color: c.border),
              ),
              borderRadius: const BorderRadius.vertical(bottom: Radius.circular(SezarColors.radiusSm)),
            ),
            child: Column(
              children: [
                for (int i = 0; i < _users.length; i++) ...[
                  if (i > 0) Divider(height: 1, color: c.borderSubtle),
                  _buildRow(c, _users[i]),
                ],
              ],
            ),
          ),

          const SizedBox(height: 12),
          Row(
            children: [
              Text('Setup code: ', style: TextStyle(color: c.textMuted, fontSize: 11.5)),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                decoration: BoxDecoration(
                  color: c.codeBg,
                  borderRadius: BorderRadius.circular(4),
                  border: Border.all(color: c.borderSubtle),
                ),
                child: Text(
                  _pairingCode,
                  style: TextStyle(
                    color: c.text,
                    fontSize: 11.0,
                    fontFamilyFallback: SezarTheme.monoFallback,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              SezarButton(
                compact: true,
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: _pairingCode));
                  if (!mounted) return;
                  setState(() {
                    _isErr = false;
                    _statusMsg = 'Setup code copied: $_pairingCode';
                  });
                },
                child: const Text('Copy'),
              ),
              const Spacer(),
              SezarButton(
                compact: true,
                onPressed: () async {
                  final (code, err) = await widget.onRotatePairing();
                  if (!mounted) return;
                  setState(() {
                    if (err != null) {
                      _isErr = true;
                      _statusMsg = err;
                    } else if (code != null) {
                      _pairingCode = code;
                      _isErr = false;
                      _statusMsg = 'Setup code rotated.';
                    }
                  });
                },
                child: const Text('Rotate Setup Code'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _hdr(SezarColors c, String s) => Text(
        s,
        style: TextStyle(color: c.textMuted, fontSize: 10.0, fontWeight: FontWeight.w700, letterSpacing: 0.4),
      );

  Widget _buildRow(SezarColors c, AdminUserRow u) {
    final isSelf = u.id == widget.currentUserId;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(u.displayName, style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600)),
                Text('@${u.username}', style: TextStyle(color: c.textDim, fontSize: 10.5, fontFamilyFallback: SezarTheme.monoFallback)),
              ],
            ),
          ),
          Expanded(
            flex: 2,
            child: Align(
              alignment: Alignment.centerLeft,
              child: SezarStatusChip(
                label: u.role.toUpperCase(),
                tiny: true,
                variant: u.role == 'admin' ? SezarChipVariant.ok : SezarChipVariant.neutral,
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: Row(
              children: [
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: u.online ? c.onlineRing : c.textDim.withValues(alpha: 0.4),
                  ),
                ),
                const SizedBox(width: 6),
                Text(u.online ? 'Online' : 'Offline', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
              ],
            ),
          ),
          Expanded(
            flex: 4,
            child: Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                SezarButton(
                  compact: true,
                  onPressed: () async {
                    final pw = await showSezarPrompt(
                      context,
                      title: 'Reset Password · @${u.username}',
                      message: isSelf
                          ? 'Your session token will automatically refresh.'
                          : 'Enter a new password (min. 8 characters).',
                      hint: 'New password',
                      obscureText: true,
                      confirmLabel: 'Reset PW',
                    );
                    if (pw == null || pw.isEmpty) return;
                    final err = await widget.onResetPassword(u.id, pw);
                    if (!mounted) return;
                    setState(() {
                      _isErr = err != null;
                      _statusMsg = err ?? 'Password updated for @${u.username}.';
                    });
                  },
                  child: const Text('Reset PW'),
                ),
                if (!isSelf)
                  SezarButton(
                    compact: true,
                    variant: SezarButtonVariant.danger,
                    onPressed: () async {
                      final ok = await showSezarConfirm(
                        context,
                        title: 'Delete User',
                        message: 'Delete @${u.username} permanently?',
                        confirmLabel: 'Delete',
                        danger: true,
                      );
                      if (!ok) return;
                      final err = await widget.onDeleteUser(u.id);
                      if (!mounted) return;
                      setState(() {
                        _isErr = err != null;
                        _statusMsg = err ?? 'Deleted @${u.username}.';
                      });
                      if (err == null) await _reload();
                    },
                    child: const Text('Delete'),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
