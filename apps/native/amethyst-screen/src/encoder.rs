use std::{
    ffi::{CStr, c_char, c_void},
    ptr::NonNull,
};

unsafe extern "C" {
    fn amethyst_video_encoder_create(
        hevc: bool,
        width: i32,
        height: i32,
        fps: i32,
        bitrate: i32,
        error: *mut c_char,
        capacity: usize,
    ) -> *mut c_void;
    fn amethyst_video_encoder_destroy(encoder: *mut c_void);
    fn amethyst_video_encoder_next_device(
        encoder: *mut c_void,
        error: *mut c_char,
        capacity: usize,
    ) -> bool;
    fn amethyst_video_encoder_backend(encoder: *const c_void) -> *const c_char;
    fn amethyst_video_encoder_send(
        encoder: *mut c_void,
        bytes: *const u8,
        length: usize,
        time_us: i64,
        error: *mut c_char,
        capacity: usize,
    ) -> i32;
    fn amethyst_video_encoder_receive(
        encoder: *mut c_void,
        bytes: *mut *const u8,
        length: *mut usize,
        keyframe: *mut bool,
        error: *mut c_char,
        capacity: usize,
    ) -> i32;
}

pub struct VideoEncoder {
    native: NonNull<c_void>,
}

impl VideoEncoder {
    pub fn new(width: u32, height: u32, fps: u32, bitrate: u32) -> Result<Self, String> {
        let mut error = [0 as c_char; 512];
        let native = unsafe {
            amethyst_video_encoder_create(
                false,
                width as i32,
                height as i32,
                fps as i32,
                bitrate as i32,
                error.as_mut_ptr(),
                error.len(),
            )
        };
        let native = NonNull::new(native).ok_or_else(|| err_str(&error))?;
        let backend = unsafe { CStr::from_ptr(amethyst_video_encoder_backend(native.as_ptr())) };
        eprintln!("amethyst-screen: encoder={}", backend.to_string_lossy());
        Ok(Self { native })
    }

    pub fn next_device(&mut self) -> bool {
        let mut error = [0 as c_char; 512];
        unsafe { amethyst_video_encoder_next_device(self.native.as_ptr(), error.as_mut_ptr(), error.len()) }
    }

    pub fn send(&mut self, nv12: &[u8], pts_us: i64) -> Result<(), String> {
        let mut error = [0 as c_char; 512];
        let rc = unsafe {
            amethyst_video_encoder_send(
                self.native.as_ptr(),
                nv12.as_ptr(),
                nv12.len(),
                pts_us,
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if rc < 0 { Err(err_str(&error)) } else { Ok(()) }
    }

    pub fn receive(&mut self) -> Result<Option<(Vec<u8>, bool)>, String> {
        let mut ptr: *const u8 = std::ptr::null();
        let mut len: usize = 0;
        let mut keyframe = false;
        let mut error = [0 as c_char; 512];
        let rc = unsafe {
            amethyst_video_encoder_receive(
                self.native.as_ptr(),
                &mut ptr,
                &mut len,
                &mut keyframe,
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if rc < 0 {
            return Err(err_str(&error));
        }
        if rc == 0 || ptr.is_null() || len == 0 {
            return Ok(None);
        }
        let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
        Ok(Some((slice.to_vec(), keyframe)))
    }
}

impl Drop for VideoEncoder {
    fn drop(&mut self) {
        unsafe { amethyst_video_encoder_destroy(self.native.as_ptr()) };
    }
}

fn err_str(buf: &[c_char]) -> String {
    unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().into_owned()
}

