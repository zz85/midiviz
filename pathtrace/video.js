// Experiment #045: path-traced frames for the video export.
//
// notation3d/video-export.js asks for each picture through o.frameSource after
// the page has stepped to that frame's song time (body, hands, keys, hair,
// director camera). This snapshots that moment, traces it with one tracer kept
// for the whole export (createTraceSession), and optionally runs the page's
// effects on it (post.js). The scene and BVH are rebuilt every frame: simple,
// and the cost is printed per frame so it can be judged before optimising.
// The copied stage is kept from frame to frame (createSnapshotCache): what
// has not changed keeps its copy and its BVH, what deforms is refreshed in
// place; the frame's own parts (the hair ribbons) are freed after it is
// traced (disposeSnapshot), and the tracer is replaced periodically (the
// cache, and the BVHs on it, outlive that). Each frame logs its time, split,
// and what the cache reused.
//
//   const pt = pathTracedFrames(stage, { engine, samples, bounces, denoise, hairFraction, fx, width, height, signal,
//     recycleEvery: 24 }) // tracer-session lifetime in frames; 0 keeps it until dispose()
//   exportVideo({ ..., frameSource: pt.frame })   then   pt.dispose()
//
// stage: the same adapter as still.js (scene, camera, hair(), envScene,
// envIntensity, fx()), plus liveExposure(): the exposure the page draws this
// frame with (the director's fades included).

import { snapshotScene, snapshotCamera, bakeEnvironment, disposeSnapshot, createSnapshotCache } from './snapshot.js'
import { createTraceSession, lensFromBokeh } from './engines.js'
import { finishTrace, HDR_SCALE } from './post.js'

// Default tracer-session lifetime in video frames. Set recycleEvery to 0 to
// keep one session until the frame source is disposed.
export const DEFAULT_RECYCLE_EVERY = 24

export function pathTracedFrames(stage, o) {
  const { engine, width, height, samples, bounces, denoise, hairFraction = 0.5, fx = false, signal,
    recycleEvery = DEFAULT_RECYCLE_EVERY } = o
  if (!Number.isInteger(recycleEvery) || recycleEvery < 0) throw new RangeError('recycleEvery must be a non-negative integer')
  let session = null, env = null, set = null, used = 0
  const cache = o.cache === false ? null : createSnapshotCache()
  const stats = { frames: 0, ms: 0, last: null }

  async function frame() {
    const t0 = performance.now()
    if (session && recycleEvery > 0 && used >= recycleEvery) { session.dispose(); session = null }
    if (!session) { session = await createTraceSession(engine, { width, height, bounces, denoise, toneMapping: fx ? 'linear' : 'agx' }); used = 0 }
    used++
    // (a stage set's stand-ins, baked once a video: the lake's sky, water and lights)
    set ??= stage.traceSet?.() ?? false
    env ||= set ? set.envMap : stage.envScene ? bakeEnvironment(stage.envScene, { intensity: stage.envIntensity }) : null
    const camera = snapshotCamera(stage.camera, width / height)
    const snap = snapshotScene(stage.scene, { camera, hair: stage.hair(), envMap: env, hairFraction, cache, extras: set?.extras, background: set?.background })
    const exposure = stage.liveExposure() * (set?.exposure ?? 1)
    try {
      // (the page's depth of field this frame, as a lens: engines.js lensFromBokeh)
      const dof = lensFromBokeh(stage.dof?.() || {}, camera)
      const r = await session.frame({ scene: snap.scene, camera, samples, exposure: fx ? 1 / HDR_SCALE : exposure, signal, dof })
      const tf = performance.now()
      const out = fx ? finishTrace(r.canvas, { ...stage.fx(), exposure }).fx : r.canvas
      const fxMs = fx ? Math.round(performance.now() - tf) : 0
      const ms = performance.now() - t0
      stats.frames++; stats.ms += ms
      const T = r.times
      stats.last = { ms: Math.round(ms), snapshot: snap.stats.ms, setup: T.setup, trace: T.trace, denoise: T.denoise, fx: fxMs }
      // the rest: starting a tracer (first frame, after a recycle), presenting and copying the picture
      const rest = Math.round(ms - snap.stats.ms - T.setup - T.trace - (T.denoise || 0) - fxMs)
      const C = snap.stats.cache
      // (Chrome: the JS heap, to see whether it still grows frame by frame)
      const mem = performance.memory
      console.log(`[pt video] frame ${stats.frames}: ${(ms / 1000).toFixed(1)} s (snapshot ${snap.stats.ms} ms, scene ${T.setup} ms, trace ${T.trace} ms`
        + (T.denoise != null ? `, denoise ${T.denoise} ms` : '') + (fx ? `, effects ${fxMs} ms` : '') + `, other ${rest} ms)`
        + (C ? ` · cache: ${C.reused} kept, ${C.refreshed} refreshed, ${C.built} built (${(C.builtTriangles / 1e3).toFixed(0)} k triangles)` : '')
        + (mem ? ` · JS heap ${(mem.usedJSHeapSize / 2 ** 20).toFixed(0)} MB of ${(mem.jsHeapSizeLimit / 2 ** 20).toFixed(0)} MB` : ''))
      o.onFrame?.(stats)
      return out
    } finally {
      disposeSnapshot(snap)
    }
  }
  return { frame, stats, dispose() { session?.dispose(); session = null; cache?.dispose() } }
}
