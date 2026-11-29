// Experiment #045: the candlelit chamber for the pianist's stage.
//
// A copy of the Candlelit chamber from #030's stage presets
// (concertstage/stage-presets.js: candleChamber, its environment panels and
// its light colours), kept here so #045 does not depend on that file while it
// is being worked on. If the two diverge, that file is the original.
//
//   const set = buildCandleChamber(THREE, lowQuality, { gpu, flameMode })   // { root, update(dt, time), flames, setFlames(mode) }
//   (the flames, wax, wicks and draughts: candles/flames.js; flameMode or ?flames= shader | flipbook | classic)
//   const env = candleEnvironment(THREE)                // { scene, sigma, far }: the panels, for PMREM and the path tracers
//
// Turned a quarter round from #030's (FACING): #030 puts the back wall across
// the keyboard from her (-z), so she plays facing it with her back to the
// hall. In a recital the piano stands side-on, its lid opening to the hall
// (+x, the audience side, az 90 in pianist/director.js) and the wall behind
// the piano's spine (-x): here the wall, the candle tiers and the panels'
// glow are there, and the side candles in front of the keyboard and past the tail.
import { createCandleFlames, waxCandles, wicks, DEFAULTS as FLAME_DEFAULTS } from '../candles/flames.js'
export const FACING = Math.PI / 2
//   CANDLE: background, environment intensity, and #030's candle and concert light rigs

export const CANDLE = {
  environmentIntensity: 0.68,   // (#030's black stage: 0.7)
  stageEnvironmentIntensity: 0.7,
  background: 0x080302,
  lights: {
    key: { color: 0xffbf78, intensity: 4.8 }, back: { color: 0xff8e48, intensity: 2.4 },
    fill: { color: 0xffddb5, intensity: 1.15 }, lid: { color: 0xff9b55, intensity: 0.72 },
  },
  // #030's concert rig, to scale the page's own lights by
  concert: { key: 6, back: 4, fill: 0.9, lid: 0.55 },
}

const seeded = (start = 1) => {
  let state = start
  return () => (state = state * 16807 % 2147483647) / 2147483647
}

export function candleEnvironment(THREE) {
  const panel = (scene, width, height, position, intensity, color = 0xffffff, look = [0, 80, -60]) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
    mesh.position.set(...position); mesh.lookAt(...look); scene.add(mesh)
  }
  const floor = (scene, color, y = -80) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshBasicMaterial({ color }))
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = y; scene.add(mesh)
  }
  // (#030 prefilters the panels here; the caller does, so they stay for the path tracers)
  const s = new THREE.Scene(); s.background = new THREE.Color(0x050201)
  panel(s, 380, 260, [-230, 450, 260], 5.5, 0xffa85e)
  panel(s, 1100, 170, [0, 560, -300], 0.65, 0xff8d48)
  panel(s, 90, 420, [-700, 210, -240], 2.5, 0xff7235)
  panel(s, 90, 420, [700, 210, -240], 2.2, 0xff8a45)
  panel(s, 700, 280, [100, 260, -850], 0.7, 0x864020)
  floor(s, 0x120705)
  // (the room turned with the set; the first panel is the key light's own and stays)
  const up = new THREE.Vector3(0, 1, 0)
  s.children.slice(1, 5).forEach(m => { m.position.applyAxisAngle(up, FACING); m.lookAt(new THREE.Vector3(0, 80, -60).applyAxisAngle(up, FACING)) })
  return { scene: s, sigma: 0.025, far: 5000 }
}

export function buildCandleChamber(THREE, lowQuality = false, { gpu = false, flameMode = null } = {}) {
  const root = new THREE.Group(); root.name = 'stage-candlelit-chamber'
  root.rotation.y = FACING
  const stone = new THREE.MeshStandardMaterial({ color: 0x351812, roughness: 0.82, metalness: 0.02, emissive: 0x100403, emissiveIntensity: 0.7 })
  const trim = new THREE.MeshStandardMaterial({ color: 0x6b3925, roughness: 0.68, emissive: 0x160603, emissiveIntensity: 0.65 })
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1150, 560), stone)
  wall.position.set(0, 265, -500); root.add(wall)
  const archXs = [-330, 0, 330]
  for (const x of archXs) {
    for (const side of [-1, 1]) {
      const column = new THREE.Mesh(new THREE.BoxGeometry(28, 300, 28), trim)
      column.position.set(x + side * 112, 150, -482); column.castShadow = column.receiveShadow = true; root.add(column)
    }
    const arch = new THREE.Mesh(new THREE.TorusGeometry(112, 14, 10, 40, Math.PI), trim)
    arch.position.set(x, 300, -482); arch.castShadow = true; root.add(arch)
    const recess = new THREE.Mesh(new THREE.PlaneGeometry(205, 285), new THREE.MeshStandardMaterial({ color: 0x090302, roughness: 1 }))
    recess.position.set(x, 150, -484); root.add(recess)
  }
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(1150, 22, 36), trim)
  cornice.position.set(0, 505, -478); root.add(cornice)
  // Two shallow altar-like tiers make the rear candles legible as groups,
  // rather than an even field of lights at floor level.
  const tierMaterial = new THREE.MeshStandardMaterial({ color: 0x2f150e, roughness: 0.72, emissive: 0x0d0302, emissiveIntensity: 0.6 })
  for (const [width, height, z] of [[920, 9, -325], [840, 18, -405]]) {
    const tier = new THREE.Mesh(new THREE.BoxGeometry(width, height, 72), tierMaterial)
    tier.position.set(0, height / 2, z); tier.receiveShadow = true; root.add(tier)
  }
  // Small wall sconces reveal the arches in wide shots without washing the
  // chamber. They are practicals, not substitutes for the pianist's key.
  const sconces = [-330, 0, 330].map((x, index) => {
    const bracket = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.2, 15, 8), trim)
    bracket.position.set(x, 185, -466); root.add(bracket)
    const light = new THREE.PointLight(0xff7b36, 52, 190, 2)
    light.position.set(x, 200, -448); light.userData.phase = index * 2.1; root.add(light)
    return { x, light }
  })

  // (#030: 220; a few more here, and a third group in front, so the candles
  // stand round the piano on every side but the wall's)
  const count = lowQuality ? 160 : 300, random = seeded(30), look = seeded(31)   // (look: the new details' own, so the candles stand where they did)
  // the flames (candles/flames.js): drawn cards, a flipbook or the old ellipsoids;
  // the sconces' three after the candles'
  const flames = createCandleFlames(THREE, { count: count + sconces.length, mode: flameMode, gpu, lowQuality })
  const { wax, aGlow, tint, glow: waxGlow } = waxCandles(THREE, count)
  wax.material.userData.glow = waxGlow
  const wick = wicks(THREE, count)
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3()
  const flamePositions = new Float32Array((count + sconces.length) * 3)
  for (let i = 0; i < count; i++) {
    let x, z, front = false
    if (i < count * 0.5) {
      x = (random() - 0.5) * 900; z = -250 - random() * 205
    } else if (i < count * 0.78) {
      const side = random() < 0.5 ? -1 : 1
      x = side * (215 + random() * 285); z = 130 - random() * 430
    } else {
      // in front (the hall's side): an arc round the piano's middle (x 75 here),
      // kept 60 cm and more off the open lid, shorter so they don't hide it
      front = true
      const a = (random() * 2 - 1) * 55 * Math.PI / 180, r = 1.1 + random() * 0.3
      x = 75 + 330 * Math.sin(a) * r; z = 240 * Math.cos(a) * r
    }
    // Leave the piano and bench footprint clear (here, turned: the piano runs
    // along this x, from the bench at -60 to the tail at +211)
    if (!front && Math.abs(x) < 235 && z > -265) x += x < 0 ? -240 : 240
    const baseY = z < -370 ? 18 : z < -300 ? 9 : 0
    const height = front ? 5 + random() * 11 : 8 + random() * 19, radius = 0.78 + random() * 0.58
    scale.set(radius, height, radius); matrix.compose(new THREE.Vector3(x, baseY + height / 2, z), quaternion, scale); wax.setMatrixAt(i, matrix)
    tint(i, look)
    const top = baseY + height, fw = 1.4 * radius, fh = 3.1 + 1.1 * random(); random(); random()   // (the old flame's phase and rate)
    flames.place(i, x, top, z, fw, fh); wick.place(i, x, top, z, look)
    flamePositions.set([x, top + 0.15 + 0.42 * fh, z], i * 3)
  }
  sconces.forEach(({ x }, j) => { flames.place(count + j, x, 192, -464, 2.4, 7.5); flamePositions.set([x, 195, -464], (count + j) * 3) })
  flames.done()
  wax.instanceMatrix.needsUpdate = wick.mesh.instanceMatrix.needsUpdate = true; wax.instanceColor.needsUpdate = true
  wax.castShadow = false; wax.receiveShadow = true
  root.add(wax, wick.mesh, flames.group)
  // the lights take their brightness from the flames round them
  const nearOf = ([px, , pz], reach) => { const out = []; for (let i = 0; i < count; i++) { const dx = flamePositions[i * 3] - px, dz = flamePositions[i * 3 + 2] - pz; if (dx * dx + dz * dz < reach * reach) out.push(i) } return out }
  const mean = list => { let s = 0; for (const i of list) s += flames.flicker[i]; return list.length ? s / list.length : 1 }

  // Soft sprites around every flame provide the luminous mass that real candle
  // clusters have on camera. The small solid mesh remains the hot core.
  const glowCanvas = document.createElement('canvas'); glowCanvas.width = glowCanvas.height = 64
  const gg = glowCanvas.getContext('2d'), glowGradient = gg.createRadialGradient(32, 32, 0, 32, 32, 32)
  glowGradient.addColorStop(0, 'rgba(255,242,190,1)'); glowGradient.addColorStop(0.12, 'rgba(255,167,72,.9)')
  glowGradient.addColorStop(0.45, 'rgba(255,92,26,.24)'); glowGradient.addColorStop(1, 'rgba(255,70,20,0)')
  gg.fillStyle = glowGradient; gg.fillRect(0, 0, 64, 64)
  const glowGeometry = new THREE.BufferGeometry(); glowGeometry.setAttribute('position', new THREE.BufferAttribute(flamePositions, 3))
  // (each glow's brightness, per point: its flame's flicker)
  const glowShade = new Float32Array((count + sconces.length) * 3).fill(1)
  glowGeometry.setAttribute('color', new THREE.BufferAttribute(glowShade, 3))
  const glowMaterial = new THREE.PointsMaterial({ color: 0xffb05b, size: 11, vertexColors: true, map: new THREE.CanvasTexture(glowCanvas), transparent: true, opacity: 0.58, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })
  const flameGlows = new THREE.Points(glowGeometry, glowMaterial); flameGlows.renderOrder = 3; root.add(flameGlows)

  const glowPositions = [[-260, 48, -335], [260, 48, -335], [-350, 42, 20], [350, 42, 15], [75, 32, 225]]
  const glowLights = glowPositions.map((position, index) => {
    const light = new THREE.PointLight(0xff843f, 82, 270, 2)
    light.position.set(...position); light.userData.phase = index * 1.7; light.userData.near = nearOf(position, 160); root.add(light); return light
  })
  const poolCanvas = document.createElement('canvas'); poolCanvas.width = poolCanvas.height = 128
  const pg = poolCanvas.getContext('2d'), poolGradient = pg.createRadialGradient(64, 64, 0, 64, 64, 64)
  poolGradient.addColorStop(0, '#ffffff'); poolGradient.addColorStop(0.35, '#777777'); poolGradient.addColorStop(1, '#000000')
  pg.fillStyle = poolGradient; pg.fillRect(0, 0, 128, 128)
  const poolAlpha = new THREE.CanvasTexture(poolCanvas)
  for (const [x, z, radius] of [[-280, -335, 115], [280, -335, 115], [-365, 5, 105], [365, 5, 105], [75, 230, 130]]) {
    const pool = new THREE.Mesh(new THREE.CircleGeometry(radius, 40), new THREE.MeshBasicMaterial({ color: 0xb84a20, alphaMap: poolAlpha, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending }))
    pool.rotation.x = -Math.PI / 2; pool.position.set(x, 0.35, z); root.add(pool)
  }
  let lightGain = 1
  glowMaterial.size = 11 * flames.size; glowMaterial.opacity = Math.min(1, 0.58 * flames.brightness)
  return {
    root,
    flames,
    setFlames: mode => flames.setMode(mode),
    // size and brightness, 1 as made: the halos grow with both, the room's light
    // with the brightness's square root (a flame twice as bright doesn't light the room twice)
    setFlameSize(k) { flames.setSize(k); glowMaterial.size = 11 * flames.size },
    setFlameBrightness(k) { flames.setBrightness(k); glowMaterial.opacity = Math.min(1, 0.58 * flames.brightness); lightGain = Math.sqrt(flames.brightness / FLAME_DEFAULTS.brightness); if (wax.material.userData.glow) wax.material.userData.glow.value = 2.6 * flames.brightness / FLAME_DEFAULTS.brightness },
    update(_dt, time) {
      flames.update(time)
      const F = flames.flicker
      // (the sum of many flames flickers less than one: a group's mean, pulled back towards 1)
      for (const light of glowLights) light.intensity = lightGain * 82 * (1 + 2.2 * (mean(light.userData.near) - 1))
      sconces.forEach(({ light }, j) => { light.intensity = lightGain * 52 * F[count + j] })
      for (let i = 0; i < F.length; i++) glowShade[i * 3] = glowShade[i * 3 + 1] = glowShade[i * 3 + 2] = F[i]
      for (let i = 0; i < count; i++) aGlow.array[i] = F[i]
      aGlow.needsUpdate = true
      glowGeometry.attributes.color.needsUpdate = true
    },
  }
}
