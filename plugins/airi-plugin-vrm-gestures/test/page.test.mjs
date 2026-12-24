import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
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
function airi({ gestures = { happy, sad }, vrm = model(), stage = true, signal = true, preview = false } = {}) {
  const handlers = new Set(), logs = [], ticks = []
  const newStage = () => { const it = { hooks: [], setVrmFrameHook(hook) { it.hooks.push(hook) } }; return it }
  const page = {
    vrm, logs, handlers, stage: stage ? newStage() : null, newStage, clock: 0, preview: preview ? newStage() : null,
    bone: name => page.vrm.humanoid.normalizedHumanBones[name].node.quaternion,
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
  page.script = install(gestures, { added: ADDED, document: { querySelector: () => root, location: { hash: '#/settings/models' } }, now: () => page.clock, setInterval: (tick) => { ticks.push(tick); return ticks.length - 1 }, clearInterval: (id) => { ticks[id] = () => {} }, log: line => logs.push(line) })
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
