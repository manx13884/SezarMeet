#ifndef RUNNER_VIDEO_TEXTURE_H_
#define RUNNER_VIDEO_TEXTURE_H_

#include <flutter_linux/flutter_linux.h>

G_BEGIN_DECLS

// Registers the zero-copy GPU `FlTextureGL` bridge on the `sezarmeet/video_texture`
// MethodChannel. Raw video frames stay strictly inside native GPU memory — zero RGBA
// buffers ever cross into the Dart heap.
void sezar_register_video_texture_channel(FlEngine* engine);

// Updates the OpenGL texture name + dimensions bound to an already-registered surface.
// Safe to call from the native media/GL bridge; marks the frame available for Flutter.
gboolean sezar_video_texture_update_gl(gint64 texture_id,
                                       guint32 gl_name,
                                       guint32 target,
                                       guint32 width,
                                       guint32 height);

G_END_DECLS

#endif  // RUNNER_VIDEO_TEXTURE_H_
