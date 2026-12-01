const DEFAULT_TIMEOUT_MS = 60000
const MAX_MUSESCORE_BYTES = 100 * 1024 * 1024

let loadPromise = null
let scriptEl = null

/** True when a name identifies a MuseScore 3/4 score. */
export function isMuseScoreFile(filename = '') {
	return /\.(?:mscz|mscx)(?:[?#].*)?$/i.test(filename)
}

function museScoreFormat(filename) {
	const match = String(filename).match(/\.(mscz|mscx)(?:[?#].*)?$/i)
	if (!match) throw new Error(`Unsupported MuseScore file type: ${filename || '(unnamed file)'}`)
	return match[1].toLowerCase()
}

function asBytes(buffer) {
	if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer)
	if (ArrayBuffer.isView(buffer)) return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
	throw new TypeError('MuseScore input must be an ArrayBuffer or typed array')
}

function asXmlText(value) {
	if (typeof value === 'string') return value
	if (value instanceof ArrayBuffer) return new TextDecoder().decode(value)
	if (ArrayBuffer.isView(value)) return new TextDecoder().decode(value)
	throw new Error('WebMscore returned MusicXML in an unsupported form')
}

/** Load WebMscore and wait for its WASM runtime, once and only when needed. */
export function ensureWebMscore(scriptUrl, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
	if (!scriptUrl) return Promise.reject(new Error('WebMscore runtime URL is required'))
	if (loadPromise) return loadPromise

	loadPromise = new Promise((resolve, reject) => {
		let timer = null
		let settled = false

		const cleanup = removeScript => {
			if (timer) clearTimeout(timer)
			timer = null
			if (removeScript && scriptEl?.parentNode) scriptEl.parentNode.removeChild(scriptEl)
			if (removeScript) scriptEl = null
		}
		const fail = error => {
			if (settled) return
			settled = true
			cleanup(true)
			loadPromise = null
			reject(error instanceof Error ? error : new Error(String(error)))
		}
		const ready = api => {
			if (!api?.load || typeof api.ready?.then !== 'function') return fail(new Error('WebMscore script loaded without its API or readiness promise'))
			Promise.resolve(api.ready).then(() => {
				if (settled) return
				settled = true
				cleanup(false)
				resolve(api)
			}, error => fail(new Error(`WebMscore WASM initialization failed: ${error?.message || error}`)))
		}

		timer = setTimeout(() => fail(new Error(`WebMscore load timed out after ${timeoutMs}ms`)), timeoutMs)
		if (window.WebMscore) return ready(window.WebMscore)

		scriptEl = document.createElement('script')
		scriptEl.src = scriptUrl
		scriptEl.async = true
		scriptEl.onload = () => ready(window.WebMscore)
		scriptEl.onerror = () => fail(new Error(`Failed to load WebMscore from ${scriptUrl}`))
		document.head.appendChild(scriptEl)
	})
	return loadPromise
}

/** Decode a MuseScore file with WebMscore and return UTF-8 MusicXML bytes. */
export async function exportMuseScoreMusicXML(buffer, filename, { scriptUrl, timeoutMs, api, maxBytes = MAX_MUSESCORE_BYTES } = {}) {
	const format = museScoreFormat(filename)
	const bytes = asBytes(buffer)
	if (!bytes.byteLength) throw new Error(`MuseScore file is empty: ${filename}`)
	if (bytes.byteLength > maxBytes) {
		throw new Error(`MuseScore file is too large (${Math.ceil(bytes.byteLength / 1024 / 1024)} MB; limit ${Math.ceil(maxBytes / 1024 / 1024)} MB)`)
	}

	const WebMscore = api || await ensureWebMscore(scriptUrl, { timeoutMs })
	let score = null
	try {
		try {
			score = await WebMscore.load(format, bytes)
		} catch (error) {
			throw new Error(`WebMscore could not open ${filename}: ${error?.message || error}`)
		}
		const xml = asXmlText(await score.saveXml())
		if (!xml.trim()) throw new Error(`WebMscore produced empty MusicXML for ${filename}`)
		return new TextEncoder().encode(xml).buffer
	} finally {
		try { score?.destroy() } catch (_) { /* best-effort WASM cleanup */ }
	}
}

/**
 * Decode a MuseScore file once and return both what it plays and what it prints:
 * `{ midi, xml }`, each an ArrayBuffer (Standard MIDI File bytes, UTF-8 MusicXML).
 * MuseScore writes the two piano staves as two tracks, the upper staff first.
 */
export async function exportMuseScoreMidiAndXml(buffer, filename, { scriptUrl, timeoutMs, api, maxBytes = MAX_MUSESCORE_BYTES } = {}) {
	const format = museScoreFormat(filename)
	const bytes = asBytes(buffer)
	if (!bytes.byteLength) throw new Error(`MuseScore file is empty: ${filename}`)
	if (bytes.byteLength > maxBytes) {
		throw new Error(`MuseScore file is too large (${Math.ceil(bytes.byteLength / 1024 / 1024)} MB; limit ${Math.ceil(maxBytes / 1024 / 1024)} MB)`)
	}
	const WebMscore = api || await ensureWebMscore(scriptUrl, { timeoutMs })
	let score = null
	try {
		try {
			score = await WebMscore.load(format, bytes)
		} catch (error) {
			throw new Error(`WebMscore could not open ${filename}: ${error?.message || error}`)
		}
		const m = await score.saveMidi()
		const midi = m instanceof ArrayBuffer ? m : ArrayBuffer.isView(m) ? m.buffer.slice(m.byteOffset, m.byteOffset + m.byteLength) : null
		if (!midi?.byteLength) throw new Error(`WebMscore produced no MIDI for ${filename}`)
		const xml = asXmlText(await score.saveXml())
		if (!xml.trim()) throw new Error(`WebMscore produced empty MusicXML for ${filename}`)
		return { midi, xml: new TextEncoder().encode(xml).buffer }
	} finally {
		try { score?.destroy() } catch (_) { /* best-effort WASM cleanup */ }
	}
}
