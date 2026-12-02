//! The same passage as test/render.mjs, through the same C ABI built natively: the reference the
//! wasm build is compared with (test/compare.mjs). `cargo run --release --example native -- <instrument dir> <events.json> <out.f32>`
use dussek_wasm::*;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let dir = std::path::Path::new(&a[1]);
    let json = std::fs::read(dir.join("instrument.json")).unwrap();
    let data = std::fs::read(dir.join("data.bin")).unwrap();
    let ev: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&a[2]).unwrap()).unwrap();
    let sr = ev["sr"].as_f64().unwrap();
    let frames = ev["frames"].as_u64().unwrap() as usize;
    let evs = ev["events"].as_array().unwrap();
    unsafe {
        let e = dk_create(json.as_ptr(), json.len(), data.as_ptr(), data.len(), sr, std::ptr::null(), 0, 128);
        assert!(!e.is_null());
        let (mut l, mut r) = (Vec::with_capacity(frames), Vec::with_capacity(frames));
        let mut i = 0;
        let mut f = 0;
        while f < frames {
            while i < evs.len() && (evs[i][0].as_u64().unwrap() as usize) < f + 128 {
                let x = &evs[i];
                let o = (x[0].as_u64().unwrap() as usize - f) as u32;
                match x[1].as_str().unwrap() {
                    "on" => dk_note_on(e, o, x[2].as_u64().unwrap() as u8, x[3].as_u64().unwrap() as u8),
                    "off" => dk_note_off(e, o, x[2].as_u64().unwrap() as u8, 0),
                    _ => dk_control(e, o, x[2].as_u64().unwrap() as u32, x[3].as_f64().unwrap() as f32),
                }
                i += 1;
            }
            dk_process(e, 128, false);
            let n = 128.min(frames - f);
            l.extend_from_slice(std::slice::from_raw_parts(dk_left(e), n));
            r.extend_from_slice(std::slice::from_raw_parts(dk_right(e), n));
            f += 128;
        }
        let bytes: Vec<u8> = l.iter().chain(&r).flat_map(|v| v.to_le_bytes()).collect();
        std::fs::write(&a[3], bytes).unwrap();
    }
}
