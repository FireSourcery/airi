import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as THREE from 'three'
import { Object3D, Quaternion, Vector3 } from 'three'
import { ADDED } from '../extension/layers.mjs'

// Indirect eval, as Electron's executeJavaScript runs it.
const install = (0, eval)(readFileSync(new URL('../extension/page.js', import.meta.url), 'utf8'))

const turn = (axis, degrees) => new Quaternion().setFromAxisAngle(new Vector3(...axis), degrees * Math.PI / 180)
const held = q => ({ times: [0], values: q.toArray() })
const ARM = turn([0, 0, 1], -80), NOD = turn([1, 0, 0], 20)
const happy = { strength: 1, fadeIn: 0.4, fadeOut: 0.6, face: {}, motion: { duration: 3, bones: { leftUpperArm: held(ARM), head: held(NOD) } } }
const sad = { ...happy, motion: { duration: 3, bones: { leftUpperArm: held(turn([0, 1, 0], 40)), head: held(turn([1, 0, 0], -15)) } } }

function model(bones = ['hips', 'upperChest', 'head', 'leftUpperArm'], meta = '1') {
  const faces = { awkward: 0 }
  return {
    faces, meta: { metaVersion: meta },
    humanoid: { normalizedHumanBones: Object.fromEntries(bones.map(name => [name, { node: new Object3D() }])) },
    expressionManager: { getExpression: name => name in faces ? {} : null, setValue: (name, value) => { faces[name] = value } },
  }
}

// AIRI's page as the script sees it: a Vue tree with the stage somewhere inside, and the two stores.
function airi({ gestures = { happy, sad }, abilities = {}, effects, decode, vrm = model(), stage = true, signal = true, preview = false } = {}) {
  const handlers = new Set(), logs = [], ticks = []
  const newStage = () => { const it = { hooks: [], setVrmFrameHook(hook) { it.hooks.push(hook) } }; return it }
  const page = {
    vrm, logs, handlers, stage: stage ? newStage() : null, newStage, clock: 0, preview: preview ? newStage() : null,
    bone: name => page.vrm.humanoid.normalizedHumanBones[name].node.quaternion,
    hips: () => page.vrm.humanoid.normalizedHumanBones.hips.node.position,
    feel: emotion => handlers.forEach(handler => handler({ type: 'act', payload: { emotion } })),
    look: (times = 1) => { for (let i = 0; i < times; i++) ticks.forEach(tick => tick()) },
    // One frame: the idle clip writes a bone only when its value changed, as three.js' mixer does.
    frame: (idle = {}, seconds = 1 / 60) => {
      for (const [name, q] of Object.entries(idle)) page.bone(name).copy(q)
      page.clock += seconds * 1000
      page.stage.hooks.at(-1)?.(page.vrm, seconds)
    },
    frames: (seconds, idle) => { for (let i = 0; i < Math.round(seconds * 60); i++) page.frame(idle) },
  }
  const stores = new Map([['llm-streaming-control', { onSignal: (handler) => { handlers.add(handler); return () => handlers.delete(handler) } }]])
  const root = {
    __vue_app__: { config: { globalProperties: { $pinia: { _s: stores } } } },
    get _vnode() {
      const inner = page.stage ? [{ component: { exposed: page.stage, subTree: { children: null } } }] : []
      const shown = page.preview ? [{ component: { exposed: { capturePreviewFrame() {} }, subTree: { children: [{ component: { exposed: page.preview, subTree: null } }] } } }] : []
      return { component: { exposed: null, subTree: { children: [{ children: 'text' }, ...shown, { suspense: { activeBranch: { children: inner } } }] } } }
    },
  }
  if (!signal) stores.delete('llm-streaming-control')
  page.script = install(gestures, abilities, { added: ADDED, document: { querySelector: () => root, location: { hash: '#/settings/models' } }, now: () => page.clock, setInterval: (tick) => { ticks.push(tick); return ticks.length - 1 }, clearInterval: (id) => { ticks[id] = () => {} }, log: line => logs.push(line), effects, decode })
  page.look()
  return page
}
const angle = (a, b) => a.angleTo(b) * 180 / Math.PI
const same = (a, b, within = 1e-6) => a.toArray().forEach((x, i) => assert.ok(Math.abs(x - b.toArray()[i]) <= within, `${a.toArray()} is not ${b.toArray()}`))

test('a feeling moves the arm and gives it back', () => {
  const page = airi(), idle = turn([0, 0, 1], -10)
  page.bone('leftUpperArm').copy(idle)
  page.feel('happy')
  page.frames(0.5)
  same(page.bone('leftUpperArm'), ARM)
  page.frames(3)
  same(page.bone('leftUpperArm'), idle)
})

test('the head keeps the idle loop underneath', () => {
  const page = airi(), idle = turn([0, 1, 0], 10)
  page.bone('head').copy(idle)
  page.feel('happy')
  page.frames(1)
  same(page.bone('head'), NOD.clone().multiply(idle))
})

test('nothing adds up over 600 frames', () => {
  const page = airi(), idle = turn([0, 1, 0], 10)
  page.bone('head').copy(idle)
  for (let i = 0; i < 600; i++) { if (i % 60 === 0) page.feel('happy'); page.frame() }
  same(page.bone('head'), NOD.clone().multiply(idle))
  page.frames(4)
  same(page.bone('head'), idle)
})

test('the gesture follows an idle loop that moves', () => {
  const page = airi()
  page.feel('happy')
  for (let i = 0; i < 300; i++) {
    page.frame({ head: turn([0, 1, 0], i / 10), leftUpperArm: turn([0, 0, 1], i / 10) })
    if (i === 60) same(page.bone('head'), NOD.clone().multiply(turn([0, 1, 0], 6)))
  }
  same(page.bone('head'), turn([0, 1, 0], 29.9))
  same(page.bone('leftUpperArm'), turn([0, 0, 1], 29.9))
})

test('strength makes a gesture smaller', () => {
  const page = airi({ gestures: { happy: { ...happy, strength: 0.5 } } })
  page.feel('happy')
  page.frames(1)
  assert.ok(Math.abs(angle(page.bone('leftUpperArm'), new Quaternion()) - 40) < 0.01)
})

test('a motion is followed between its keys', () => {
  const swing = { ...happy, motion: { duration: 3, bones: { leftUpperArm: { times: [0, 3], values: [...new Quaternion().toArray(), ...turn([0, 0, 1], 90).toArray()] } } } }
  const page = airi({ gestures: { happy: swing } })
  page.feel('happy')
  page.frames(1)
  assert.ok(Math.abs(angle(page.bone('leftUpperArm'), new Quaternion()) - 30) < 0.01)
})

test('a new stage gets the hook', () => {
  const page = airi()
  assert.equal(page.stage.hooks.length, 1)
  page.look(5)
  assert.equal(page.stage.hooks.length, 1)
  page.stage = page.newStage()
  page.look()
  assert.equal(page.stage.hooks.length, 1)
})

test('another model takes over in the middle of a gesture', () => {
  const page = airi()
  page.feel('happy')
  page.frames(1)
  page.vrm = model()
  page.frame()
  same(page.bone('leftUpperArm'), new Quaternion())
  page.feel('happy')
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
})

test('a second feeling does not jump', () => {
  const page = airi()
  page.feel('happy')
  page.frames(1.5)
  let before = [page.bone('leftUpperArm').clone(), page.bone('head').clone()]
  page.feel('sad')
  for (let i = 0; i < 60; i++) {
    page.frame()
    const now = [page.bone('leftUpperArm').clone(), page.bone('head').clone()]
    now.forEach((q, n) => assert.ok(angle(q, before[n]) < 15, `frame ${i}: ${angle(q, before[n])}`))
    before = now
  }
  same(page.bone('leftUpperArm'), turn([0, 1, 0], 40))
})

test('a missing bone is skipped', () => {
  const page = airi({ vrm: model(['hips', 'leftUpperArm']) })
  page.feel('happy')
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
})

test('a VRM 0 model turns the other way round', () => {
  const page = airi({ vrm: model(undefined, '0') })
  page.feel('happy')
  page.frames(1)
  same(page.bone('head'), turn([-1, 0, 0], 20))
})

test('a face comes and goes with the gesture', () => {
  const page = airi({ gestures: { awkward: { ...happy, face: { awkward: 0.7, unknown: 1 } }, happy } })
  page.feel('awkward')
  page.frames(1)
  assert.equal(page.vrm.faces.awkward, 0.7)
  assert.ok(!('unknown' in page.vrm.faces))
  page.feel('happy')
  page.frames(1)
  assert.equal(page.vrm.faces.awkward, 0)
})

test('a face without a motion lasts 3 seconds', () => {
  const page = airi({ gestures: { awkward: { strength: 1, fadeIn: 0.4, fadeOut: 0.6, face: { awkward: 0.7 } } } })
  page.feel('awkward')
  page.frames(2)
  assert.equal(page.vrm.faces.awkward, 0.7)
  page.frames(1.1)
  assert.equal(page.vrm.faces.awkward, 0)
})

test('a feeling can come with an intensity', () => {
  const page = airi()
  page.feel({ name: ' Happy ', intensity: 0.5 })
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
})

test('an unknown feeling does nothing', () => {
  const page = airi()
  for (const emotion of ['bored', undefined, null, 3, { name: 5 }, 'constructor']) page.feel(emotion)
  page.handlers.forEach(handler => handler({ type: 'delay' }))
  page.frames(1)
  same(page.bone('leftUpperArm'), new Quaternion())
})

test('it says once that it is ready, when the stage and the signal are both there', () => {
  const page = airi({ stage: false })
  page.look(300)
  assert.deepEqual(page.logs, [])
  page.stage = page.newStage()
  page.look(300)
  assert.deepEqual(page.logs, ['ready on AIRI\'s stage'])
})

test('without the feeling signal it is not ready', () => {
  const page = airi({ signal: false })
  page.look(300)
  assert.deepEqual(page.logs, [])
})

test('the preview in the settings is not taken for the stage', () => {
  const page = airi({ preview: true })
  assert.equal(page.preview.hooks.length, 0)
  assert.equal(page.stage.hooks.length, 1)
})

test('a feeling that comes while AIRI does not draw is not played late', () => {
  const page = airi()
  page.frames(0.1)
  page.feel('happy')
  page.clock += 5000
  page.frames(1)
  same(page.bone('leftUpperArm'), new Quaternion())
  page.feel('happy')
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
})

test('a gesture that a pause cut short is not finished later', () => {
  const page = airi()
  page.feel('happy')
  page.frames(1)
  page.clock += 5000
  page.frame()
  same(page.bone('leftUpperArm'), new Quaternion())
})

test('a motion shorter than its fades does not jump', () => {
  const quick = { ...happy, motion: { duration: 0.2, bones: { leftUpperArm: { times: [0, 0.2], values: [...ARM.toArray(), ...turn([0, 1, 0], 60).toArray()] } } } }
  const page = airi({ gestures: { happy, curious: quick } })
  page.feel('happy')
  page.frames(1)
  page.feel('curious')
  let before = page.bone('leftUpperArm').clone()
  for (let i = 0; i < 90; i++) {
    page.frame()
    assert.ok(angle(page.bone('leftUpperArm'), before) < 15, `frame ${i}: ${angle(page.bone('leftUpperArm'), before)}`)
    before = page.bone('leftUpperArm').clone()
  }
  same(page.bone('leftUpperArm'), new Quaternion())
})

test('stopping gives everything back', () => {
  const page = airi({ gestures: { happy: { ...happy, face: { awkward: 0.7 } } } })
  page.feel('happy')
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
  page.script.stop()
  same(page.bone('leftUpperArm'), new Quaternion())
  assert.equal(page.vrm.faces.awkward, 0)
  assert.equal(page.stage.hooks.at(-1), undefined)
  assert.equal(page.handlers.size, 0)
})

test('a fault turns the gestures off, not AIRI', () => {
  const page = airi()
  page.vrm = { meta: {} }
  page.feel('happy')
  page.frames(1)
  assert.equal(page.logs.length, 2)
  assert.match(page.logs[1], /^gestures are off: /)
  assert.equal(page.stage.hooks.at(-1), undefined)
})

test('a motion that is a single pose lasts 3 seconds', () => {
  const page = airi({ gestures: { happy: { ...happy, motion: { duration: 0, bones: { leftUpperArm: held(ARM) } } } } })
  page.feel('happy')
  page.frames(2)
  same(page.bone('leftUpperArm'), ARM)
  page.frames(1.1)
  same(page.bone('leftUpperArm'), new Quaternion())
})

test('a feeling without a gesture ends the one that plays, without a jump', () => {
  const page = airi({ gestures: { happy: { ...happy, face: { awkward: 0.7 } } } })
  page.feel('happy')
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
  let before = page.bone('leftUpperArm').clone()
  for (let i = 0; i < 48; i++) {
    // A second neutral in the middle of the way back changes nothing.
    if (i === 0 || i === 12) page.feel('neutral')
    page.frame()
    assert.ok(angle(page.bone('leftUpperArm'), before) < 15, `frame ${i}: ${angle(page.bone('leftUpperArm'), before)}`)
    before = page.bone('leftUpperArm').clone()
  }
  same(page.bone('leftUpperArm'), new Quaternion())
  assert.equal(page.vrm.faces.awkward, 0)
})

test('two poses at the same moment are a step', () => {
  const [a, b] = [turn([0, 0, 1], 10), turn([0, 0, 1], 50)]
  const page = airi({ gestures: { happy: { ...happy, motion: { duration: 3, bones: { leftUpperArm: { times: [0, 1, 1, 3], values: [a, a, b, b].flatMap(q => q.toArray()) } } } } } })
  page.feel('happy')
  page.frames(0.95)
  same(page.bone('leftUpperArm'), a)
  page.frames(0.1)
  same(page.bone('leftUpperArm'), b)
})

// A cast: the arm goes out and the hips rise 15 cm, as Flame Wings does.
const UP = { height: 0.9, times: [0, 0.5, 1.5, 2], values: [0, 0, 0, 0, 0.15, 0, 0, 0.15, 0, 0, 0, 0] }
const wings = { shows: 'Wings.', seconds: 2, fadeIn: 0.3, fadeOut: 0.8, strength: 1, face: {}, motion: { duration: 2, bones: { leftUpperArm: held(ARM) }, hips: UP }, cues: [], assets: {} }
const awkward = { ...happy, face: { awkward: 0.7 }, fadeIn: 0.4 }
const casting = (more = {}) => airi({ gestures: { happy, sad, awkward }, abilities: { wings }, ...more })
// One frame draws the stage, so the script has seen her.
const seen = (page) => { page.frame(); return page }

test('a cast plays its motion and gives the bones back', () => {
  const page = seen(casting()), idle = turn([0, 0, 1], -10)
  page.bone('leftUpperArm').copy(idle)
  assert.deepEqual(page.script.cast('wings'), { ok: true, seconds: 2 })
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
  page.frames(1.1)
  same(page.bone('leftUpperArm'), idle)
})

test('a cast lasts its seconds, however long its fades', () => {
  const page = seen(casting({ abilities: { wings: { ...wings, seconds: 1, fadeIn: 0.8, fadeOut: 0.8 } } }))
  page.script.cast('wings')
  page.frames(1.05)
  same(page.bone('leftUpperArm'), new Quaternion())
  assert.equal(page.script.cast('wings').ok, true)
})

test('a cast lifts the hips over the idle loop and lands her where it has her', () => {
  const page = seen(casting()), idle = frame => 0.9 + 0.01 * Math.sin(frame / 7)
  page.script.cast('wings')
  for (let frame = 0; frame < 130; frame++) {
    page.hips().set(0.02, idle(frame), 0)
    page.frame()
    if (frame === 59) assert.ok(Math.abs(page.hips().y - idle(frame) - 0.15) < 1e-6, `at full weight: ${page.hips().y - idle(frame)}`)
    assert.equal(page.hips().x, 0.02)
  }
  assert.equal(page.hips().y, idle(129))
})

test('an idle loop that holds still is not lifted twice', () => {
  const page = seen(casting())
  page.hips().set(0, 0.9, 0)
  page.script.cast('wings')
  page.frames(1)
  assert.ok(Math.abs(page.hips().y - 1.05) < 1e-6, `${page.hips().y}`)
  page.frames(1.1)
  assert.ok(Math.abs(page.hips().y - 0.9) < 1e-9, `${page.hips().y}`)
})

test('lift is scaled to the model\'s hip height', () => {
  const page = seen(casting())
  page.vrm.humanoid.normalizedRestPose = { hips: { position: [0, 0.45, 0] } }
  page.script.cast('wings')
  page.frames(1)
  assert.ok(Math.abs(page.hips().y - 0.075) < 1e-6, `${page.hips().y}`)
})

test('a VRM 0 model moves its hips the other way round, and still up', () => {
  const page = seen(casting({ vrm: model(undefined, '0'), abilities: { wings: { ...wings, motion: { duration: 2, bones: {}, hips: { height: 0.9, times: [0], values: [0.1, 0.15, 0.2] } } } } }))
  page.script.cast('wings')
  page.frames(1)
  page.hips().toArray().forEach((x, i) => assert.ok(Math.abs(x - [-0.1, 0.15, -0.2][i]) < 1e-6, `${page.hips().toArray()}`))
})

test('a gesture with hip movement of its own moves the hips too', () => {
  const page = seen(airi({ gestures: { happy: { ...happy, motion: { ...happy.motion, hips: { height: 1, times: [0], values: [0, -0.05, 0] } } } } }))
  page.feel('happy')
  page.frames(1)
  assert.ok(Math.abs(page.hips().y + 0.05) < 1e-6)
  page.frames(2.1)
  assert.equal(page.hips().y, 0)
})

test('a feeling during a cast changes her face and skips its gesture', () => {
  const page = seen(casting())
  page.script.cast('wings')
  page.frames(0.5)
  page.feel('sad')
  page.feel('awkward')
  page.frames(0.2)
  assert.ok(page.vrm.faces.awkward > 0 && page.vrm.faces.awkward < 0.7, 'the face fades in')
  page.frames(0.3)
  assert.equal(page.vrm.faces.awkward, 0.7)
  same(page.bone('leftUpperArm'), ARM)
  same(page.bone('head'), new Quaternion())
  page.frames(1.1)
  assert.equal(page.vrm.faces.awkward, 0)
})

test('a cast during a gesture starts from the pose of the moment and keeps the face that is showing', () => {
  const page = seen(casting())
  page.feel('awkward')
  page.frames(1)
  let before = [page.bone('leftUpperArm').clone(), page.bone('head').clone()]
  assert.equal(page.script.cast('wings').ok, true)
  for (let i = 0; i < 60; i++) {
    page.frame()
    const now = [page.bone('leftUpperArm').clone(), page.bone('head').clone()]
    now.forEach((q, n) => assert.ok(angle(q, before[n]) < 15, `frame ${i}: ${angle(q, before[n])}`))
    before = now
    assert.ok(Math.abs(page.vrm.faces.awkward - 0.7) < 1e-9, `frame ${i}: ${page.vrm.faces.awkward}`)
  }
  same(page.bone('head'), new Quaternion())
  page.frames(1.1)
  assert.equal(page.vrm.faces.awkward, 0)
})

test('a second cast is refused while one plays', () => {
  const page = seen(casting())
  page.script.cast('wings')
  page.frames(0.9)
  assert.deepEqual(page.script.cast('wings'), { ok: false, why: 'already casting' })
  page.frames(0.1)
  same(page.bone('leftUpperArm'), ARM)
})

test('neutral or an unknown feeling during a cast changes nothing', () => {
  const page = seen(casting())
  page.feel('awkward')
  page.frames(1)
  page.script.cast('wings')
  page.frames(0.5)
  page.feel('neutral')
  page.feel('bored')
  page.frames(0.5)
  same(page.bone('leftUpperArm'), ARM)
  assert.ok(Math.abs(page.vrm.faces.awkward - 0.7) < 1e-9)
})

test('a cast is dropped when the model changes', () => {
  const page = seen(casting()), old = page.vrm
  page.script.cast('wings')
  page.frames(1)
  page.vrm = model()
  page.frame()
  assert.equal(page.hips().y, 0)
  same(page.bone('leftUpperArm'), new Quaternion())
  assert.equal(page.script.cast('wings').ok, true)
  assert.equal(old.humanoid.normalizedHumanBones.hips.node.position.y > 0.1, true, 'the model that left is not touched again')
})

test('a cast is dropped when AIRI stops drawing, and her hips are given back', () => {
  const page = seen(casting())
  page.script.cast('wings')
  page.frames(1)
  page.clock += 5000
  page.frame()
  assert.equal(page.hips().y, 0)
  same(page.bone('leftUpperArm'), new Quaternion())
  assert.equal(page.script.cast('wings').ok, true)
})

test('a cast is refused for an ability she does not have, and before a VRM is on the stage', () => {
  assert.deepEqual(seen(casting()).script.cast('storm'), { ok: false, why: 'no such ability' })
  assert.deepEqual(seen(casting()).script.cast('toString'), { ok: false, why: 'no such ability' })
  assert.deepEqual(casting().script.cast('wings'), { ok: false, why: 'no VRM on the stage' })
  assert.deepEqual(casting({ stage: false }).script.cast('wings'), { ok: false, why: 'no VRM on the stage' })
})

test('a cast ends by itself, and the next one starts', () => {
  const page = seen(casting())
  page.script.cast('wings')
  page.frames(2.1)
  assert.deepEqual(page.script.cast('wings'), { ok: true, seconds: 2 })
  page.frames(1)
  same(page.bone('leftUpperArm'), ARM)
})

test('a feeling after a cast plays its gesture again', () => {
  const page = seen(casting())
  page.script.cast('wings')
  page.frames(2.1)
  page.feel('sad')
  page.frames(1)
  same(page.bone('leftUpperArm'), turn([0, 1, 0], 40))
})

test('a cast alone sets no expression', () => {
  const page = seen(casting())
  let set = 0
  page.vrm.expressionManager.setValue = () => { set++ }
  page.script.cast('wings')
  page.frames(2.2)
  assert.equal(set, 0)
})

test('stopping in the middle of a cast gives her hips back, and casts are off', () => {
  const page = seen(casting())
  page.script.cast('wings')
  page.frames(1)
  page.script.stop()
  assert.equal(page.hips().y, 0)
  same(page.bone('leftUpperArm'), new Quaternion())
  assert.deepEqual(page.script.cast('wings'), { ok: false, why: 'abilities are off' })
})

test('a fault in a cast turns everything off and still answers', () => {
  const page = seen(casting())
  page.vrm.humanoid = undefined
  assert.deepEqual(page.script.cast('wings'), { ok: true, seconds: 2 })
  page.frame()
  assert.match(page.logs.at(-1), /^gestures are off: /)
  assert.deepEqual(page.script.cast('wings'), { ok: false, why: 'abilities are off' })
})

// A scene as a loaded VRM has one: a skinned mesh with an index, a shader material of a class of its own, and a texture.
function scene() {
  class Toon extends THREE.ShaderMaterial {}
  const geometry = new THREE.BufferGeometry(), bone = new THREE.Bone(), root = new Object3D()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0, 1, 0, 0], 3))
  geometry.setIndex([0, 1, 2])
  const body = new THREE.SkinnedMesh(geometry, new Toon({ uniforms: { time: { value: 0 }, map: { value: new THREE.CanvasTexture() } } }))
  body.add(bone)
  body.bind(new THREE.Skeleton([bone]))
  root.add(new Object3D(), body)
  return root
}
const CLASSES = ['Object3D', 'Mesh', 'SkinnedMesh', 'Bone', 'Skeleton', 'BufferGeometry', 'BufferAttribute', 'ShaderMaterial', 'Texture']
const body = (bones = ['hips', 'upperChest', 'head', 'leftUpperArm', 'leftEye']) => Object.assign(model(bones), { scene: scene() })

// Stand-ins for the effects: each remembers what it was made from, when it was updated and whether it was freed.
function fire() {
  const made = [], maker = kind => (cue, asset, textures) => {
    const it = { kind, cue, asset, textures, object: new Object3D(), updates: [], disposed: 0, update: seconds => it.updates.push(seconds), dispose: () => it.disposed++ }
    made.push(it)
    return it
  }
  return { made, classes: [], effects(T) { this.classes.push(T); return { wings: maker('wings'), embers: maker('embers'), glow: maker('glow') } } }
}
const WING = { bones: [], meshes: [], clips: {}, materials: { core: { shape: 'shape', noise: 'noise' } }, images: { shape: { mime: 'image/png', base64: 'AA==' }, noise: { mime: 'image/png', base64: 'AQ==' } } }
const EYE = { kind: 'glow', from: 0.2, to: 1, bone: 'leftEye' }, SPARKS = { kind: 'embers', from: 0.1, to: 0.5, bone: 'upperChest' }, FEATHERS = { kind: 'wings', from: 0.5, to: 2, bone: 'upperChest', asset: 'wings.glb' }
const flame = { ...wings, cues: [EYE, SPARKS, FEATHERS], assets: { 'wings.glb': WING } }
const pictured = image => Promise.resolve({ of: image })
const settled = () => new Promise(resolve => setImmediate(resolve))
/** A page with a model that has a scene, the stand-in effects, and a cast that has begun. */
async function burning({ ability = flame, vrm = body(), decode = pictured } = {}) {
  const flames = fire(), page = seen(casting({ vrm, abilities: { flame: ability }, effects: T => flames.effects(T), decode }))
  await settled()
  assert.deepEqual(page.script.cast('flame'), { ok: true, seconds: 2 })
  return { page, flames, made: flames.made, on: name => page.vrm.humanoid.normalizedHumanBones[name].node.children }
}
const kinds = made => made.map(it => it.kind)

test('a cue\'s effect is added at its start and removed at its end', async () => {
  const { page, made, on } = await burning()
  page.frames(0.05)
  assert.deepEqual(kinds(made), [])
  page.frames(0.1)
  assert.deepEqual(kinds(made), ['embers'])
  assert.deepEqual(on('upperChest'), [made[0].object])
  page.frames(0.15)
  assert.deepEqual(kinds(made), ['embers', 'glow'])
  page.frames(0.3)
  assert.deepEqual(kinds(made), ['embers', 'glow', 'wings'])
  assert.deepEqual([made[0].disposed, made[1].disposed, made[2].disposed], [1, 0, 0])
  assert.deepEqual(on('upperChest'), [made[2].object])
  assert.deepEqual(on('leftEye'), [made[1].object])
  page.frames(0.5)
  assert.deepEqual([made[1].disposed, made[2].disposed, on('leftEye').length], [1, 0, 0])
})

test('an effect hangs on the chest when the model has no upper chest', async () => {
  const { page, made, on } = await burning({ vrm: body(['hips', 'chest', 'spine', 'head', 'leftUpperArm', 'leftEye']) })
  page.frames(0.3)
  assert.deepEqual(on('chest'), [made[0].object])
  assert.deepEqual(on('spine'), [])
})

test('a cue for a bone the model lacks is skipped, and the cast plays', async () => {
  const { page, made } = await burning({ vrm: body(['hips', 'upperChest', 'head', 'leftUpperArm']) })
  page.frames(1)
  assert.deepEqual(kinds(made), ['embers', 'wings'])
  same(page.bone('leftUpperArm'), ARM)
  assert.equal(page.logs.filter(line => /leftEye/.test(line)).length, 1)
})

test('a frame that jumps over a cue\'s whole time makes nothing', async () => {
  const { page, made } = await burning()
  page.frame({}, 0.9)
  assert.deepEqual(kinds(made), ['glow', 'wings'])
})

test('a frame that jumps past a cue\'s end removes its effect', async () => {
  const { page, made, on } = await burning({ ability: { ...flame, cues: [SPARKS] } })
  page.frames(0.3)
  assert.equal(on('upperChest').length, 1)
  page.frame({}, 0.6)
  assert.deepEqual([made.length, made[0].disposed, on('upperChest').length], [1, 1, 0])
})

test('a dropped cast removes and disposes every effect', async () => {
  for (const drop of [page => { page.vrm = body(); page.frame() }, page => { page.clock += 5000; page.frame() }, page => page.script.stop()]) {
    const { page, made } = await burning(), old = page.vrm
    page.frames(0.7)
    assert.deepEqual(kinds(made), ['embers', 'glow', 'wings'])
    drop(page)
    assert.deepEqual(made.map(it => it.disposed), [1, 1, 1])
    assert.deepEqual(Object.values(old.humanoid.normalizedHumanBones).flatMap(({ node }) => node.children), [])
  }
})

test('nothing of a cast is left on her bones after it', async () => {
  const { page, made } = await burning()
  page.frames(2.1)
  assert.deepEqual(made.map(it => it.disposed), [1, 1, 1])
  assert.deepEqual(Object.values(page.vrm.humanoid.normalizedHumanBones).flatMap(({ node }) => node.children), [])
  // And the next cast draws afresh.
  page.script.cast('flame')
  page.frames(0.7)
  assert.equal(made.length, 6)
})

test('effects are given the cast\'s clock', async () => {
  const { page, made } = await burning({ ability: { ...flame, cues: [SPARKS] } })
  page.frames(0.3)
  assert.equal(made[0].updates.length, 12)
  made[0].updates.forEach((seconds, i) => assert.ok(Math.abs(seconds - (7 + i) / 60) < 1e-9, `${seconds}`))
})

test('wings are given their asset and its pictures as textures', async () => {
  const { page, made, flames } = await burning()
  page.frames(0.6)
  const { asset, textures } = made.find(it => it.kind === 'wings')
  assert.equal(asset, WING)
  assert.deepEqual(Object.keys(textures), ['shape', 'noise'])
  assert.ok(textures.shape instanceof THREE.Texture)
  assert.deepEqual([textures.shape.image, textures.shape.flipY, textures.noise.image], [{ of: WING.images.shape }, false, { of: WING.images.noise }])
  assert.ok(textures.shape.version > 0, 'the texture is marked for upload')
  assert.equal(flames.classes.length, 1)
  // The next cast uses the same textures.
  page.frames(1.5)
  page.script.cast('flame')
  page.frames(0.6)
  assert.equal(made.filter(it => it.kind === 'wings')[1].textures.shape, textures.shape)
})

test('wings whose pictures are not decoded yet are skipped for that cast', async () => {
  const { page, made } = await burning({ decode: () => new Promise(() => {}) })
  page.frames(1)
  assert.deepEqual(kinds(made), ['embers', 'glow'])
  same(page.bone('leftUpperArm'), ARM)
})

test('a picture that cannot be decoded is said, and the cast plays without its wings', async () => {
  const { page, made } = await burning({ decode: () => Promise.reject(new Error('not a picture')) })
  page.frames(1)
  assert.deepEqual(kinds(made), ['embers', 'glow'])
  assert.equal(page.logs.filter(line => /not a picture/.test(line)).length, 2)
})

test('stopping frees the textures', async () => {
  const { page, made } = await burning()
  page.frames(0.6)
  let freed = 0
  Object.values(made.at(-1).textures).forEach(texture => texture.addEventListener('dispose', () => freed++))
  page.script.stop()
  assert.equal(freed, 2)
})

test('without three.js the cast still plays, and says so once', async () => {
  for (const options of [{ vrm: model(['hips', 'upperChest', 'head', 'leftUpperArm', 'leftEye']) }, { effects: undefined }]) {
    const page = seen(casting({ vrm: body(), abilities: { flame }, effects: T => fire().effects(T), decode: pictured, ...options }))
    await settled()
    page.script.cast('flame')
    page.frames(1)
    same(page.bone('leftUpperArm'), ARM)
    page.frames(1.1)
    page.script.cast('flame')
    page.frames(1)
    assert.deepEqual(page.logs.filter(line => /without fire/.test(line)), ['abilities play without fire: three.js could not be reached'])
  }
})

test('threeOf finds the classes in a scene with a skinned mesh', () => {
  const page = casting(), T = page.script.threeOf({ scene: scene() })
  assert.deepEqual(Object.keys(T), CLASSES)
  for (const name of CLASSES) assert.equal(T[name], THREE[name], name)
  assert.equal(page.script.threeOf({ scene: new Object3D() }), undefined)
  assert.equal(page.script.threeOf({}), undefined)
})

// A model whose body is drawn with a plain material, as some VRMs are. Only another mesh, if any, has a shader material.
function plain(withShader) {
  const it = body()
  it.scene.traverse((part) => { if (part.isSkinnedMesh) part.material = new THREE.MeshBasicMaterial() })
  class Toon extends THREE.ShaderMaterial {}
  if (withShader) it.scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new Toon({ uniforms: { map: { value: new THREE.Texture() } } })))
  return it
}

test('threeOf takes the shader class from any material that is one, and gives nothing without one', () => {
  const page = casting(), T = page.script.threeOf(plain(true))
  for (const name of CLASSES) assert.equal(T[name], THREE[name], name)
  assert.equal(page.script.threeOf(plain(false)), undefined)
})

test('a cue whose effect throws is left out by name, and the cast and the gestures go on', async () => {
  const flames = fire()
  const effects = (T) => {
    const made = flames.effects(T)
    return { ...made, glow: () => { throw new Error('bad glow') }, embers: (cue) => { const it = made.embers(cue); it.update = (seconds) => { if (seconds > 0.3) throw new Error('bad embers') }; return it } }
  }
  const page = seen(casting({ vrm: body(), abilities: { flame }, effects, decode: pictured }))
  await settled()
  page.script.cast('flame')
  page.frames(1)
  assert.deepEqual(kinds(flames.made), ['embers', 'wings'])
  assert.deepEqual(flames.made.map(it => it.disposed), [1, 0])
  same(page.bone('leftUpperArm'), ARM)
  assert.deepEqual(page.logs.filter(line => /left out|are off/.test(line)).sort(), ['a cue is left out: embers (bad embers)', 'a cue is left out: glow (bad glow)'])
  page.frames(1.1)
  assert.deepEqual(flames.made.map(it => it.disposed), [1, 1])
  page.feel('sad')
  page.frames(1)
  same(page.bone('leftUpperArm'), turn([0, 1, 0], 40))
})

test('on a VRM 0 model an effect is turned half round, as the model is', async () => {
  const { page, made, on } = await burning({ vrm: Object.assign(body(), { meta: { metaVersion: '0' } }), ability: { ...flame, cues: [SPARKS] } })
  page.frames(0.3)
  const [holder] = on('upperChest')
  assert.equal(made[0].object.parent, holder)
  assert.notEqual(holder, made[0].object)
  same(holder.quaternion, turn([0, 1, 0], 180))
  page.frames(0.4)
  assert.deepEqual([on('upperChest').length, made[0].disposed], [0, 1])
})

test('a motion whose hips rest at height 0 moves them as they are, and never to nowhere', () => {
  const page = seen(casting({ abilities: { wings: { ...wings, motion: { duration: 2, bones: {}, hips: { height: 0, times: [0], values: [0, 0.15, 0] } } } } }))
  page.vrm.humanoid.normalizedRestPose = { hips: { position: [0, 0.9, 0] } }
  page.script.cast('wings')
  page.frames(1)
  assert.ok(Math.abs(page.hips().y - 0.15) < 1e-6, `${page.hips().y}`)
  page.frames(1.1)
  assert.equal(page.hips().y, 0)
})

test('a whole cast with the real effects leaves nothing behind, whatever kind of VRM she is', async () => {
  const { readAsset } = await import('../extension/asset.mjs'), { strip } = await import('./strip.mjs')
  const real = (0, eval)(readFileSync(new URL('../extension/effects.js', import.meta.url), 'utf8')), wing = readAsset(strip())
  wing.materials.core.noise = 'shape'
  const ability = { ...wings, assets: { 'wings.glb': wing }, cues: [
    { ...EYE, size: 0.05, color: '#ff8a2a', strength: 0.8, ease: 0.2 },
    { ...SPARKS, count: 12, size: 0.02, life: 0.2, spread: [1, 1, 1], drift: [0, -0.2, 0], pull: 1, colors: ['#ff6a1a', '#fff1c9'], seed: 1 },
    { ...FEATHERS, layers: { core: 'add' }, colors: ['#8a0f14', '#ff6a1a', '#fff1c9'], scroll: [0, 0.7], clips: [{ clip: 'open', from: 0.5, to: 1 }], fade: { from: 1.5, to: 2 } },
  ] }
  for (const [kind, vrm] of [['VRM 1', body()], ['VRM 0', Object.assign(body(), { meta: { metaVersion: '0' } })], ['a plain body', plain(true)]]) {
    const page = seen(casting({ vrm, abilities: { flame: ability }, effects: real, decode: pictured }))
    await settled()
    const hung = () => Object.values(vrm.humanoid.normalizedHumanBones).reduce((sum, { node }) => { let n = 0; node.traverse(() => n++); return sum + n - 1 }, 0)
    assert.equal(hung(), 0, kind)
    assert.deepEqual(page.script.cast('flame'), { ok: true, seconds: 2 }, kind)
    page.frames(0.3)
    assert.ok(hung() >= 4, `${kind}: the eye glow and the embers hang on her, with ${hung()} parts`)
    page.frames(0.5)
    assert.ok(hung() >= 6, `${kind}: the wing hangs on her, with ${hung()} parts`)
    page.frames(1.3)
    assert.equal(hung(), 0, kind)
    assert.deepEqual(page.logs.filter(line => /are off|left out|without fire/.test(line)), [], kind)
    page.feel('sad')
    page.frames(1)
    same(page.bone('leftUpperArm'), turn([0, 1, 0], 40))
  }
})

test('a picture that two abilities share is decoded once, and both draw with it', async () => {
  const flames = fire(), decoded = []
  const page = seen(casting({ vrm: body(), abilities: { flame, again: { ...flame, cues: [FEATHERS] } }, effects: T => flames.effects(T), decode: (image) => { decoded.push(image); return pictured(image) } }))
  await settled()
  assert.deepEqual(decoded, [WING.images.shape, WING.images.noise])
  page.script.cast('flame')
  page.frames(2.1)
  page.script.cast('again')
  page.frames(0.6)
  const [first, second] = flames.made.filter(it => it.kind === 'wings')
  assert.equal(first.textures.shape, second.textures.shape)
  assert.ok(second.textures.shape.isTexture)
})
