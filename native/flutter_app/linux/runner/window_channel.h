#ifndef RUNNER_WINDOW_CHANNEL_H_
#define RUNNER_WINDOW_CHANNEL_H_

#include <flutter_linux/flutter_linux.h>
#include <gtk/gtk.h>

/// Registers the `sezarmeet/window` MethodChannel driving frameless titlebar
/// actions on Linux (minimize, maximize/restore, close, drag, hide/show).
void sezar_register_window_channel(FlEngine* engine, GtkWindow* window);

#endif  // RUNNER_WINDOW_CHANNEL_H_
