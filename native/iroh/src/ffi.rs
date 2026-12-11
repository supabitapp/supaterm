//! The same command and event protocol the helper process speaks on stdio,
//! for apps that link the transport in-process.

use std::{
    ffi::{CStr, CString, c_char, c_void},
    sync::{Arc, Mutex},
    time::Duration,
};

use tokio::sync::mpsc;

use crate::{
    protocol::Command,
    runtime::{self, Emit},
};

pub type Callback = extern "C" fn(context: *mut c_void, event: *const c_char);

pub struct Handle {
    runtime: tokio::runtime::Runtime,
    commands: mpsc::UnboundedSender<Command>,
    delivering: Arc<Mutex<bool>>,
}

/// Events pass while the gate is open. Closing it waits for the one being
/// delivered, so the caller can free what its callback uses.
fn gated(emit: Emit) -> (Emit, Arc<Mutex<bool>>) {
    let delivering = Arc::new(Mutex::new(true));
    let gate = delivering.clone();
    let emit: Emit = Arc::new(move |event| {
        if let Ok(open) = gate.lock()
            && *open
        {
            emit(event);
        }
    });
    (emit, delivering)
}

fn start(emit: Emit) -> Option<Box<Handle>> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .ok()?;
    let (commands, received) = mpsc::unbounded_channel();
    let (emit, delivering) = gated(emit);
    runtime.spawn(runtime::run(received, emit));
    Some(Box::new(Handle {
        runtime,
        commands,
        delivering,
    }))
}

fn send(handle: &Handle, command: &str) -> bool {
    serde_json::from_str::<Command>(command)
        .is_ok_and(|command| handle.commands.send(command).is_ok())
}

fn stop(handle: Handle) {
    let _ = handle.commands.send(Command::Stop);
    // The runtime gives up on a task that outlasts its shutdown, and that task may still emit.
    if let Ok(mut open) = handle.delivering.lock() {
        *open = false;
    }
    handle.runtime.shutdown_timeout(Duration::from_secs(2));
}

struct Context(*mut c_void);
// The caller promises the context outlives the handle and may be used from any thread.
unsafe impl Send for Context {}
unsafe impl Sync for Context {}

/// Starts the transport. `callback` receives each event as a NUL-terminated
/// JSON string that is valid only for the duration of the call, on a thread
/// this library owns. Returns null when the transport cannot start.
#[unsafe(no_mangle)]
pub extern "C" fn supaterm_iroh_start(callback: Callback, context: *mut c_void) -> *mut Handle {
    let context = Context(context);
    let emit: Emit = Arc::new(move |event| {
        let context = &context;
        if let Ok(json) = serde_json::to_string(&event)
            && let Ok(json) = CString::new(json)
        {
            callback(context.0, json.as_ptr());
        }
    });
    start(emit).map_or(std::ptr::null_mut(), Box::into_raw)
}

/// Sends one JSON command. Returns false when it does not parse or the
/// transport has stopped.
///
/// # Safety
/// `handle` must come from `supaterm_iroh_start` and not have been stopped.
/// `command` must be a NUL-terminated string.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn supaterm_iroh_send(handle: *const Handle, command: *const c_char) -> bool {
    if handle.is_null() || command.is_null() {
        return false;
    }
    let handle = unsafe { &*handle };
    unsafe { CStr::from_ptr(command) }
        .to_str()
        .is_ok_and(|command| send(handle, command))
}

/// Stops the transport and frees the handle. No event is delivered after this
/// returns. Must not be called from the callback.
///
/// # Safety
/// `handle` must come from `supaterm_iroh_start` and not have been stopped.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn supaterm_iroh_stop(handle: *mut Handle) {
    if !handle.is_null() {
        stop(*unsafe { Box::from_raw(handle) });
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    use super::gated;
    use crate::protocol::Event;

    #[test]
    fn nothing_is_delivered_once_the_gate_closes() {
        let delivered = Arc::new(AtomicUsize::new(0));
        let counted = delivered.clone();
        let (emit, delivering) = gated(Arc::new(move |_| {
            counted.fetch_add(1, Ordering::SeqCst);
        }));
        emit(Event::HostStopped);
        *delivering.lock().unwrap() = false;
        emit(Event::HostStopped);
        assert_eq!(delivered.load(Ordering::SeqCst), 1);
    }
}

#[cfg(target_os = "android")]
mod android {
    use std::sync::{Arc, Once};

    use jni::{
        JNIEnv,
        objects::{JClass, JObject, JString, JValue},
        sys::{jboolean, jlong},
    };

    use super::{Handle, send, start, stop};
    use crate::runtime::Emit;

    static CONTEXT: Once = Once::new();

    /// iroh reads the system's DNS servers through the application context,
    /// which has to be registered before the first endpoint exists.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_expo_modules_supatermiroh_IrohNative_start<'local>(
        env: JNIEnv<'local>,
        _class: JClass<'local>,
        context: JObject<'local>,
        listener: JObject<'local>,
    ) -> jlong {
        let (Ok(vm), Ok(context), Ok(listener)) = (
            env.get_java_vm(),
            env.new_global_ref(&context),
            env.new_global_ref(&listener),
        ) else {
            return 0;
        };
        CONTEXT.call_once(|| {
            unsafe {
                ndk_context::initialize_android_context(
                    vm.get_java_vm_pointer().cast(),
                    context.as_obj().as_raw().cast(),
                );
            }
            std::mem::forget(context);
        });
        let emit: Emit = Arc::new(move |event| {
            let Ok(json) = serde_json::to_string(&event) else {
                return;
            };
            if let Ok(mut env) = vm.attach_current_thread()
                && let Ok(json) = env.new_string(json)
            {
                let _ = env.call_method(
                    listener.as_obj(),
                    "onEvent",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&json)],
                );
                let _ = env.exception_clear();
            }
        });
        start(emit).map_or(0, |handle| Box::into_raw(handle) as jlong)
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_expo_modules_supatermiroh_IrohNative_send<'local>(
        mut env: JNIEnv<'local>,
        _class: JClass<'local>,
        handle: jlong,
        command: JString<'local>,
    ) -> jboolean {
        if handle == 0 {
            return 0;
        }
        let handle = unsafe { &*(handle as *const Handle) };
        let Ok(command) = env.get_string(&command) else {
            return 0;
        };
        jboolean::from(send(handle, &String::from(command)))
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_expo_modules_supatermiroh_IrohNative_stop<'local>(
        _env: JNIEnv<'local>,
        _class: JClass<'local>,
        handle: jlong,
    ) {
        if handle != 0 {
            stop(*unsafe { Box::from_raw(handle as *mut Handle) });
        }
    }
}
