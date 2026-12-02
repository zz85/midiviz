//! midiviz (#059): `std::thread::scope` where the target has threads; on wasm32 (one thread, an
//! AudioWorklet or a page) the same calls with each spawned closure run at once, in order. The
//! builds that spread over cores (rooms, notes, levels) give the same values either way: each
//! part is computed on its own and joined in order.
#[cfg(not(target_arch = "wasm32"))]
pub use std::thread::scope;

#[cfg(target_arch = "wasm32")]
pub struct Scope;

#[cfg(target_arch = "wasm32")]
pub struct Handle<T>(T);

#[cfg(target_arch = "wasm32")]
impl<T> Handle<T> {
    pub fn join(self) -> std::thread::Result<T> {
        Ok(self.0)
    }
}

#[cfg(target_arch = "wasm32")]
impl Scope {
    pub fn spawn<F: FnOnce() -> T, T>(&self, f: F) -> Handle<T> {
        Handle(f())
    }
}

#[cfg(target_arch = "wasm32")]
pub fn scope<R>(f: impl FnOnce(&Scope) -> R) -> R {
    f(&Scope)
}
