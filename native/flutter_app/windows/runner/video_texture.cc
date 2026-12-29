#include "video_texture.h"

#ifdef _WIN32

#include <windows.h>

#include <memory>
#include <mutex>
#include <unordered_map>

namespace sezarmeet {
namespace {

constexpr DWORD kWdaNone = 0x00000000;
constexpr DWORD kWdaExcludeFromCapture = 0x00000011;

struct SurfaceEntry {
  std::unique_ptr<flutter::TextureVariant> variant;
  FlutterDesktopGpuSurfaceDescriptor desc{};
  HANDLE shared_handle = nullptr;
  std::mutex mu;
};

struct RegistryState {
  std::mutex mu;
  flutter::TextureRegistrar* registrar = nullptr;
  HWND hwnd = nullptr;
  std::unordered_map<int64_t, std::unique_ptr<SurfaceEntry>> entries;
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> channel;
};

RegistryState& State() {
  static RegistryState s;
  return s;
}

}  // namespace

void RegisterVideoTextureChannel(flutter::FlutterEngine* engine, HWND hwnd) {
  if (!engine) return;
  auto& st = State();
  st.registrar = engine->texture_registrar();
  st.hwnd = hwnd;

  st.channel = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      engine->messenger(),
      "sezarmeet/video_texture",
      &flutter::StandardMethodCodec::GetInstance());

  st.channel->SetMethodCallHandler(
      [](const flutter::MethodCall<flutter::EncodableValue>& call,
         std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        const auto& method = call.method_name();
        auto& st = State();
        if (method == "registerSurface") {
          std::lock_guard<std::mutex> lock(st.mu);
          if (!st.registrar) {
            result->Error("NO_REGISTRAR", "Texture registrar unavailable.");
            return;
          }
          auto entry = std::make_unique<SurfaceEntry>();
          SurfaceEntry* raw_entry = entry.get();
          entry->variant = std::make_unique<flutter::TextureVariant>(
              flutter::GpuSurfaceTexture(
                  kFlutterDesktopGpuSurfaceTypeDxgiSharedHandle,
                  [raw_entry](size_t, size_t) -> const FlutterDesktopGpuSurfaceDescriptor* {
                    std::lock_guard<std::mutex> elock(raw_entry->mu);
                    if (!raw_entry->shared_handle) return nullptr;
                    return &raw_entry->desc;
                  }));
          int64_t id = st.registrar->RegisterTexture(entry->variant.get());
          st.entries[id] = std::move(entry);
          result->Success(flutter::EncodableValue(id));
        } else if (method == "unregisterSurface") {
          int64_t id = -1;
          if (const auto* map = std::get_if<flutter::EncodableMap>(call.arguments())) {
            auto it = map->find(flutter::EncodableValue("textureId"));
            if (it != map->end()) {
              if (const auto* v = std::get_if<int64_t>(&it->second)) id = *v;
              else if (const auto* v32 = std::get_if<int32_t>(&it->second)) id = *v32;
            }
          }
          std::lock_guard<std::mutex> lock(st.mu);
          auto it = st.entries.find(id);
          if (it != st.entries.end() && st.registrar) {
            st.registrar->UnregisterTexture(id);
            st.entries.erase(it);
          }
          result->Success();
        } else if (method == "setDisplayAffinity") {
          bool exclude = false;
          if (const auto* map = std::get_if<flutter::EncodableMap>(call.arguments())) {
            auto it = map->find(flutter::EncodableValue("exclude"));
            if (it != map->end()) {
              if (const auto* b = std::get_if<bool>(&it->second)) exclude = *b;
            }
          }
          if (!st.hwnd) {
            result->Success(flutter::EncodableValue(false));
            return;
          }
          BOOL ok = ::SetWindowDisplayAffinity(
              st.hwnd, exclude ? kWdaExcludeFromCapture : kWdaNone);
          result->Success(flutter::EncodableValue(ok != FALSE));
        } else {
          result->NotImplemented();
        }
      });
}

bool UpdateDxgiSharedHandle(int64_t texture_id,
                            void* shared_handle,
                            uint32_t width,
                            uint32_t height) {
  auto& st = State();
  std::lock_guard<std::mutex> lock(st.mu);
  auto it = st.entries.find(texture_id);
  if (it == st.entries.end() || !st.registrar) return false;
  auto& entry = it->second;
  {
    std::lock_guard<std::mutex> elock(entry->mu);
    entry->shared_handle = static_cast<HANDLE>(shared_handle);
    entry->desc.struct_size = sizeof(FlutterDesktopGpuSurfaceDescriptor);
    entry->desc.handle = shared_handle;
    entry->desc.width = width;
    entry->desc.height = height;
    entry->desc.visible_width = width;
    entry->desc.visible_height = height;
    entry->desc.format = kFlutterDesktopPixelFormatBGRA8888;
  }
  return st.registrar->MarkTextureFrameAvailable(texture_id);
}

}  // namespace sezarmeet

#endif  // _WIN32
