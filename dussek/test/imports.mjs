import { readFileSync } from 'node:fs'
const m = new WebAssembly.Module(readFileSync(new URL('../wasm/target/wasm32-unknown-unknown/release/dussek_wasm.wasm', import.meta.url)))
console.log('imports', WebAssembly.Module.imports(m))
console.log('exports', WebAssembly.Module.exports(m).map(e => e.name).join(' '))
