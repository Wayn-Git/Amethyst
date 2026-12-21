//! Minimal zero-dependency C-ABI JNI exports for `app.amethyst.companion.AmethystLinkPlugin`.

use std::{
    ffi::{CStr, CString, c_char, c_void},
    net::SocketAddr,
    path::PathBuf,
    sync::{Mutex, OnceLock},
};

use tokio::runtime::Runtime;

use crate::{ClientTunnel, load_or_create_secret_key};

static RUNTIME: OnceLock<Runtime> = OnceLock::new();
static TUNNEL: OnceLock<Mutex<Option<ClientTunnel>>> = OnceLock::new();

fn runtime() -> &'static Runtime {
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime")
    })
}

fn tunnel_slot() -> &'static Mutex<Option<ClientTunnel>> {
    TUNNEL.get_or_init(|| Mutex::new(None))
}

#[repr(C)]
#[allow(non_camel_case_types)]
pub struct JNINativeInterface {
    _reserved: [*const c_void; 167],
    pub new_string_utf: Option<unsafe extern "C" fn(*mut *const JNINativeInterface, *const c_char) -> *mut c_void>,
    _pad2: [*const c_void; 1],
    pub get_string_utf_chars: Option<unsafe extern "C" fn(*mut *const JNINativeInterface, *mut c_void, *mut u8) -> *const c_char>,
    pub release_string_utf_chars: Option<unsafe extern "C" fn(*mut *const JNINativeInterface, *mut c_void, *const c_char)>,
}

pub type JNIEnv = *mut *const JNINativeInterface;

#[allow(unsafe_code)]
unsafe fn jstring_to_string(env: JNIEnv, jstr: *mut c_void) -> Option<String> {
    if env.is_null() || jstr.is_null() {
        return None;
    }
    let vtable = unsafe { &**env };
    let get = vtable.get_string_utf_chars?;
    let rel = vtable.release_string_utf_chars?;
    let ptr = unsafe { get(env, jstr, std::ptr::null_mut()) };
    if ptr.is_null() {
        return None;
    }
    let out = unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned();
    unsafe { rel(env, jstr, ptr) };
    Some(out)
}

#[allow(unsafe_code)]
unsafe fn string_to_jstring(env: JNIEnv, text: &str) -> *mut c_void {
    if env.is_null() {
        return std::ptr::null_mut();
    }
    let vtable = unsafe { &**env };
    let Some(make) = vtable.new_string_utf else {
        return std::ptr::null_mut();
    };
    let clean = CString::new(text).unwrap_or_else(|_| CString::new("{}").unwrap());
    unsafe { make(env, clean.as_ptr()) }
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Java_app_amethyst_companion_AmethystLinkPlugin_nativeEndpointId(
    env: JNIEnv,
    _class: *mut c_void,
    j_data_dir: *mut c_void,
) -> *mut c_void {
    let Some(data_dir) = (unsafe { jstring_to_string(env, j_data_dir) }) else {
        return unsafe { string_to_jstring(env, "") };
    };
    let id = load_or_create_secret_key(&PathBuf::from(data_dir))
        .map(|k| k.public().to_string())
        .unwrap_or_default();
    unsafe { string_to_jstring(env, &id) }
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Java_app_amethyst_companion_AmethystLinkPlugin_nativeStart(
    env: JNIEnv,
    _class: *mut c_void,
    j_data_dir: *mut c_void,
    j_pc_endpoint_id: *mut c_void,
) -> *mut c_void {
    let data_dir = unsafe { jstring_to_string(env, j_data_dir) }.unwrap_or_default();
    let pc_id_raw = unsafe { jstring_to_string(env, j_pc_endpoint_id) }.unwrap_or_default();

    let res_json = match pc_id_raw.trim().parse() {
        Ok(pc_id) => {
            if let Some(old) = tunnel_slot().lock().unwrap().take() {
                runtime().block_on(old.stop());
            }
            let listen: SocketAddr = "127.0.0.1:0".parse().unwrap();
            match runtime().block_on(ClientTunnel::start(PathBuf::from(data_dir), pc_id, listen)) {
                Ok(t) => {
                    let st = t.status();
                    *tunnel_slot().lock().unwrap() = Some(t);
                    serde_json::json!({
                        "ok": true,
                        "port": st.port,
                        "endpointId": st.endpoint_id,
                        "pcEndpointId": st.pc_endpoint_id,
                    })
                    .to_string()
                }
                Err(e) => serde_json::json!({"ok": false, "error": e.to_string()}).to_string(),
            }
        }
        Err(e) => serde_json::json!({"ok": false, "error": format!("invalid endpoint id: {e}")}).to_string(),
    };
    unsafe { string_to_jstring(env, &res_json) }
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Java_app_amethyst_companion_AmethystLinkPlugin_nativeStop(
    _env: JNIEnv,
    _class: *mut c_void,
) {
    if let Some(old) = tunnel_slot().lock().unwrap().take() {
        runtime().block_on(old.stop());
    }
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Java_app_amethyst_companion_AmethystLinkPlugin_nativeNetworkChanged(
    _env: JNIEnv,
    _class: *mut c_void,
) {
    if let Some(t) = tunnel_slot().lock().unwrap().as_ref() {
        let _guard = runtime().enter();
        t.network_changed();
    }
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Java_app_amethyst_companion_AmethystLinkPlugin_nativeStatus(
    env: JNIEnv,
    _class: *mut c_void,
) -> *mut c_void {
    let payload = if let Some(t) = tunnel_slot().lock().unwrap().as_ref() {
        let st = t.status();
        serde_json::json!({
            "running": st.running,
            "connected": st.connected,
            "path": st.path,
            "rttMs": st.rtt_ms,
            "port": st.port,
            "endpointId": st.endpoint_id,
            "pcEndpointId": st.pc_endpoint_id,
            "error": st.error,
        })
        .to_string()
    } else {
        serde_json::json!({"running": false, "connected": false, "path": "stopped", "rttMs": -1, "port": 0}).to_string()
    };
    unsafe { string_to_jstring(env, &payload) }
}

