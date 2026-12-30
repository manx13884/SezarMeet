#include "window_channel.h"

#ifdef _WIN32

#include <dwmapi.h>
#include <flutter/method_channel.h>
#include <flutter/standard_method_codec.h>

#include <memory>
#include <string>

namespace sezarmeet {
namespace {

struct WindowChannelState {
  HWND hwnd = nullptr;
  bool last_maximized = false;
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
    // When maximized, Windows extends the frame off-screen by frame+padding thickness.
    // Inset the client area so the titlebar and edges align pixel-perfectly with the monitor.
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

void RegisterWindowChannel(flutter::FlutterEngine* engine, HWND hwnd) {
  if (!engine) return;
  auto& st = State();
  st.hwnd = hwnd;
  st.last_maximized = hwnd ? (::IsZoomed(hwnd) != FALSE) : false;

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
        } else {
          result->NotImplemented();
        }
      });
}

}  // namespace sezarmeet

#endif  // _WIN32
