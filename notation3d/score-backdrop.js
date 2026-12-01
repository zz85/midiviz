/**
 * score-backdrop.js — #055's rolling score as a backdrop behind the pianist (#032).
 *
 * The song is engraved as one endless line (nwc-viewer, as #025 does), built into the
 * same extruded ink, and run through ScoreReveal (reveal.js): notes swirl in on the
 * right, sound at the playhead and leave on the left. Every frame the sheet stands on
 * the line from the camera through her, `distance` cm beyond her, upright and facing
 * the camera, the playhead on that line: so from any side, in any shot, the music
 * plays behind her. Played noteheads light in their staff's colour and fade back.
 *
 *   const bd = createScoreBackdrop({ scene, renderer, camera })
 *   await bd.load(midiBuffer, name)                 // or bd.load(xmlBuffer, 'x.musicxml')
 *   const { midi, xml } = await bd.fromMuseScore(buffer, 'piece.mscz')
 *   each frame, after the camera is placed: bd.update(t, subject)   // subject: her head, page cm
 *   bd.setOption('mode' | 'arrive' | 'ink' | 'size' | 'distance' | 'lift' | 'on', value)
 *
 * The sheet is a child of the page's scene, so a stage set that draws that scene inside
 * its own world (the lake, lake/stage.js) draws it there, lit by its light and in its
 * water's reflection. It casts and takes no shadows.
 */
import * as THREE from 'three'
import { loadNotationEngine, engrave, decodeNotationFile, NWC_BASE } from './nwc-bridge.js'
import { exportMuseScoreMidiAndXml, isMuseScoreFile } from './webmscore-loader.js'
import { midiToScore } from './midi-score.js'
import { patchOpentype, recordElements, buildScoreMeshes } from './vector-recorder.js'
import { buildOnsets, STAFF_COLORS } from './stage.js?v=22'
import { ScoreReveal } from './reveal.js'

export { isMuseScoreFile }

/** MeshStandardMaterial where instance colours > 1.0 become emission (as stage.js's glyphs). */
function glyphMaterial() {
	const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.05 })
	m.onBeforeCompile = sh => {
		sh.fragmentShader = sh.fragmentShader
			.replace('#include <color_fragment>', `
				vec3 instGlow = vec3(0.0);
				#if defined( USE_COLOR )
					instGlow = max(vColor.rgb - vec3(1.0), vec3(0.0));
					diffuseColor.rgb *= min(vColor.rgb, vec3(1.0));
				#endif`)
			.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
				totalEmissiveRadiance += instGlow;`)
	}
	m.customProgramCacheKey = () => 'glyph-hdr-instance'
	return m
}

const upper = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].time <= t) lo = m + 1; else hi = m } return lo }
const FADE = 3 // seconds a played notehead takes to fade back to ink

/**
 * The part of NotationStage that ScoreReveal reads: materials, the score, the theme,
 * the ink colours, and setScore / setTheme / update / setHeadFinish / _updateMirror,
 * which ScoreReveal wraps.
 */
function createHost(renderer, camera) {
	const inkColor = new THREE.Color('#efe3c6')
	const host = {
		renderer, camera,
		opts: { theme: 'night', headFinish: 'satin' },
		theme: { ink: '#efe3c6', staff: '#cdbf9f', text: '#efe3c6', palette: ['#ffb347', '#59b8ff', '#ff6f91', '#7cffb0', '#ffe066', '#c58bff'] },
		get palette() { return this.theme.palette || STAFF_COLORS },
		inkColor, headInk: new THREE.Color('#efe3c6'),
		materials: {
			staff: new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }),
			ink: new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.05 }),
			glyph: glyphMaterial(), head: glyphMaterial(),
			text: new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }),
			inkColor,
		},
		// no paper, desk, light pools or mirror behind her
		paperMat: new THREE.MeshBasicMaterial(), deskMat: new THREE.MeshBasicMaterial(), pools: { visible: false }, mirror: null,
		score: null, _lastT: 0, glow: 0.35,
		_heads: [], _lit: new Set(),
		setScore(built, perStaff) {
			const headState = new Map()
			perStaff.forEach((onsets, si) => {
				for (const o of onsets) for (const h of o.heads) if (!headState.has(h)) headState.set(h, { h, time: o.time, staff: si, color: onsets.color ?? si })
			})
			const pts = []
			for (const onsets of perStaff) for (const o of onsets) pts.push({ time: o.time, x: Math.min(...o.heads.map(h => h.x)), sys: 0 })
			pts.sort((p, q) => p.time - q.time || p.x - q.x)
			const timeline = []
			for (const p of pts) { const l = timeline[timeline.length - 1]; if (!l || Math.abs(l.time - p.time) > 1e-4) timeline.push(p) }
			const b = built.bounds
			const root = new THREE.Group()
			root.add(built.group)
			this.score = { built, root, perStaff, headState, timeline, systems: null, lines: null, centerY: (b.min.y + b.max.y) / 2 }
			this._heads = [...headState.values()].sort((p, q) => p.time - q.time)
			this._lit.clear()
			this._recolorAll(0)
		},
		setTheme() {},
		setHeadFinish() {},
		_updateMirror() {},
		/** Every notehead's colour for time t, from scratch (load, seek, a new ink). */
		_recolorAll(t) {
			const s = this.score
			for (const k of ['staff', 'ink']) this.materials[k].emissive.copy(this.materials[k].color).multiplyScalar(this.glow)
			for (const k of ['glyph', 'head']) this.materials[k].emissive.copy(this.inkColor).multiplyScalar(this.glow)
			if (!s) return
			s.built.setInkColor(this.inkColor)
			this._lit.clear()
			this._paint(t, true)
		},
		_c: new THREE.Color(), _c2: new THREE.Color(),
		_paint(t, all = false) {
			const list = this._heads, lo = upper(list, t - FADE - 0.05), hi = upper(list, t + 1e-3)
			const now = new Set(), touched = new Set(), pal = this.palette
			for (let i = lo; i < hi; i++) {
				const st = list[i], age = t - st.time
				const x = Math.min(1, age / FADE), level = 1 - x * x * (3 - 2 * x)
				const flash = Math.exp(-age / 0.25)
				const c = this._c.copy(this.headInk).lerp(this._c2.set(pal[st.color % pal.length]).multiplyScalar(2.6 + 3 * flash), level)
				st.h.mesh.setColorAt(st.h.index, c); touched.add(st.h.mesh); now.add(st)
			}
			for (const st of this._lit) if (!now.has(st)) { st.h.mesh.setColorAt(st.h.index, this.headInk); touched.add(st.h.mesh) }
			this._lit = now
			for (const m of touched) m.instanceColor.needsUpdate = true
			void all
		},
		update(t) {
			if (!this.score) return
			if (Math.abs(t - this._lastT) > 0.6) this._recolorAll(t)
			else this._paint(t)
			this._lastT = t
		},
	}
	return host
}

export function createScoreBackdrop({ scene, renderer, camera }) {
	const host = createHost(renderer, camera)
	const reveal = new ScoreReveal(host)
	const opts = { on: true, mode: 'window', arrive: 'curl', leave: 'curl', ink: 'ivory', size: 5, distance: 320, lift: -60, lean: 0.7, floor: 5, lead: 2.5, hold: 2.5 }
	for (const [k, v] of Object.entries({ mode: opts.mode, arrive: opts.arrive, leave: opts.leave, lead: opts.lead, hold: opts.hold, paper: 'hidden', ink: opts.ink, flyUnits: true, density: 0.35, flyDur: 1.8, flyDist: 24 })) reveal.setOption(k, v)
	const holder = new THREE.Group()
	holder.name = 'score backdrop'
	holder.visible = false
	scene.add(holder)
	let notation = null, token = 0, title = ''
	const measureCtx = document.createElement('canvas').getContext('2d')

	async function engine() {
		if (!notation) { notation = await loadNotationEngine(); patchOpentype(notation.opentype) }
		return notation
	}

	function build(data, hitsFn) {
		if (data.info) data.info.title = ''
		const { elements, staves, fontSize } = engrave(notation, data, { layout: 'scroll' })
		const built = buildScoreMeshes(recordElements(elements, measureCtx), { fontSize, materials: host.materials })
		const byTrack = (data._trackCount ?? 0) >= 2
		const perStaff = buildOnsets(hitsFn(staves), built.heads, staves.length, { byTrack })
		built.group.traverse(o => { o.castShadow = false; o.receiveShadow = false })
		if (host.score) {
			host.score.root.removeFromParent()
			host.score.root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.userData.isText) { o.material.map?.dispose(); o.material.dispose() } })
		}
		host.setScore(built, perStaff)
		holder.add(host.score.root)
		console.log(`score backdrop: ${elements.length} elements, ${built.heads.size} noteheads`)
	}

	const api = {
		group: holder, reveal, host,
		get loaded() { return !!host.score },
		/** MuseScore: the MIDI to play and the MusicXML to print, from one load. */
		fromMuseScore(buffer, filename) {
			return exportMuseScoreMidiAndXml(buffer, filename, { scriptUrl: new URL('vendor/webmscore/webmscore.js', NWC_BASE).href })
		},
		/** Engrave a song: a Standard MIDI File, or anything decodeNotationFile reads (MusicXML, NWC, MuseScore). */
		async load(buffer, filename = 'song.mid') {
			const my = ++token
			title = filename
			try {
				await engine()
				if (my !== token) return false
				const isMidi = new Uint8Array(buffer, 0, 4).every((b, i) => b === [0x4d, 0x54, 0x68, 0x64][i])
				if (isMidi) {
					const midi = new window.Midi(buffer)
					const { data, trackCount } = midiToScore(midi, filename, { staffMode: 'piano' })
					data._trackCount = trackCount
					build(data, staves => {
						const hits = []
						staves.forEach((st, si) => { for (const tok of st.tokens) if (tok._onset) hits.push({ time: midi.header.ticksToSeconds(tok._tick), staff: si, token: tok }) })
						return hits
					})
				} else {
					const data = await decodeNotationFile(notation, buffer, filename)
					if (my !== token) return false
					build(data, () => notation.audio.buildNoteEvents(data).notes.map(n => ({ time: n.time, staff: n.staffIndex, token: n.token })))
				}
				return true
			} catch (e) {
				console.warn('score backdrop: could not engrave ' + title, e)
				return false
			}
		},
		clear() { ++token; if (host.score) { host.score.root.removeFromParent(); host.score = null } },
		setOption(key, value) {
			opts[key] = value
			if (key in { mode: 1, arrive: 1, leave: 1, ink: 1, lead: 1, hold: 1 }) reveal.setOption(key, value)
		},
		get opts() { return opts },

		/**
		 * Stand the sheet behind `subject` (page cm) as the camera sees it, and advance it to song time t.
		 * Call after the camera is placed for the frame; `show` false hides it (another stage).
		 */
		update(t, subject, show = true) {
			const s = host.score
			holder.visible = !!(show && opts.on && s)
			if (!holder.visible) return
			const g = s.root
			// the playhead's x along the line of music
			const tl = s.timeline
			let px = tl[0]?.x ?? 0
			const i = upper(tl, t)
			if (i >= tl.length) px = tl[tl.length - 1].x
			else if (i > 0) { const a = tl[i - 1], b = tl[i]; px = a.x + (b.x - a.x) * Math.min(1, Math.max(0, (t - a.time) / Math.max(1e-3, b.time - a.time))) }
			// the line from the camera through her, flat: the sheet stands across it, beyond her
			const cam = camera.getWorldPosition(_cam)
			const dir = _dir.copy(subject).sub(cam); dir.y = 0
			if (dir.lengthSq() < 1) dir.set(0, 0, -1)
			dir.normalize()
			const S = opts.size // cm per staff space
			// out of the page: toward the camera, leant back `lean` of the way to face it as it looks down
			const zAxis = _z.copy(dir).negate().lerp(_r.copy(subject).sub(cam).normalize().negate(), opts.lean).normalize()
			const yAxis = _y.set(0, 1, 0).addScaledVector(zAxis, -zAxis.y).normalize()
			const xAxis = _x.crossVectors(yAxis, zAxis)          // reading direction: the camera's right
			// along the camera's own line through a point just above her head, so the playhead sits
			// behind her in the frame; never so low that the staves dip under the floor (or the water)
			const aim = _aim.copy(subject); aim.y += opts.lift
			const ray = _ray.copy(aim).sub(cam)
			const flat = Math.hypot(ray.x, ray.z) || 1
			const anchor = _a.copy(aim).addScaledVector(ray, opts.distance / flat)
			const half = (s.built.bounds.max.y - s.built.bounds.min.y) / 2 * S
			anchor.y = Math.max(anchor.y, half * yAxis.y + opts.floor)
			g.matrixAutoUpdate = false
			_m.makeBasis(xAxis.multiplyScalar(S), yAxis.multiplyScalar(S), zAxis.multiplyScalar(S))
			_m.setPosition(anchor.x - _x.x * px - _y.x * s.centerY, anchor.y - _x.y * px - _y.y * s.centerY, anchor.z - _x.z * px - _y.z * s.centerY)
			g.matrix.copy(_m)
			g.updateMatrixWorld(true)
			host.update(t)
		},
	}
	return api
}

const _cam = new THREE.Vector3(), _dir = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _a = new THREE.Vector3(), _aim = new THREE.Vector3(), _ray = new THREE.Vector3(), _r = new THREE.Vector3(), _m = new THREE.Matrix4()
