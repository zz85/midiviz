//! midiviz #059: Dussek's real-time engine behind a small C ABI for WebAssembly. One module
//! instance runs in an AudioWorklet; JavaScript copies an instrument's two files into the
//! module's memory (`dk_alloc`), builds an engine from them (`dk_create`), queues MIDI at a
//! frame within the next block and renders 128-frame blocks into buffers the engine owns.
//!
//! The engine's sources are Dussek's (`../engine`, AGPL-3.0-or-later), with two changes for a
//! target with neither threads nor files: `par::scope` runs a build's parts one after another,
//! and `Instrument::from_bytes` reads an instrument from memory.
use dussek::velocity::VelocityCurve;
use dussek::{Engine, Event, Instrument};

pub struct Dk {
    engine: Engine,
    left: Vec<f32>,
    right: Vec<f32>,
    input: Vec<f32>,
}

static ERROR: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

fn set_error(msg: String) {
    *ERROR.lock().unwrap_or_else(|e| e.into_inner()) = msg;
}

/// The last error's text (UTF-8) and its length (`dk_error_len`): valid until the next error.
#[unsafe(no_mangle)]
pub extern "C" fn dk_error_ptr() -> *const u8 {
    ERROR.lock().unwrap_or_else(|e| e.into_inner()).as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn dk_error_len() -> usize {
    ERROR.lock().unwrap_or_else(|e| e.into_inner()).len()
}

/// `n` bytes for JavaScript to fill (an instrument's file, a spec's text); freed with `dk_free`.
#[unsafe(no_mangle)]
pub extern "C" fn dk_alloc(n: usize) -> *mut u8 {
    let mut v = vec![0u8; n.max(1)];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` and `n` from one `dk_alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_free(p: *mut u8, n: usize) {
    // SAFETY: allocated by dk_alloc with this length
    drop(unsafe { Vec::from_raw_parts(p, n.max(1), n.max(1)) });
}

unsafe fn text<'a>(p: *const u8, n: usize) -> &'a str {
    if p.is_null() || n == 0 {
        return "";
    }
    // SAFETY: the caller's bytes
    std::str::from_utf8(unsafe { std::slice::from_raw_parts(p, n) }).unwrap_or("")
}

/// An engine for the instrument whose instrument.json (`json`, `json_len` bytes) and data.bin
/// (`data`, `data_len`) JavaScript wrote, at `sr`, tuned by `tuning` (midi2wav's `--tuning` text:
/// `a4=442,mic=2,…`; may be empty). Takes over neither buffer. Null on failure (`dk_error_*`).
///
/// # Safety
/// The four buffers as described.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_create(
    json: *const u8,
    json_len: usize,
    data: *const u8,
    data_len: usize,
    sr: f64,
    tuning: *const u8,
    tuning_len: usize,
    max_frames: u32,
) -> *mut Dk {
    // SAFETY: the caller's buffers
    let (j, d, t) = unsafe {
        (std::slice::from_raw_parts(json, json_len), std::slice::from_raw_parts(data, data_len).to_vec(), text(tuning, tuning_len))
    };
    let made = (|| -> Result<Dk, String> {
        let inst = Instrument::from_bytes(j, d, "instrument").map_err(|e| e.to_string())?;
        let tuning = dussek::spec::tuning(inst.tuning, t).map_err(|e| e.to_string())?;
        let engine = Engine::with_tuning(inst, sr, tuning).map_err(|e| e.to_string())?;
        let n = max_frames.max(1) as usize;
        Ok(Dk { engine, left: vec![0.0; n], right: vec![0.0; n], input: vec![0.0; n] })
    })();
    match made {
        Ok(e) => Box::into_raw(Box::new(e)),
        Err(msg) => {
            set_error(msg);
            std::ptr::null_mut()
        }
    }
}

/// # Safety
/// `e` from `dk_create`, not used afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_destroy(e: *mut Dk) {
    if !e.is_null() {
        // SAFETY: from dk_create
        drop(unsafe { Box::from_raw(e) });
    }
}

/// Live parameters as midi2wav's `--param` text (`room=0.5,volume=1.2,…`); false, with the error,
/// for text it can't read (nothing changed then).
///
/// # Safety
/// A live engine; `n` bytes at `p`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_set_params(e: *mut Dk, p: *const u8, n: usize) -> bool {
    // SAFETY: the caller's engine and text
    let (e, spec) = unsafe { (&mut *e, text(p, n)) };
    match dussek::spec::params(e.engine.params(), spec) {
        Ok(p) => {
            e.engine.set_params(p);
            true
        }
        Err(err) => {
            set_error(err.to_string());
            false
        }
    }
}

/// Let `e`, fresh, take over from `old` (another tuning of the same instrument): the sounding
/// strings go on. False where they don't match.
///
/// # Safety
/// Two distinct live engines.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_adopt(e: *mut Dk, old: *mut Dk) -> bool {
    if e == old {
        return false;
    }
    // SAFETY: the caller's engines
    let (e, old) = unsafe { (&mut *e, &mut *old) };
    e.engine.adopt(&mut old.engine)
}

fn queue(e: &mut Dk, frame: u32, ev: Event) {
    let at = e.engine.now() + frame as u64;
    e.engine.queue(at, ev);
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_note_on(e: *mut Dk, frame: u32, key: u8, velocity: u8) {
    // SAFETY: the caller's engine
    let e = unsafe { &mut *e };
    if !(21..=108).contains(&key) {
        return;
    }
    if velocity == 0 {
        return queue(e, frame, Event::KeyUp { key });
    }
    e.engine.note_seen(velocity);
    let speed = e.engine.hammer_speed(key, VelocityCurve::STRAIGHT.apply(velocity));
    queue(e, frame, Event::NoteOn { key, speed });
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_note_off(e: *mut Dk, frame: u32, key: u8, velocity: u8) {
    // SAFETY: the caller's engine
    let e = unsafe { &mut *e };
    if (21..=108).contains(&key) {
        if velocity > 0 {
            queue(e, frame, Event::ReleaseVelocity { key, velocity: velocity.min(127) });
        }
        queue(e, frame, Event::KeyUp { key });
    }
}

/// What: 0 sustain depth, 1 soft depth, 2 sostenuto (> 0.5 down), 3 pitch bend −1…1, 4 mod wheel,
/// 5 channel pressure; `value` 0…1 but for the bend.
///
/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_control(e: *mut Dk, frame: u32, what: u32, value: f32) {
    // SAFETY: the caller's engine
    let e = unsafe { &mut *e };
    let v = if value.is_finite() { value } else { 0.0 };
    let u = v.clamp(0.0, 1.0);
    let ev = match what {
        0 => Event::Pedal { depth: u },
        1 => Event::SoftPedal { depth: u },
        2 => {
            if u > 0.5 {
                Event::SostenutoDown
            } else {
                Event::SostenutoUp
            }
        }
        3 => Event::PitchBend { value: v.clamp(-1.0, 1.0) },
        4 => Event::ModWheel { value: u },
        5 => Event::ChannelPressure { value: u },
        _ => return,
    };
    queue(e, frame, ev);
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_all_keys_up(e: *mut Dk) {
    // SAFETY: the caller's engine
    unsafe { &mut *e }.engine.all_keys_up();
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_silence(e: *mut Dk) {
    // SAFETY: the caller's engine
    unsafe { &mut *e }.engine.silence();
}

/// Render `frames` (at most the engine's `max_frames`) into `dk_left` / `dk_right`; with `input`
/// true, `dk_input`'s mono samples drive the strings (the `input` parameter's level).
///
/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_process(e: *mut Dk, frames: u32, input: bool) {
    // SAFETY: the caller's engine
    let e = unsafe { &mut *e };
    let n = (frames as usize).min(e.left.len());
    let Dk { engine, left, right, input: x } = e;
    if input {
        engine.process_input(&x[..n], &mut left[..n], &mut right[..n]);
    } else {
        engine.process(&mut left[..n], &mut right[..n]);
    }
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_left(e: *mut Dk) -> *mut f32 {
    // SAFETY: the caller's engine
    unsafe { &mut *e }.left.as_mut_ptr()
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_right(e: *mut Dk) -> *mut f32 {
    // SAFETY: the caller's engine
    unsafe { &mut *e }.right.as_mut_ptr()
}

/// # Safety
/// A live engine.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_input(e: *mut Dk) -> *mut f32 {
    // SAFETY: the caller's engine
    unsafe { &mut *e }.input.as_mut_ptr()
}

/// Sounding voices, their string modes, the engine's latency in frames: into `out[0..3]`.
///
/// # Safety
/// A live engine; 3 writable u32 at `out`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dk_stats(e: *const Dk, out: *mut u32) {
    // SAFETY: the caller's engine and buffer
    let (e, out) = unsafe { (&*e, std::slice::from_raw_parts_mut(out, 3)) };
    let s = e.engine.stats();
    out[0] = s.voices as u32;
    out[1] = s.modes as u32;
    out[2] = e.engine.latency() as u32;
}

