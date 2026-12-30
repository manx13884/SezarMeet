#include "window_channel.h"

#include <gdk/gdk.h>

namespace {

struct WindowState {
  GtkWindow* window = nullptr;
  FlMethodChannel* channel = nullptr;
  bool last_maximized = false;
};

WindowState& State() {
  static WindowState s;
  return s;
}

static gboolean on_window_state_event(GtkWidget*, GdkEventWindowState* ev, gpointer) {
  auto& st = State();
  if (!st.channel) return FALSE;
  bool is_max = (ev->new_window_state & GDK_WINDOW_STATE_MAXIMIZED) != 0;
  if (is_max != st.last_maximized) {
    st.last_maximized = is_max;
    g_autoptr(FlValue) arg = fl_value_new_bool(is_max);
    fl_method_channel_invoke_method(st.channel, "onMaximizeChanged", arg, nullptr, nullptr, nullptr);
  }
  return FALSE;
}

static void on_method_call(FlMethodChannel*, FlMethodCall* call, gpointer) {
  const gchar* method = fl_method_call_get_name(call);
  GtkWindow* win = State().window;
  if (!win) {
    fl_method_call_respond_success(call, fl_value_new_bool(FALSE), nullptr);
    return;
  }

  if (g_strcmp0(method, "minimize") == 0) {
    gtk_window_iconify(win);
    fl_method_call_respond_success(call, fl_value_new_bool(TRUE), nullptr);
  } else if (g_strcmp0(method, "toggleMaximize") == 0) {
    bool is_max = gtk_window_is_maximized(win);
    if (is_max) {
      gtk_window_unmaximize(win);
    } else {
      gtk_window_maximize(win);
    }
    fl_method_call_respond_success(call, fl_value_new_bool(!is_max), nullptr);
  } else if (g_strcmp0(method, "isMaximized") == 0) {
    fl_method_call_respond_success(call, fl_value_new_bool(gtk_window_is_maximized(win)), nullptr);
  } else if (g_strcmp0(method, "close") == 0) {
    gtk_window_close(win);
    fl_method_call_respond_success(call, fl_value_new_bool(TRUE), nullptr);
  } else if (g_strcmp0(method, "hide") == 0) {
    gtk_widget_hide(GTK_WIDGET(win));
    fl_method_call_respond_success(call, fl_value_new_bool(TRUE), nullptr);
  } else if (g_strcmp0(method, "show") == 0) {
    gtk_widget_show(GTK_WIDGET(win));
    gtk_window_present(win);
    fl_method_call_respond_success(call, fl_value_new_bool(TRUE), nullptr);
  } else if (g_strcmp0(method, "startDrag") == 0) {
    GdkDisplay* display = gtk_widget_get_display(GTK_WIDGET(win));
    GdkSeat* seat = gdk_display_get_default_seat(display);
    GdkDevice* pointer = seat ? gdk_seat_get_pointer(seat) : nullptr;
    if (pointer) {
      gint rx = 0, ry = 0;
      gdk_device_get_position(pointer, nullptr, &rx, &ry);
      gtk_window_begin_move_drag(win, 1, rx, ry, gtk_get_current_event_time());
    }
    fl_method_call_respond_success(call, fl_value_new_bool(TRUE), nullptr);
  } else if (g_strcmp0(method, "setTitle") == 0) {
    FlValue* args = fl_method_call_get_args(call);
    if (args && fl_value_get_type(args) == FL_VALUE_TYPE_MAP) {
      FlValue* title_val = fl_value_lookup_string(args, "title");
      if (title_val && fl_value_get_type(title_val) == FL_VALUE_TYPE_STRING) {
        gtk_window_set_title(win, fl_value_get_string(title_val));
      }
    }
    fl_method_call_respond_success(call, fl_value_new_bool(TRUE), nullptr);
  } else if (g_strcmp0(method, "showNotification") == 0) {
    FlValue* args = fl_method_call_get_args(call);
    const gchar* title = "SezarMeet";
    const gchar* body = "";
    if (args && fl_value_get_type(args) == FL_VALUE_TYPE_MAP) {
      FlValue* tv = fl_value_lookup_string(args, "title");
      if (tv && fl_value_get_type(tv) == FL_VALUE_TYPE_STRING) title = fl_value_get_string(tv);
      FlValue* bv = fl_value_lookup_string(args, "body");
      if (bv && fl_value_get_type(bv) == FL_VALUE_TYPE_STRING) body = fl_value_get_string(bv);
    }
    gchar* argv[] = {
        const_cast<gchar*>("notify-send"),
        const_cast<gchar*>("--app-name=SezarMeet"),
        const_cast<gchar*>(title),
        const_cast<gchar*>(body),
        nullptr,
    };
    gboolean ok = g_spawn_async(nullptr, argv, nullptr, G_SPAWN_SEARCH_PATH,
                                nullptr, nullptr, nullptr, nullptr);
    fl_method_call_respond_success(call, fl_value_new_bool(ok), nullptr);
  } else {
    fl_method_call_respond_not_implemented(call, nullptr);
  }
}

static void on_tray_activate(gpointer, gpointer) {
  GtkWindow* win = State().window;
  if (!win) return;
  gtk_widget_show(GTK_WIDGET(win));
  gtk_window_present(win);
}

static void on_tray_toggle_mic(GtkMenuItem*, gpointer) {
  if (!State().channel) return;
  g_autoptr(FlValue) arg = fl_value_new_string("toggleMic");
  fl_method_channel_invoke_method(State().channel, "onTrayAction", arg, nullptr, nullptr, nullptr);
}

static void on_tray_quit(GtkMenuItem*, gpointer) {
  GtkWindow* win = State().window;
  if (win) gtk_window_close(win);
}

static void on_tray_popup(GtkWidget* status_icon, guint button, guint activate_time, gpointer) {
  GtkWidget* menu = gtk_menu_new();
  GtkWidget* show_item = gtk_menu_item_new_with_label("Show SezarMeet");
  GtkWidget* mic_item = gtk_menu_item_new_with_label("Mute / Unmute Mic");
  GtkWidget* sep = gtk_separator_menu_item_new();
  GtkWidget* quit_item = gtk_menu_item_new_with_label("Quit");

  g_signal_connect(show_item, "activate", G_CALLBACK(on_tray_activate), nullptr);
  g_signal_connect(mic_item, "activate", G_CALLBACK(on_tray_toggle_mic), nullptr);
  g_signal_connect(quit_item, "activate", G_CALLBACK(on_tray_quit), nullptr);

  gtk_menu_shell_append(GTK_MENU_SHELL(menu), show_item);
  gtk_menu_shell_append(GTK_MENU_SHELL(menu), mic_item);
  gtk_menu_shell_append(GTK_MENU_SHELL(menu), sep);
  gtk_menu_shell_append(GTK_MENU_SHELL(menu), quit_item);
  gtk_widget_show_all(menu);
  G_GNUC_BEGIN_IGNORE_DEPRECATIONS
  gtk_menu_popup(GTK_MENU(menu), nullptr, nullptr,
                 gtk_status_icon_position_menu, status_icon, button, activate_time);
  G_GNUC_END_IGNORE_DEPRECATIONS
}

}  // namespace

void sezar_register_window_channel(FlEngine* engine, GtkWindow* window) {
  auto& st = State();
  st.window = window;
  st.last_maximized = window ? gtk_window_is_maximized(window) : false;

  g_autoptr(FlStandardMethodCodec) codec = fl_standard_method_codec_new();
  FlBinaryMessenger* messenger = fl_engine_get_binary_messenger(engine);
  st.channel = fl_method_channel_new(messenger, "sezarmeet/window", FL_METHOD_CODEC(codec));
  fl_method_channel_set_method_call_handler(st.channel, on_method_call, nullptr, nullptr);

  if (window) {
    g_signal_connect(G_OBJECT(window), "window-state-event", G_CALLBACK(on_window_state_event), nullptr);
  }

  // Register tray status icon without extra dependencies (safe no-op on trayless Wayland).
  G_GNUC_BEGIN_IGNORE_DEPRECATIONS
  GtkStatusIcon* tray = gtk_status_icon_new_from_icon_name("security-high");
  gtk_status_icon_set_tooltip_text(tray, "SezarMeet");
  gtk_status_icon_set_visible(tray, TRUE);
  g_signal_connect(tray, "activate", G_CALLBACK(on_tray_activate), nullptr);
  g_signal_connect(tray, "popup-menu", G_CALLBACK(on_tray_popup), nullptr);
  G_GNUC_END_IGNORE_DEPRECATIONS
}
