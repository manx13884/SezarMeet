#include "stylus_hook.h"

#ifdef _WIN32

#include <flutter/event_channel.h>
#include <flutter/event_stream_handler_functions.h>
#include <flutter/standard_method_codec.h>

#include <memory>
#include <mutex>
#include <vector>

namespace sezarmeet {
namespace {

struct StylusState {
  std::mutex mu;
  std::unique_ptr<flutter::EventChannel<flutter::EncodableValue>> channel;
  std::unique_ptr<flutter::EventSink<flutter::EncodableValue>> sink;
};

StylusState& State() {
  static StylusState s;
  return s;
}

}  // namespace

void RegisterStylusHistoryChannel(flutter::FlutterEngine* engine) {
  if (!engine) return;
  auto& st = State();
  st.channel = std::make_unique<flutter::EventChannel<flutter::EncodableValue>>(
      engine->messenger(),
      "com.sezarmeet/stylus_history",
      &flutter::StandardMethodCodec::GetInstance());

  auto handler = std::make_unique<flutter::StreamHandlerFunctions<flutter::EncodableValue>>(
      [](const flutter::EncodableValue*,
         std::unique_ptr<flutter::EventSink<flutter::EncodableValue>>&& events)
          -> std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>> {
        std::lock_guard<std::mutex> lock(State().mu);
        State().sink = std::move(events);
        return nullptr;
      },
      [](const flutter::EncodableValue*)
          -> std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>> {
        std::lock_guard<std::mutex> lock(State().mu);
        State().sink.reset();
        return nullptr;
      });
  st.channel->SetStreamHandler(std::move(handler));
}

bool HandlePointerUpdateForStylus(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam) {
  if (message != WM_POINTERUPDATE) return false;
  UINT32 pointer_id = GET_POINTERID_WPARAM(wparam);
  POINTER_INPUT_TYPE ptype = PT_POINTER;
  if (!::GetPointerType(pointer_id, &ptype) || ptype != PT_PEN) {
    return false;
  }

  UINT32 history_count = 0;
  if (!::GetPointerPenInfoHistory(pointer_id, &history_count, nullptr) || history_count == 0) {
    return false;
  }

  std::vector<POINTER_PEN_INFO> infos(history_count);
  if (!::GetPointerPenInfoHistory(pointer_id, &history_count, infos.data())) {
    return false;
  }

  flutter::EncodableList batch;
  batch.reserve(history_count);
  // Windows returns newest first; emit oldest -> newest for chronological ink lines.
  for (int i = static_cast<int>(history_count) - 1; i >= 0; --i) {
    const auto& info = infos[static_cast<size_t>(i)];
    POINT pt = info.pointerInfo.ptPixelLocation;
    ::ScreenToClient(hwnd, &pt);
    double pressure = (info.penMask & PEN_MASK_PRESSURE) ? (info.pressure / 1024.0) : 0.5;
    double tilt_x = (info.penMask & PEN_MASK_TILT_X) ? static_cast<double>(info.tiltX) : 0.0;
    double tilt_y = (info.penMask & PEN_MASK_TILT_Y) ? static_cast<double>(info.tiltY) : 0.0;
    bool is_eraser = (info.penFlags & PEN_FLAG_ERASER) != 0 || (info.penFlags & PEN_FLAG_INVERTED) != 0;
    int64_t ts_us = static_cast<int64_t>(info.pointerInfo.dwTime) * 1000;

    flutter::EncodableMap sample;
    sample[flutter::EncodableValue("x")] = flutter::EncodableValue(static_cast<double>(pt.x));
    sample[flutter::EncodableValue("y")] = flutter::EncodableValue(static_cast<double>(pt.y));
    sample[flutter::EncodableValue("pressure")] = flutter::EncodableValue(pressure);
    sample[flutter::EncodableValue("tiltX")] = flutter::EncodableValue(tilt_x);
    sample[flutter::EncodableValue("tiltY")] = flutter::EncodableValue(tilt_y);
    sample[flutter::EncodableValue("isEraser")] = flutter::EncodableValue(is_eraser);
    sample[flutter::EncodableValue("timestampUs")] = flutter::EncodableValue(ts_us);
    batch.emplace_back(std::move(sample));
  }

  std::lock_guard<std::mutex> lock(State().mu);
  if (State().sink) {
    State().sink->Success(flutter::EncodableValue(batch));
  }
  return false;  // Let Flutter also receive standard pointer up/down lifecycle.
}

}  // namespace sezarmeet

#endif  // _WIN32
