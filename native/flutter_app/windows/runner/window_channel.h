#ifndef RUNNER_WINDOW_CHANNEL_H_
#define RUNNER_WINDOW_CHANNEL_H_

#include <flutter/flutter_engine.h>
#include <windows.h>

namespace sezarmeet {

/// Registers the `sezarmeet/window` MethodChannel driving custom frameless titlebar
/// actions (minimize, maximize/restore, close, drag, maximize state notifications).
void RegisterWindowChannel(flutter::FlutterEngine* engine, HWND hwnd);

/// Handles WM_HOTKEY (Ctrl+Shift+M/V) and tray icon messages; returns true if consumed.
bool HandleTrayAndHotkeyMessage(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam);

/// Cleans up tray icon and global hotkeys on window destruction.
void ShutdownWindowChannel(HWND hwnd);

/// Emits updated maximize state to Dart when the window is resized/restored/maximized.
void NotifyWindowMaximizeState(HWND hwnd);

/// Removes the native Win32 caption bar while preserving resize borders, Aero Snap,
/// drop shadow, and taskbar minimize/restore animations.
void EnableFramelessChrome(HWND hwnd);

/// Adjusts non-client rect for frameless chrome (`WM_NCCALCSIZE`).
bool HandleFramelessNcCalcSize(HWND hwnd, WPARAM wparam, LPARAM lparam, LRESULT* out_result);

/// Handles edge resize hit-testing (`WM_NCHITTEST`) for frameless windows.
bool HandleFramelessNcHitTest(HWND hwnd, LPARAM lparam, LRESULT* out_result);

/// Lets mouse hit-testing on the 6px outer border of Flutter's child HWND fall through
/// to the parent top-level window for native Win32 edge resizing.
void AttachChildResizeHook(HWND child_hwnd, HWND parent_hwnd);

}  // namespace sezarmeet

#endif  // RUNNER_WINDOW_CHANNEL_H_
