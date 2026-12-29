#ifndef RUNNER_VIDEO_TEXTURE_H_
#define RUNNER_VIDEO_TEXTURE_H_

#include <flutter/flutter_engine.h>
#include <flutter/method_channel.h>
#include <flutter/standard_method_codec.h>
#include <flutter/texture_registrar.h>

#include <windows.h>

#include <cstdint>

namespace sezarmeet {

// Registers the zero-copy D3D11/DXGI shared-handle GPU video texture bridge on
// `sezarmeet/video_texture` (compiled on Windows CI `windows-latest`).
// Also exposes `setDisplayAffinity` for hardware WDA_EXCLUDEFROMCAPTURE Mirror Shield.
void RegisterVideoTextureChannel(flutter::FlutterEngine* engine, HWND hwnd);

// Updates the DXGI shared handle bound to an active Flutter GPU surface texture.
bool UpdateDxgiSharedHandle(int64_t texture_id,
                            void* shared_handle,
                            uint32_t width,
                            uint32_t height);

}  // namespace sezarmeet

#endif  // RUNNER_VIDEO_TEXTURE_H_
