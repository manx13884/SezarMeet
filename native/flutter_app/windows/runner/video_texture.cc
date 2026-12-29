#include "video_texture.h"

#ifdef _WIN32

#include <windows.h>

#include <flutter_plugin_registrar.h>
#include <flutter_texture_registrar.h>

#include <memory>
#include <mutex>
#include <unordered_map>

namespace sezarmeet {
namespace {

constexpr DWORD kWdaNone = 0x00000000;
constexpr DWORD kWdaExcludeFromCapture = 0x00000011;

struct SurfaceEntry {
  FlutterDesktopGpuSurfaceDescriptor desc{};
  HANDLE shared_handle = nullptr;
  std::mutex mu;
};

struct RegistryState {
  std::mutex mu;
  FlutterDesktopTextureRegistrarRef registrar = nullptr;
  HWND hwnd = nullptr;
  std::unordered_map<int64_t, std::unique_ptr<SurfaceEntry>> entries;
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> channel;
};

RegistryState& State() {
  static RegistryState s;
  return s;
}

const FlutterDesktopGpuSurfaceDescriptor* AcquireGpuSurface(size_t,
                                                            size_t,
                                                            void* user_data) {
  auto* entry = static_cast<SurfaceEntry*>(user_data);
  if (!entry) return nullptr;
  std::lock_guard<std::mutex> elock(entry->mu);
  if (!entry->shared_handle) return nullptr;
  return &entry->desc;
}

void DeleteSurfaceEntry(void* user_data) {
  delete static_cast<SurfaceEntry*>(user_data);
}

}  // namespace

void RegisterVideoTextureChannel(flutter::FlutterEngine* engine, HWND hwnd) {
  if (!engine) return;
  auto& st = State();
  auto plugin_registrar = engine->GetRegistrarForPlugin("SezarVideoTexturePlugin");
  st.registrar = plugin_registrar
                     ? FlutterDesktopRegistrarGetTextureRegistrar(plugin_registrar)
                     : nullptr;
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
          FlutterDesktopTextureInfo info{};
          info.type = kFlutterDesktopGpuSurfaceTexture;
          info.gpu_surface_config.struct_size =
              sizeof(FlutterDesktopGpuSurfaceTextureConfig);
          info.gpu_surface_config.type = kFlutterDesktopGpuSurfaceTypeDxgiSharedHandle;
          info.gpu_surface_config.callback = AcquireGpuSurface;
          info.gpu_surface_config.user_data = entry.get();
          int64_t id = FlutterDesktopTextureRegistrarRegisterExternalTexture(
              st.registrar, &info);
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
          if (it != st.entries.end()) {
            SurfaceEntry* raw = it->second.release();
            st.entries.erase(it);
            if (st.registrar) {
              FlutterDesktopTextureRegistrarUnregisterExternalTexture(
                  st.registrar, id, DeleteSurfaceEntry, raw);
            } else {
              delete raw;
            }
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
  return FlutterDesktopTextureRegistrarMarkExternalTextureFrameAvailable(
      st.registrar, texture_id);
}

}  // namespace sezarmeet

#endif  // _WIN32
