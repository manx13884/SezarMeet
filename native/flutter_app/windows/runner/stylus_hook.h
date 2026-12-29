#ifndef RUNNER_STYLUS_HOOK_H_
#define RUNNER_STYLUS_HOOK_H_

#include <flutter/flutter_engine.h>
#include <windows.h>

namespace sezarmeet {

// Registers the `com.sezarmeet/stylus_history` EventChannel forwarding coalesced
// Win32 pen samples via `GetPointerPenInfoHistory` (`flutter/flutter#198864` fix).
void RegisterStylusHistoryChannel(flutter::FlutterEngine* engine);

// Call from `FlutterWindow::MessageHandler` on `WM_POINTERUPDATE` to forward
// all intermediate hardware stylus points directly into Dart in one batch.
bool HandlePointerUpdateForStylus(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam);

}  // namespace sezarmeet

#endif  // RUNNER_STYLUS_HOOK_H_
