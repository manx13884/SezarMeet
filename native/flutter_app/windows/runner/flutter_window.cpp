#include "flutter_window.h"

#include <optional>

#include "flutter/generated_plugin_registrant.h"
#include "stylus_hook.h"
#include "video_texture.h"
#include "window_channel.h"

FlutterWindow::FlutterWindow(const flutter::DartProject& project)
    : project_(project) {}

FlutterWindow::~FlutterWindow() {}

bool FlutterWindow::OnCreate() {
  if (!Win32Window::OnCreate()) {
    return false;
  }

  RECT frame = GetClientArea();

  // The size here must match the window dimensions to avoid unnecessary surface
  // creation / destruction in the startup path.
  flutter_controller_ = std::make_unique<flutter::FlutterViewController>(
      frame.right - frame.left, frame.bottom - frame.top, project_);
  // Ensure that basic setup of the controller was successful.
  if (!flutter_controller_->engine() || !flutter_controller_->view()) {
    return false;
  }
  RegisterPlugins(flutter_controller_->engine());
  sezarmeet::RegisterVideoTextureChannel(flutter_controller_->engine(), GetHandle());
  sezarmeet::RegisterStylusHistoryChannel(flutter_controller_->engine());
  sezarmeet::RegisterWindowChannel(flutter_controller_->engine(), GetHandle());
  HWND child_hwnd = flutter_controller_->view()->GetNativeWindow();
  SetChildContent(child_hwnd);
  sezarmeet::AttachChildResizeHook(child_hwnd, GetHandle());
  sezarmeet::EnableFramelessChrome(GetHandle());

  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();

  return true;
}

void FlutterWindow::OnDestroy() {
  sezarmeet::ShutdownWindowChannel(GetHandle());
  if (flutter_controller_) {
    flutter_controller_ = nullptr;
  }

  Win32Window::OnDestroy();
}

LRESULT
FlutterWindow::MessageHandler(HWND hwnd, UINT const message,
                              WPARAM const wparam,
                              LPARAM const lparam) noexcept {
  if (message == WM_NCCALCSIZE) {
    LRESULT nc_result = 0;
    if (sezarmeet::HandleFramelessNcCalcSize(hwnd, wparam, lparam, &nc_result)) {
      return nc_result;
    }
  }
  if (message == WM_NCHITTEST) {
    LRESULT hit_result = 0;
    if (sezarmeet::HandleFramelessNcHitTest(hwnd, lparam, &hit_result)) {
      return hit_result;
    }
  }
  if (message == WM_GETMINMAXINFO) {
    auto* mmi = reinterpret_cast<MINMAXINFO*>(lparam);
    UINT dpi = ::GetDpiForWindow(hwnd);
    if (dpi == 0) dpi = 96;
    mmi->ptMinTrackSize.x = ::MulDiv(640, static_cast<int>(dpi), 96);
    mmi->ptMinTrackSize.y = ::MulDiv(480, static_cast<int>(dpi), 96);
    return 0;
  }
  if (sezarmeet::HandleTrayAndHotkeyMessage(hwnd, message, wparam, lparam)) {
    return 0;
  }
  if (sezarmeet::HandlePointerUpdateForStylus(hwnd, message, wparam, lparam)) {
    return 0;
  }
  // Give Flutter, including plugins, an opportunity to handle window messages.
  if (flutter_controller_) {
    std::optional<LRESULT> result =
        flutter_controller_->HandleTopLevelWindowProc(hwnd, message, wparam,
                                                      lparam);
    if (result) {
      return *result;
    }
  }

  switch (message) {
    case WM_SIZE:
      sezarmeet::NotifyWindowMaximizeState(hwnd);
      break;
    case WM_FONTCHANGE:
      flutter_controller_->engine()->ReloadSystemFonts();
      break;
  }

  return Win32Window::MessageHandler(hwnd, message, wparam, lparam);
}
