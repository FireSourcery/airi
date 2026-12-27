import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as THREE from 'three'
import { readAsset } from '../extension/asset.mjs'
import { strip } from './strip.mjs'

// Indirect eval, as Electron's executeJavaScript runs it.
const make = (0, eval)(readFileSync(new URL('../extension/effects.js', import.meta.url), 'utf8'))
const T = Object.fromEntries(['Object3D', 'Mesh', 'SkinnedMesh', 'Bone', 'Skeleton', 'BufferGeometry', 'BufferAttribute', 'ShaderMaterial', 'Texture'].map(name => [name, THREE[name]]))
const { wings, embers, glow } = make(T)

const turn = degrees => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), degrees * Math.PI / 180)
const FOLDED = turn(120), SPREAD = turn(0), DOWN = turn(-30)
const keys = (times, ...poses) => ({ rotation: { times, values: poses.flatMap(q => q.toArray()) } })
// The test strip as a wing in two layers: its tip unfurls, then beats down and back.
function asset() {
  const it = readAsset(strip())
  it.materials = { core: { shape: 'shape', noise: 'noise' }, edge: { shape: 'shape', noise: 'noise' } }
  it.meshes.push({ ...it.meshes[0], material: 'edge' })
  it.clips = { unfurl: { duration: 0.6, bones: { tip: keys([0, 0.6], FOLDED, SPREAD) } }, beat: { duration: 1, bones: { tip: keys([0, 0.5, 1], SPREAD, DOWN, SPREAD) } } }
  return it
}
const textures = () => ({ shape: new THREE.Texture(), noise: new THREE.Texture() })
const WINGS = { kind: 'wings', from: 0.8, to: 4.5, bone: 'upperChest', offset: [0, 0.02, -0.09], asset: 'wings.glb', size: 1.5, layers: { core: 'cover', edge: 'add' },
  colors: ['#8a0f14', '#ff6a1a', '#fff1c9'], scroll: [0, 0.7], clips: [{ clip: 'unfurl', from: 0.8, to: 1.4 }, { clip: 'beat', from: 1.4, to: 3.4, times: 2 }], fade: { from: 3.4, to: 4.5 } }
const EMBERS = { kind: 'embers', from: 1, to: 3, bone: 'upperChest', offset: [0, 0.1, 0], count: 40, size: 0.014, life: 0.5, spread: [2, 0.6, 0.2], drift: [0, 0, 0], pull: 0, colors: ['#ff6a1a', '#fff1c9'], seed: 7 }
const GLOW = { kind: 'glow', from: 0.2, to: 4.3, bone: 'leftEye', offset: [0, 0, 0.02], size: 0.05, color: '#ff8a2a', strength: 0.8, ease: 0.5 }

// A layer that adds light adds to the color alone. The stage is a see-through window: raising its alpha there would
// lay a grey veil over a light desktop where the light should be.
const addsLight = material => assert.deepEqual([material.blending, material.blendSrc, material.blendDst, material.blendSrcAlpha, material.blendDstAlpha], [THREE.CustomBlending, THREE.SrcAlphaFactor, THREE.OneFactor, THREE.ZeroFactor, THREE.OneFactor])
const drawn = (effect) => { const found = []; effect.object.traverse((part) => { if (part.isMesh) found.push(part) }); return found }
const tip = effect => drawn(effect)[0].skeleton.bones.find(bone => bone.name === 'tip').quaternion
const at = (effect, seconds) => { effect.update(seconds); return effect }
const close = (a, b, within = 1e-6) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`)
const same = (a, b) => assert.ok(a.angleTo(b) < 1e-5, `${a.toArray()} is not ${b.toArray()}`)

test('wings: one skinned mesh per layer, on one skeleton, placed and sized by the cue', () => {
  const effect = wings(WINGS, asset(), textures()), meshes = drawn(effect)
  assert.deepEqual(meshes.map(mesh => mesh.isSkinnedMesh), [true, true])
  assert.equal(meshes[0].skeleton, meshes[1].skeleton)
  assert.deepEqual(meshes[0].skeleton.bones.map(bone => bone.name), ['root', 'tip'])
  assert.deepEqual(effect.object.position.toArray(), [0, 0.02, -0.09])
  assert.deepEqual(effect.object.scale.toArray(), [1.5, 1.5, 1.5])
  assert.equal(meshes[0].geometry.getAttribute('position').count, 3)
  assert.equal(meshes[0].geometry.getAttribute('skinIndex').itemSize, 4)
})

test('wings: unfurl, then two beats, holding between', () => {
  const effect = wings(WINGS, asset(), textures())
  same(tip(at(effect, 0.8)), FOLDED)
  same(tip(at(effect, 1.1)), FOLDED.clone().slerp(SPREAD, 0.5))
  same(tip(at(effect, 1.4)), SPREAD)
  same(tip(at(effect, 1.9)), DOWN)
  same(tip(at(effect, 2.9)), DOWN)
  same(tip(at(effect, 1.65)), tip(at(wings(WINGS, asset(), textures()), 2.65)))
  same(tip(at(effect, 3.4)), SPREAD)
  same(tip(at(effect, 4.4)), SPREAD)
  // Without a beat after it, an unfurled wing stays spread, and before its clip it waits folded.
  const once = wings({ ...WINGS, clips: [WINGS.clips[0]] }, asset(), textures())
  same(tip(at(once, 0.1)), FOLDED)
  same(tip(at(once, 3)), SPREAD)
})

test('wings: a bone the clip of the moment leaves out is at rest', () => {
  const it = asset()
  it.clips.beat.bones = {}
  const effect = wings(WINGS, it, textures())
  same(tip(at(effect, 1.1)), FOLDED.clone().slerp(SPREAD, 0.5))
  same(tip(at(effect, 2)), new THREE.Quaternion())
})

test('wings: fade runs from 1 to 0 over its window, and time follows the cast', () => {
  const effect = wings(WINGS, asset(), textures()), [{ material: { uniforms } }] = drawn(effect)
  for (const [seconds, fade] of [[1, 1], [3.4, 1], [3.95, 0.5], [4.5, 0]]) {
    effect.update(seconds)
    close(uniforms.fade.value, fade)
    assert.equal(uniforms.time.value, seconds)
  }
  const [{ material }] = drawn(at(wings({ ...WINGS, fade: undefined }, asset(), textures()), 4.4))
  assert.equal(material.uniforms.fade.value, 1)
})

test('wings: a cover layer blends normally and an add layer adds', () => {
  const [core, edge] = drawn(wings(WINGS, asset(), textures())).map(mesh => mesh.material)
  assert.equal(core.blending, THREE.NormalBlending)
  addsLight(edge)
  for (const material of [core, edge]) assert.deepEqual([material.transparent, material.depthWrite, material.side], [true, false, THREE.DoubleSide])
  const [plain] = drawn(wings({ ...WINGS, layers: undefined }, asset(), textures()))
  assert.equal(plain.material.blending, THREE.NormalBlending)
})

test('wings: a layer without its textures is not drawn', () => {
  assert.deepEqual(drawn(wings(WINGS, asset(), textures())).map(mesh => mesh.visible), [true, true])
  assert.deepEqual(drawn(wings(WINGS, asset(), { shape: new THREE.Texture() })).map(mesh => mesh.visible), [false, false])
})

test('every effect frees its geometry and material when disposed', () => {
  for (const effect of [wings(WINGS, asset(), textures()), embers(EMBERS), glow(GLOW)]) {
    const parts = drawn(effect).flatMap(mesh => [mesh.geometry, mesh.material]), freed = new Set()
    assert.ok(parts.length >= 2)
    parts.forEach(part => part.addEventListener('dispose', () => freed.add(part)))
    effect.dispose()
    assert.equal(freed.size, new Set(parts).size)
  }
})

test('every shader includes only chunks that three.js has', () => {
  for (const effect of [wings(WINGS, asset(), textures()), embers(EMBERS), glow(GLOW)]) {
    for (const { material } of drawn(effect)) {
      const included = [...`${material.vertexShader}\n${material.fragmentShader}`.matchAll(/#include <(\w+)>/g)].map(([, name]) => name)
      assert.deepEqual(included.filter(name => !(name in THREE.ShaderChunk)), [])
    }
  }
})

const ages = effect => [...drawn(effect)[0].geometry.getAttribute('age').array].filter((_, i) => i % 4 === 0)
const places = effect => { const { array } = drawn(effect)[0].geometry.getAttribute('position'); return Array.from({ length: array.length / 12 }, (_, i) => new THREE.Vector3().fromArray(array, i * 12)) }

test('embers: the same seed gives the same embers, and another seed gives others', () => {
  const [a, b, c] = [EMBERS, EMBERS, { ...EMBERS, seed: 8 }].map(cue => places(at(embers(cue), 2)).flatMap(p => p.toArray()))
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
  assert.deepEqual(embers(EMBERS).object.position.toArray(), [0, 0.1, 0])
})

test('embers: none is alive outside the cue, and each lives for life seconds', () => {
  const effect = embers(EMBERS)
  assert.equal(ages(effect).length, 40)
  for (const seconds of [0.5, 0.999, 3, 3.5]) assert.ok(ages(at(effect, seconds)).every(age => age < 0), `none at ${seconds}`)
  // Births are spread evenly from the cue's start to one life before its end, so a third are alive at a time: half a second of life over a second and a half of births.
  assert.ok(Math.abs(ages(at(effect, 2)).filter(age => age >= 0).length - 13) <= 1)
  for (const [seconds, age] of [[1.001, 0.002], [1.25, 0.5], [1.499, 0.998]]) close(Math.max(...ages(at(effect, seconds))), age, 1e-3)
  assert.ok(ages(at(effect, 2.999)).some(age => age >= 0), 'the last ember lives to the end')
})

test('embers: they are born inside the spread', () => {
  const born = places(at(embers({ ...EMBERS, life: 2 }), 2.999))
  for (const p of born) assert.ok(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 0.3 && Math.abs(p.z) <= 0.1)
  assert.ok(Math.max(...born.map(p => p.x)) > 0.5 && Math.min(...born.map(p => p.x)) < -0.5)
})

test('embers: pull draws them to the anchor, and drift carries them', () => {
  const long = { ...EMBERS, from: 0, to: 2, life: 2 }
  const far = cue => seconds => places(at(embers(cue), seconds)).reduce((sum, p) => sum + p.length(), 0)
  const pulled = far({ ...long, pull: 4 })
  assert.ok(pulled(1.9) < pulled(0.01) * 0.01)
  const height = seconds => places(at(embers({ ...long, drift: [0, -0.3, 0] }), seconds)).reduce((sum, p) => sum + p.y, 0) / 40
  assert.ok(height(1) < height(0.01) - 0.15 && height(1) > height(0.01) - 0.45)
})

test('glow: eases in and out over ease seconds', () => {
  const effect = glow(GLOW), [{ material: { uniforms } }] = drawn(effect)
  for (const [seconds, strength] of [[0.1, 0], [0.2, 0], [0.45, 0.4], [0.7, 0.8], [2, 0.8], [4.05, 0.4], [4.3, 0], [4.4, 0]]) close(at(effect, seconds) && uniforms.strength.value, strength)
  assert.deepEqual(effect.object.position.toArray(), [0, 0, 0.02])
  addsLight(drawn(effect)[0].material)
})

test('wings: a cue sets how solid the coolest parts of the wing are', () => {
  const solid = layer => drawn(wings({ ...WINGS, ...layer }, asset(), textures())).map(mesh => mesh.material.uniforms.opacity.value)
  assert.deepEqual(solid({}), [0.35, 0.35])
  assert.deepEqual(solid({ opacity: 0.75 }), [0.75, 0.75])
  assert.deepEqual(solid({ opacity: 0 }), [0, 0])
  const [{ material }] = drawn(wings(WINGS, asset(), textures()))
  assert.match(material.fragmentShader, /uniform float opacity;/)
  assert.match(material.fragmentShader, /clamp\(opacity \+ heat, 0\.0, 1\.0\)/)
})

test('a mis-shaped number in a cue falls back: nothing throws, and no uniform or place is left undefined', () => {
  const whole = value => value?.isTexture || (value !== undefined && value !== null && [value].flat().every(x => Number.isFinite(x)))
  const check = (effect, odd) => {
    effect.update(2)
    for (const { material, geometry } of drawn(effect)) {
      for (const [name, { value }] of Object.entries(material.uniforms)) assert.ok(whole(value), `uniform ${name} with ${JSON.stringify(odd)}`)
      assert.ok([...geometry.getAttribute('position').array].every(Number.isFinite), `places with ${JSON.stringify(odd)}`)
    }
    assert.ok(effect.object.position.toArray().every(Number.isFinite) && effect.object.scale.toArray().every(Number.isFinite), `placing with ${JSON.stringify(odd)}`)
    effect.dispose()
  }
  for (const odd of [{ colors: ['#ff6a1a', '#fff1c9'] }, { colors: 'red' }, { colors: [1, 2, 3] }, { colors: ['#zzz', null, '#fff'] }, { scroll: 0.7 }, { scroll: null }, { scroll: ['a'] }, { opacity: 'x' }, { size: 'big' }, { offset: 3 }, { clips: 'beat' }, { layers: 'add' }, { fade: 5 }, { fade: { from: 'now' } }]) check(wings({ ...WINGS, ...odd }, asset(), textures()), odd)
  for (const odd of [{ count: -1 }, { count: 'many' }, { count: 2.5 }, { spread: 1 }, { drift: null }, { drift: [1] }, { colors: [] }, { colors: 'red' }, { life: 0 }, { life: 'long' }, { size: null }, { pull: 'x' }, { seed: 'a' }, { offset: 'here' }]) check(embers({ ...EMBERS, ...odd }), odd)
  for (const odd of [{ color: 123 }, { color: '#12' }, { size: 'big' }, { strength: null }, { ease: -1 }, { offset: [1] }]) check(glow({ ...GLOW, ...odd }), odd)
  // Two colors on a wing keep their places: the edge and the middle. The core is the fire's own.
  const [{ material: { uniforms } }] = drawn(wings({ ...WINGS, colors: ['#000000', '#ffffff'] }, asset(), textures()))
  assert.deepEqual([uniforms.edge.value, uniforms.mid.value], [[0, 0, 0], [1, 1, 1]])
  assert.equal(uniforms.core.value.length, 3)
})

// A wing whose core is a painted, solid model, with its glow layer beside it.
function painted() {
  const it = asset(), pictures = { ...textures(), paint: new THREE.Texture() }
  it.materials.core = { shape: 'paint', noise: 'noise' }
  return { it, pictures, effect: wings({ ...WINGS, layers: { core: 'solid', edge: 'add' } }, it, pictures) }
}

test('wings: a solid layer is drawn in true color with depth, and nothing shows through it', () => {
  const { effect } = painted(), [solid, glowing] = drawn(effect).map(mesh => mesh.material)
  assert.deepEqual([solid.transparent, solid.depthWrite, solid.depthTest, solid.side, solid.blending], [false, true, true, THREE.DoubleSide, THREE.NormalBlending])
  assert.deepEqual([glowing.transparent, glowing.depthWrite], [true, false])
  assert.deepEqual(drawn(effect).map(mesh => mesh.visible), [true, true])
  // It has no alpha to fade with, so it breaks up by leaving pixels out.
  assert.match(solid.fragmentShader, /discard;/)
  assert.doesNotMatch(glowing.fragmentShader, /discard;/)
})

test('wings: a solid layer\'s picture is read as color, and a heat picture stays plain numbers', () => {
  const { pictures } = painted()
  assert.equal(pictures.paint.colorSpace, THREE.SRGBColorSpace)
  assert.ok(pictures.paint.version > 0, 'the painting is marked for upload again')
  assert.equal(pictures.shape.colorSpace, THREE.NoColorSpace)
})

test('wings: a solid layer follows the cast\'s clock and its fade as the others do', () => {
  const { effect } = painted(), [{ material: { uniforms } }] = drawn(effect)
  for (const [seconds, fade] of [[1, 1], [3.95, 0.5], [4.5, 0]]) {
    effect.update(seconds)
    close(uniforms.fade.value, fade)
    assert.equal(uniforms.time.value, seconds)
  }
  assert.equal(uniforms.paint.value?.isTexture, true)
  assert.equal(uniforms.noise.value?.isTexture, true)
})
