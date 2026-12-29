#include "video_texture.h"

#include <glib.h>

#include <mutex>
#include <unordered_map>

// Custom FlTextureGL holding an externally owned OpenGL texture name (e.g. from
// EGL/DMA-BUF/NVDEC/VAAPI/libwebrtc GL uploader). Zero pixel copies into Dart.
struct _SezarVideoTexture {
  FlTextureGL parent_instance;
  guint32 gl_target;
  guint32 gl_name;
  guint32 width;
  guint32 height;
};

G_DECLARE_FINAL_TYPE(SezarVideoTexture,
                     sezar_video_texture,
                     SEZAR,
                     VIDEO_TEXTURE,
                     FlTextureGL)

G_DEFINE_TYPE(SezarVideoTexture, sezar_video_texture, fl_texture_gl_get_type())

static gboolean sezar_video_texture_populate(FlTextureGL* texture,
                                             uint32_t* target,
                                             uint32_t* name,
                                             uint32_t* width,
                                             uint32_t* height,
                                             GError** error) {
  SezarVideoTexture* self = SEZAR_VIDEO_TEXTURE(texture);
  if (self->gl_name == 0 || self->width == 0 || self->height == 0) {
    return FALSE;
  }
  *target = self->gl_target;
  *name = self->gl_name;
  *width = self->width;
  *height = self->height;
  return TRUE;
}

static void sezar_video_texture_class_init(SezarVideoTextureClass* klass) {
  FL_TEXTURE_GL_CLASS(klass)->populate = sezar_video_texture_populate;
}

static void sezar_video_texture_init(SezarVideoTexture* self) {
  self->gl_target = 0x0DE1;  // GL_TEXTURE_2D
  self->gl_name = 0;
  self->width = 0;
  self->height = 0;
}

namespace {

struct TextureRegistryState {
  std::mutex mu;
  FlTextureRegistrar* registrar = nullptr;
  std::unordered_map<gint64, SezarVideoTexture*> textures;
};

TextureRegistryState& GetState() {
  static TextureRegistryState state;
  return state;
}

static void HandleMethodCall(FlMethodChannel* channel,
                             FlMethodCall* call,
                             gpointer user_data) {
  const gchar* method = fl_method_call_get_name(call);
  g_autoptr(FlMethodResponse) response = nullptr;

  if (g_strcmp0(method, "registerSurface") == 0) {
    auto& st = GetState();
    std::lock_guard<std::mutex> lock(st.mu);
    if (st.registrar == nullptr) {
      response = FL_METHOD_RESPONSE(
          fl_method_error_response_new("NO_REGISTRAR", "Texture registrar unavailable.", nullptr));
    } else {
      SezarVideoTexture* tex =
          SEZAR_VIDEO_TEXTURE(g_object_new(sezar_video_texture_get_type(), nullptr));
      if (fl_texture_registrar_register_texture(st.registrar, FL_TEXTURE(tex))) {
        gint64 id = fl_texture_get_id(FL_TEXTURE(tex));
        st.textures[id] = tex;
        g_autoptr(FlValue) result = fl_value_new_int(id);
        response = FL_METHOD_RESPONSE(fl_method_success_response_new(result));
      } else {
        g_object_unref(tex);
        response = FL_METHOD_RESPONSE(
            fl_method_error_response_new("REGISTER_FAILED", "Failed to register GL texture.", nullptr));
      }
    }
  } else if (g_strcmp0(method, "unregisterSurface") == 0) {
    FlValue* args = fl_method_call_get_args(call);
    gint64 id = -1;
    if (args != nullptr && fl_value_get_type(args) == FL_VALUE_TYPE_MAP) {
      FlValue* v = fl_value_lookup_string(args, "textureId");
      if (v != nullptr && fl_value_get_type(v) == FL_VALUE_TYPE_INT) {
        id = fl_value_get_int(v);
      }
    }
    auto& st = GetState();
    std::lock_guard<std::mutex> lock(st.mu);
    auto it = st.textures.find(id);
    if (it != st.textures.end() && st.registrar != nullptr) {
      fl_texture_registrar_unregister_texture(st.registrar, FL_TEXTURE(it->second));
      g_object_unref(it->second);
      st.textures.erase(it);
    }
    response = FL_METHOD_RESPONSE(fl_method_success_response_new(nullptr));
  } else {
    response = FL_METHOD_RESPONSE(fl_method_not_implemented_response_new());
  }

  fl_method_call_respond(call, response, nullptr);
}

}  // namespace

void sezar_register_video_texture_channel(FlEngine* engine) {
  if (engine == nullptr) return;
  auto& st = GetState();
  {
    std::lock_guard<std::mutex> lock(st.mu);
    st.registrar = fl_engine_get_texture_registrar(engine);
  }
  g_autoptr(FlStandardMethodCodec) codec = fl_standard_method_codec_new();
  g_autoptr(FlMethodChannel) channel = fl_method_channel_new(
      fl_engine_get_binary_messenger(engine),
      "sezarmeet/video_texture",
      FL_METHOD_CODEC(codec));
  fl_method_channel_set_method_call_handler(channel, HandleMethodCall, nullptr, nullptr);
}

gboolean sezar_video_texture_update_gl(gint64 texture_id,
                                       guint32 gl_name,
                                       guint32 target,
                                       guint32 width,
                                       guint32 height) {
  auto& st = GetState();
  std::lock_guard<std::mutex> lock(st.mu);
  auto it = st.textures.find(texture_id);
  if (it == st.textures.end() || st.registrar == nullptr) return FALSE;
  SezarVideoTexture* tex = it->second;
  tex->gl_name = gl_name;
  tex->gl_target = target == 0 ? 0x0DE1 : target;
  tex->width = width;
  tex->height = height;
  return fl_texture_registrar_mark_texture_frame_available(st.registrar, FL_TEXTURE(tex));
}
