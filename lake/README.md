# The lake (Afterglow's world)

The lake of [Afterglow](https://github.com/Leonxlnx/afterglow) (MIT, commit ced1038) as a stage set for the pianist pages: the sky after sunset, the mountains, and water that mirrors the pianist and the piano and rings from the piano's legs as she plays. [#054 Afterglow Lake](../054_afterglow_lake.html) opens on it; #032 has it as `?stage=lake`, and #045, #049 and #050 as `?scene=lake` (Visuals > Stage > The lake).

## Files

- `world/`: Afterglow's `scene/src/world/*.js`, copied whole, with its licence (`world/LICENSE`). Three local changes, two in `world/index.js` and one in `world/water.js`:
  - `prepareFrame(t, { camera, env })`: with `env: false` it skips the sky cube and the environment capture, so a live frame between two refreshes costs the water and the dome alone;
  - `setSize(w, h)`: resizes the sky's bake targets and the water's reflection target with the page's canvas.
  - the water's mesh (`waterGeometry`): a disc of rings 1.25 times apart from 1 m out, in place of Afterglow's single 120 km quad. Clipped at the pianist pages' 2 cm near plane, that one triangle's depth near the lens was wrong by more than her distance from it, so in close shots (the director's "Face, from the piano") the water hid her and the piano. The shader finds the water point from the camera's ray, so the picture is otherwise the same.
- `stage.js`: `createLakeStage({ renderer, scene, camera, stageParts, foreground, hair, progress })`, with the interface of `park/stage.js` (`set`, `update`, `draw`, `setSize`, `setTime`, `shows`, `keepHidden`, `opts`, `on`) and `noteOn(midi, velocity, ago)` and `pedal(down)` for the rings. `LAKE_TIMES` lists the skies.
- `test/world.html`: the world alone with a box at the piano, Afterglow's S01 camera (`?a=47&d=31&h=1.18&fov=27&sun=-1`).
- `test/shoot.mjs`: a headless still of any page, on llvmpipe or SwiftShader: `node lake/test/shoot.mjs out.png "054_afterglow_lake.html?shot&t=30" __shot`. `EVAL='js'` returns the value of an expression as `info`.

## How it is drawn

The pages work in centimetres with the player at +z; Afterglow works in metres in a rig frame turned 120° in the world, with the pianist at -z looking along +z toward the glow. For each draw the stage puts the page's whole scene under a `bridge` group (scale 0.01, turned 180°, 3 cm down so the casters stand in the water) inside the rig, carries the page's camera through the same transform into a camera of its own (far plane 60 km), and renders the lake scene once. Because she and the piano are in the same scene as the water, the water's reflector mirrors them with nothing added. After the draw the page's scene goes back where it was, with its background, fog, environment and tone mapping.

- Hidden while the lake is on: the hall's floor, spot lights, dust and stage props, and every light of the page's own (the lid's warm panel too).
- The light: the world's environment map (Afterglow's capture of its sky, refreshed every 0.25 s of the stage's clock or when the sky changes), at `opts.envGain` 1.6; a key from the horizon glow (`world.glowLight`, its colour pulled 60% toward white, as Afterglow's rim; soft shadows), at `opts.keyGain` 4; and a cool fill from the sky behind the camera side, at `opts.fillGain` 1. The hair's ambient term follows the key.
- Her own light, beside the sky's: an ambient from above (a hemisphere, violet over the water's dark), a warm stage key spot from in front and above her, and a high cool rim spot from behind, both in the page's frame and aimed at her (`stage: { target, front }`, her chest and the bearing she faces). In the studio (`?studio=1`, The lake), with the sky's own: Ambient (`lamb`, 0.3), Stage key (`lstage`, 0.9), its colour, bearing and height (`lstagec`, `lstageaz`, `lstageel`), Rim light (`lrim`, 0.25) and colour (`lrimc`), Glow key (`keyGain`, 4), Sky fill (`fillGain`), Sky reflections (`envGain`) and Lake exposure (`lexp`). They aren't in the menus.
- Tone mapping: three's PBR Neutral at the page's exposure, as Afterglow's final pass. The page's own post-processing (depth of field, bloom, grain, dust) isn't applied.
- The skies: the sun at -1°, -1.6°, -2.5° or -4.5°, or Afterglow's film arc (+0.6° to -4.5°) over the song. Afterglow pins its look above -1° (`params.sunLook`), so a higher sun looks like -1°.
- The sun above the horizon (Sky: **Sun up +10°, Low sun +6°, Golden hour +3°, Sunset +1°**, `?sky=5..8`, or any elevation with `?lsun=deg`). Afterglow's sky is a table measured at -1° and carried to other elevations by exp(k (s + 1)) gains, which washes the whole frame white a few degrees up (sky, clouds, water, snow: the gains are 7x and 100x at +10°). So above the horizon the world is given a look elevation that rises toward +2.5° and stops (2.5 (1 - e^(-s/2.5))), the exposure comes down by exp(-0.36 (look + 1)), and the true elevation places the sun's disk (0.6° across with a halo, redder and dimmer the lower it is, behind the mountains when they're in front of it, and mirrored in the water) and the key light, which comes from the sun itself, (1 + s/2) times the glow's. The sky stays a golden-hour sky at every sun-up setting: a daytime sky would need a sky model this one isn't.
- By day (Sky: **Day +25°**, **High sun, day +45°**, `?sky=9` / `10`; it begins at +4° and has taken over by +12°, so **Sun up +10°** is mostly day): a daytime sky of midviz's own (`ag_daySky` in world/sky.js), since Afterglow's table can't give one: deep blue at the zenith, paler toward the horizon and warmer there for a low sun, a glow around the sun; white cumulus tops and blue-grey bodies, thinner than at dusk; the haze takes the day sky's horizon colour; the slopes are lit by the sun directly (paler rock, warm-white light) and by the blue sky from above. The exposure returns to 1 and the key light is the sun, warm white. `uDay` and `uDaySun` are shared uniforms, so the water, the terrain, the boulders and the environment map all see the same sky. #054 opens on the deck (`lstand=deck`).
- What the piano stands on (**Piano on**, `?lstand=`): **in the water** (Afterglow's, 3 cm deep), **a wooden deck** (boards over a dark frame on corner posts, 32 cm above the water, after the hall of water's deck) or **a stone plinth** (48 cm, on a wider footing). The platform is sized from the piano's legs and the bench with a margin, so it fits each of the three pianos; its top is the page's floor, so the pianist pages need nothing else. The rings then start from its edges: each note's leg rings from the nearest point of the platform's side, and the continuous micro rings come from its corners and the middles of its sides.
- Two views for it, in every pianist page's Camera menu: **Across the water** (Afterglow's S01: 31 m out behind her on the treble side, a 50 mm lens) and **Lost profile** (past her right shoulder toward the glow). The hall's views work too; most of them look away from the glow.

## The rings

Afterglow rings its water from its solver's leg and foot vibration. Here each note rings a leg as it sounds: the bass leg for the lower half of the keyboard, the treble leg for the upper; a note below A2 (MIDI 45) at velocity above 0.45 rings the tail leg too. Amplitude 0.00018 + 0.0011·v² m, ×1.4 below C3 and ×0.6 from C5 up. The sustain pedal rings the lyre. The stage keeps each ring for 18 s; the world draws the 40 that show most at once. The legs and the bench's feet also send Afterglow's continuous micro rings. A still (`?shot`) seeds the rings of the last 12 s, so they are already spreading.

## Limits

- WebGPU (`?gpu=webgpu`) doesn't take the sky, cloud and water shaders.

## Path tracing

Neither path tracer runs the GLSL sky or water, so for a path-traced still or video (#045, #049, #050, #054) `forTrace()` in `stage.js` gives the tracer a stand-in set:

- The sky, clouds, mountains and sun, captured into a cube from the camera rig at that moment and turned into an equirect float environment (2048 x 1024 at most), rotated as the bridge is: it is both the background and the light.
- The water as a mirror disc (MeshPhysical, roughness 0.035, ior 1.33, specular 0.6), in rings from 2 m out to 2 km so that its triangles near the piano stay small; one fan of 2 km triangles gave three-gpu-pathtracer grey speckle.
- The platform, if there is one, and copies of the stage key, the rim and the ambient. The glow key and the sky fill are left out: the baked sky lights the scene, and the glow key showed in the mirror.
- Exposure is the live one times `?ltrace=` (0.5 by default).

What it lacks: the rings and the waves, so the reflection is a still mirror; the mountains don't move against each other as the camera moves, since they are part of the background; and the tracers' AgX tone map is less saturated than the live Neutral one, so the sunset looks paler. At 480 x 270, 200 spp: three-gpu-pathtracer 16 s, MuTracer 72 s (gl-egl).
- The world is built at Afterglow's `preview` quality (about 12 s on llvmpipe); a frame costs about 12 ms there at 960×540 on top of the page.
- In the water, the piano and the bench stand in 3 cm of it by the bridge's offset (on a platform, the bridge lifts them by its height); Afterglow's terrain, boulders and the lake bed are its own, unchanged.
- No exported video has been checked on the lake yet.
