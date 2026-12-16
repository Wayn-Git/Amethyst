mod encoder;
mod portal;

use std::{
    ffi::c_void,
    io::{BufWriter, Write},
    os::fd::AsRawFd,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};

use anyhow::{Context, Result};
use encoder::VideoEncoder;

type FrameCb = extern "C" fn(*const u8, usize, i64, *mut c_void);

unsafe extern "C" {
    fn amethyst_pw_capture_run(
        pw_fd: i32,
        node_id: u32,
        target_w: i32,
        target_h: i32,
        fps: i32,
        cb: FrameCb,
        user_data: *mut c_void,
        stop_flag: *const u8,
    ) -> i32;
}

static STOP_FLAG: AtomicBool = AtomicBool::new(false);

struct PipelineCtx {
    enc: VideoEncoder,
    out: BufWriter<std::io::StdoutLock<'static>>,
    seq: u32,
}

extern "C" fn on_frame(nv12_ptr: *const u8, len: usize, pts_us: i64, user_data: *mut c_void) {
    if nv12_ptr.is_null() || len == 0 || user_data.is_null() {
        return;
    }
    let ctx = unsafe { &mut *(user_data as *mut PipelineCtx) };
    let nv12 = unsafe { std::slice::from_raw_parts(nv12_ptr, len) };

    if let Err(err) = ctx.enc.send(nv12, pts_us) {
        eprintln!("amethyst-screen: send error ({err}), trying next encoder");
        if !ctx.enc.next_device() || ctx.enc.send(nv12, pts_us).is_err() {
            return;
        }
    }

    loop {
        match ctx.enc.receive() {
            Ok(Some((bytes, key))) => {
                let mut hdr = [0u8; 9];
                let payload_len = (5 + bytes.len()) as u32;
                hdr[0..4].copy_from_slice(&payload_len.to_be_bytes());
                hdr[4] = if key { 0x01 } else { 0x00 };
                hdr[5..9].copy_from_slice(&ctx.seq.to_be_bytes());
                ctx.seq = ctx.seq.wrapping_add(1);
                if ctx.out.write_all(&hdr).is_err()
                    || ctx.out.write_all(&bytes).is_err()
                    || ctx.out.flush().is_err()
                {
                    STOP_FLAG.store(true, Ordering::Relaxed);
                    break;
                }
            }
            Ok(None) => break,
            Err(err) => {
                eprintln!("amethyst-screen: receive error: {err}");
                break;
            }
        }
    }
}

struct Args {
    width: u32,
    height: u32,
    fps: u32,
    bitrate: u32,
    monitor: usize,
    token_file: Option<PathBuf>,
}

fn parse_args() -> Args {
    let mut a = Args {
        width: 1280,
        height: 720,
        fps: 30,
        bitrate: 4_000_000,
        monitor: 0,
        token_file: None,
    };
    let mut it = std::env::args().skip(1);
    while let Some(k) = it.next() {
        let Some(v) = it.next() else { break };
        match k.as_str() {
            "--width" => a.width = v.parse().unwrap_or(1280),
            "--height" => a.height = v.parse().unwrap_or(720),
            "--fps" => a.fps = v.parse().unwrap_or(30),
            "--bitrate" => a.bitrate = v.parse().unwrap_or(4_000_000),
            "--monitor" => a.monitor = v.parse().unwrap_or(0),
            "--token-file" => a.token_file = Some(PathBuf::from(v)),
            _ => {}
        }
    }
    a
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = parse_args();
    let saved_token = args
        .token_file
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    let grant = portal::open_screencast(saved_token.as_deref())
        .await
        .context("Failed to open ScreenCast portal")?;

    if let (Some(tok), Some(path)) = (&grant.restore_token, &args.token_file) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, tok);
    }

    let idx = args.monitor.min(grant.streams.len().saturating_sub(1));
    let node_id = grant.streams[idx].node_id;

    let enc = VideoEncoder::new(args.width, args.height, args.fps, args.bitrate)
        .map_err(|e| anyhow::anyhow!("Encoder init failed: {e}"))?;

    let stdout_lock = Box::leak(Box::new(std::io::stdout())).lock();
    let mut ctx = PipelineCtx {
        enc,
        out: BufWriter::with_capacity(65536, stdout_lock),
        seq: 0,
    };

    let rc = unsafe {
        amethyst_pw_capture_run(
            grant.pw_fd.as_raw_fd(),
            node_id,
            args.width as i32,
            args.height as i32,
            args.fps as i32,
            on_frame,
            (&mut ctx as *mut PipelineCtx).cast(),
            STOP_FLAG.as_ptr() as *const u8,
        )
    };
    if rc < 0 {
        anyhow::bail!("PipeWire capture exited with {rc}");
    }
    Ok(())
}

