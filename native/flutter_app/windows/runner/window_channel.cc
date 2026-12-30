#include "window_channel.h"

#ifdef _WIN32

#include <dwmapi.h>
#include <shellapi.h>
#include <flutter/method_channel.h>
#include <flutter/standard_method_codec.h>

#include <cwchar>
#include <memory>
#include <string>

namespace sezarmeet {
namespace {

constexpr UINT kTrayCallbackMsg = WM_APP + 101;
constexpr UINT kTrayIconId = 1001;
constexpr UINT kTrayCmdShow = 2001;
constexpr UINT kTrayCmdToggleMic = 2002;
constexpr UINT kTrayCmdQuit = 2003;
constexpr int kHotkeyToggleMic = 3001;
constexpr int kHotkeyToggleCam = 3002;

struct WindowChannelState {
  HWND hwnd = nullptr;
  bool last_maximized = false;
  bool tray_added = false;
  bool hotkeys_registered = false;
  NOTIFYICONDATAW nid{};
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> channel;
};

WindowChannelState& State() {
  static WindowChannelState s;
  return s;
}

std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return std::wstring();
  int len = ::MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return std::wstring();
  std::wstring out(static_cast<size_t>(len), L'\0');
  ::MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), len);
  return out;
}

void CopyWideTrunc(wchar_t* dst, size_t dst_cap, const std::wstring& src) {
  if (!dst || dst_cap == 0) return;
  size_t n = src.size() < (dst_cap - 1) ? src.size() : (dst_cap - 1);
  if (n > 0) wcsncpy_s(dst, dst_cap, src.c_str(), n);
  dst[n] = L'\0';
}

void EnsureTrayIcon(HWND hwnd) {
  auto& st = State();
  if (!hwnd || st.tray_added) return;
  st.nid = {};
  st.nid.cbSize = sizeof(NOTIFYICONDATAW);
  st.nid.hWnd = hwnd;
  st.nid.uID = kTrayIconId;
  st.nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
  st.nid.uCallbackMessage = kTrayCallbackMsg;
  st.nid.hIcon = reinterpret_cast<HICON>(
      ::LoadImageW(::GetModuleHandleW(nullptr), L"IDI_APP_ICON", IMAGE_ICON, 16, 16, 0));
  if (!st.nid.hIcon) {
    st.nid.hIcon = ::LoadIconW(nullptr, IDI_APPLICATION);
  }
  CopyWideTrunc(st.nid.szTip, sizeof(st.nid.szTip) / sizeof(wchar_t), L"SezarMeet");
  if (::Shell_NotifyIconW(NIM_ADD, &st.nid)) {
    st.tray_added = true;
  }
}

void ShowTrayContextMenu(HWND hwnd) {
  HMENU menu = ::CreatePopupMenu();
  if (!menu) return;
  ::AppendMenuW(menu, MF_STRING, kTrayCmdShow, L"Show SezarMeet");
  ::AppendMenuW(menu, MF_STRING, kTrayCmdToggleMic, L"Mute / Unmute Mic (Ctrl+Shift+M)");
  ::AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  ::AppendMenuW(menu, MF_STRING, kTrayCmdQuit, L"Quit");

  POINT pt{};
  ::GetCursorPos(&pt);
  ::SetForegroundWindow(hwnd);
  ::TrackPopupMenu(menu, TPM_BOTTOMALIGN | TPM_LEFTALIGN, pt.x, pt.y, 0, hwnd, nullptr);
  ::DestroyMenu(menu);
}

}  // namespace

void EnableFramelessChrome(HWND hwnd) {
  if (!hwnd) return;
  // Keep WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_CAPTION
  // so Aero Snap, taskbar animations, Alt+Space, and drop shadows stay native.
  // WM_NCCALCSIZE removes the visible caption bar cleanly.
  MARGINS margins = {0, 0, 1, 0};
  ::DwmExtendFrameIntoClientArea(hwnd, &margins);
  ::SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
}

bool HandleFramelessNcCalcSize(HWND hwnd, WPARAM wparam, LPARAM lparam, LRESULT* out_result) {
  if (!wparam || !out_result) return false;
  auto* params = reinterpret_cast<NCCALCSIZE_PARAMS*>(lparam);
  if (::IsZoomed(hwnd)) {
    UINT dpi = ::GetDpiForWindow(hwnd);
    if (dpi == 0) dpi = 96;
    int frame_x = ::GetSystemMetricsForDpi(SM_CXFRAME, dpi) +
                  ::GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
    int frame_y = ::GetSystemMetricsForDpi(SM_CYFRAME, dpi) +
                  ::GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
    params->rgrc[0].left += frame_x;
    params->rgrc[0].right -= frame_x;
    params->rgrc[0].top += frame_y;
    params->rgrc[0].bottom -= frame_y;
  }
  *out_result = 0;
  return true;
}

bool HandleFramelessNcHitTest(HWND hwnd, LPARAM lparam, LRESULT* out_result) {
  if (!out_result || ::IsZoomed(hwnd)) return false;
  POINT pt = {static_cast<short>(LOWORD(lparam)), static_cast<short>(HIWORD(lparam))};
  RECT rc{};
  ::GetWindowRect(hwnd, &rc);
  UINT dpi = ::GetDpiForWindow(hwnd);
  if (dpi == 0) dpi = 96;
  int border = ::MulDiv(6, static_cast<int>(dpi), 96);

  bool left = pt.x >= rc.left && pt.x < rc.left + border;
  bool right = pt.x <= rc.right && pt.x > rc.right - border;
  bool top = pt.y >= rc.top && pt.y < rc.top + border;
  bool bottom = pt.y <= rc.bottom && pt.y > rc.bottom - border;

  if (top && left) { *out_result = HTTOPLEFT; return true; }
  if (top && right) { *out_result = HTTOPRIGHT; return true; }
  if (bottom && left) { *out_result = HTBOTTOMLEFT; return true; }
  if (bottom && right) { *out_result = HTBOTTOMRIGHT; return true; }
  if (left) { *out_result = HTLEFT; return true; }
  if (right) { *out_result = HTRIGHT; return true; }
  if (top) { *out_result = HTTOP; return true; }
  if (bottom) { *out_result = HTBOTTOM; return true; }
  return false;
}

namespace {
WNDPROC g_prev_child_proc = nullptr;
HWND g_resize_parent_hwnd = nullptr;

LRESULT CALLBACK ChildResizeSubclassProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == WM_NCHITTEST && g_resize_parent_hwnd) {
    LRESULT hit = 0;
    if (HandleFramelessNcHitTest(g_resize_parent_hwnd, lp, &hit)) {
      return HTTRANSPARENT;
    }
  }
  return g_prev_child_proc
             ? ::CallWindowProcW(g_prev_child_proc, hwnd, msg, wp, lp)
             : ::DefWindowProcW(hwnd, msg, wp, lp);
}
}  // namespace

void AttachChildResizeHook(HWND child_hwnd, HWND parent_hwnd) {
  if (!child_hwnd || !parent_hwnd) return;
  g_resize_parent_hwnd = parent_hwnd;
  auto prev = reinterpret_cast<WNDPROC>(
      ::SetWindowLongPtrW(child_hwnd, GWLP_WNDPROC,
                          reinterpret_cast<LONG_PTR>(ChildResizeSubclassProc)));
  if (prev && prev != ChildResizeSubclassProc) {
    g_prev_child_proc = prev;
  }
}

void NotifyWindowMaximizeState(HWND hwnd) {
  auto& st = State();
  if (!hwnd || !st.channel) return;
  bool maximized = ::IsZoomed(hwnd) != FALSE;
  if (maximized == st.last_maximized) return;
  st.last_maximized = maximized;
  st.channel->InvokeMethod(
      "onMaximizeChanged",
      std::make_unique<flutter::EncodableValue>(maximized));
}

bool HandleTrayAndHotkeyMessage(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam) {
  auto& st = State();
  if (message == WM_HOTKEY) {
    if (!st.channel) return false;
    if (wparam == kHotkeyToggleMic) {
      st.channel->InvokeMethod("onGlobalShortcut",
                               std::make_unique<flutter::EncodableValue>(std::string("toggleMic")));
      return true;
    }
    if (wparam == kHotkeyToggleCam) {
      st.channel->InvokeMethod("onGlobalShortcut",
                               std::make_unique<flutter::EncodableValue>(std::string("toggleCam")));
      return true;
    }
    return false;
  }
  if (message == kTrayCallbackMsg) {
    if (lparam == WM_LBUTTONDBLCLK || lparam == WM_LBUTTONUP) {
      if (::IsIconic(hwnd)) ::ShowWindow(hwnd, SW_RESTORE);
      ::ShowWindow(hwnd, SW_SHOW);
      ::SetForegroundWindow(hwnd);
      return true;
    }
    if (lparam == WM_RBUTTONUP || lparam == WM_CONTEXTMENU) {
      ShowTrayContextMenu(hwnd);
      return true;
    }
  }
  if (message == WM_COMMAND) {
    UINT cmd = LOWORD(wparam);
    if (cmd == kTrayCmdShow) {
      if (::IsIconic(hwnd)) ::ShowWindow(hwnd, SW_RESTORE);
      ::ShowWindow(hwnd, SW_SHOW);
      ::SetForegroundWindow(hwnd);
      return true;
    }
    if (cmd == kTrayCmdToggleMic) {
      if (st.channel) {
        st.channel->InvokeMethod("onTrayAction",
                                 std::make_unique<flutter::EncodableValue>(std::string("toggleMic")));
      }
      return true;
    }
    if (cmd == kTrayCmdQuit) {
      ::PostMessage(hwnd, WM_CLOSE, 0, 0);
      return true;
    }
  }
  return false;
}

void ShutdownWindowChannel(HWND hwnd) {
  auto& st = State();
  if (st.hotkeys_registered && hwnd) {
    ::UnregisterHotKey(hwnd, kHotkeyToggleMic);
    ::UnregisterHotKey(hwnd, kHotkeyToggleCam);
    st.hotkeys_registered = false;
  }
  if (st.tray_added) {
    ::Shell_NotifyIconW(NIM_DELETE, &st.nid);
    st.tray_added = false;
  }
}

void RegisterWindowChannel(flutter::FlutterEngine* engine, HWND hwnd) {
  if (!engine) return;
  auto& st = State();
  st.hwnd = hwnd;
  st.last_maximized = hwnd ? (::IsZoomed(hwnd) != FALSE) : false;

  if (hwnd) {
    EnsureTrayIcon(hwnd);
    if (!st.hotkeys_registered) {
      ::RegisterHotKey(hwnd, kHotkeyToggleMic, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 'M');
      ::RegisterHotKey(hwnd, kHotkeyToggleCam, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 'V');
      st.hotkeys_registered = true;
    }
  }

  st.channel = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      engine->messenger(),
      "sezarmeet/window",
      &flutter::StandardMethodCodec::GetInstance());

  st.channel->SetMethodCallHandler(
      [](const flutter::MethodCall<flutter::EncodableValue>& call,
         std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        const auto& method = call.method_name();
        HWND hwnd = State().hwnd;
        if (!hwnd) {
          result->Success(flutter::EncodableValue(false));
          return;
        }

        if (method == "minimize") {
          ::ShowWindow(hwnd, SW_MINIMIZE);
          result->Success(flutter::EncodableValue(true));
        } else if (method == "toggleMaximize") {
          bool is_max = ::IsZoomed(hwnd) != FALSE;
          ::ShowWindow(hwnd, is_max ? SW_RESTORE : SW_MAXIMIZE);
          NotifyWindowMaximizeState(hwnd);
          result->Success(flutter::EncodableValue(!is_max));
        } else if (method == "isMaximized") {
          result->Success(flutter::EncodableValue(::IsZoomed(hwnd) != FALSE));
        } else if (method == "close") {
          ::PostMessage(hwnd, WM_CLOSE, 0, 0);
          result->Success(flutter::EncodableValue(true));
        } else if (method == "hide") {
          EnsureTrayIcon(hwnd);
          ::ShowWindow(hwnd, SW_HIDE);
          result->Success(flutter::EncodableValue(true));
        } else if (method == "show") {
          if (::IsIconic(hwnd)) ::ShowWindow(hwnd, SW_RESTORE);
          ::ShowWindow(hwnd, SW_SHOW);
          ::SetForegroundWindow(hwnd);
          result->Success(flutter::EncodableValue(true));
        } else if (method == "startDrag") {
          ::ReleaseCapture();
          ::SendMessage(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
          result->Success(flutter::EncodableValue(true));
        } else if (method == "setTitle") {
          if (const auto* map = std::get_if<flutter::EncodableMap>(call.arguments())) {
            auto it = map->find(flutter::EncodableValue("title"));
            if (it != map->end()) {
              if (const auto* title = std::get_if<std::string>(&it->second)) {
                auto wide = Utf8ToWide(*title);
                if (!wide.empty()) {
                  ::SetWindowTextW(hwnd, wide.c_str());
                }
              }
            }
          }
          result->Success(flutter::EncodableValue(true));
        } else if (method == "showNotification") {
          std::wstring title = L"SezarMeet";
          std::wstring body;
          if (const auto* map = std::get_if<flutter::EncodableMap>(call.arguments())) {
            auto ti = map->find(flutter::EncodableValue("title"));
            if (ti != map->end()) {
              if (const auto* s = std::get_if<std::string>(&ti->second)) title = Utf8ToWide(*s);
            }
            auto bi = map->find(flutter::EncodableValue("body"));
            if (bi != map->end()) {
              if (const auto* s = std::get_if<std::string>(&bi->second)) body = Utf8ToWide(*s);
            }
          }
          EnsureTrayIcon(hwnd);
          auto& st = State();
          if (st.tray_added) {
            st.nid.uFlags |= NIF_INFO;
            st.nid.dwInfoFlags = NIIF_INFO;
            CopyWideTrunc(st.nid.szInfoTitle, sizeof(st.nid.szInfoTitle) / sizeof(wchar_t), title);
            CopyWideTrunc(st.nid.szInfo, sizeof(st.nid.szInfo) / sizeof(wchar_t), body);
            ::Shell_NotifyIconW(NIM_MODIFY, &st.nid);
          }
          result->Success(flutter::EncodableValue(st.tray_added));
        } else {
          result->NotImplemented();
        }
      });
}

}  // namespace sezarmeet

#endif  // _WIN32
