#ifndef SUPATERM_IROH_H
#define SUPATERM_IROH_H

#include <stdbool.h>

typedef struct supaterm_iroh_handle supaterm_iroh_handle;

/// Receives one event as NUL-terminated JSON that is valid only during the call, on a thread the
/// library owns.
typedef void (*supaterm_iroh_callback)(void *_Nullable context, const char *_Nonnull event);

/// Starts the transport. Returns NULL when it cannot start. `context` must outlive the handle.
supaterm_iroh_handle *_Nullable supaterm_iroh_start(supaterm_iroh_callback _Nonnull callback,
                                                    void *_Nullable context);

/// Sends one JSON command. Returns false when it does not parse or the transport has stopped.
bool supaterm_iroh_send(const supaterm_iroh_handle *_Nonnull handle, const char *_Nonnull command);

/// Stops the transport and frees the handle. No event is delivered after this returns. Must not be
/// called from the callback.
void supaterm_iroh_stop(supaterm_iroh_handle *_Nonnull handle);

#endif
