import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { readVrma, writeVrma } from '../extension/vrma.mjs'
import { bake, readSkeleton } from '../tools/bake.mjs'
import { glb } from './glb.mjs'


// A figure in its T-pose. The hips hang below a turned and scaled node, as exporters write them.
const FIGURE = { hips: [null, 0, 0.9, 0], spine: ['hips', 0, 0.1, 0], chest: ['spine', 0, 0.1, 0], upperChest: ['chest', 0, 0.1, 0], neck: ['upperChest', 0, 0.15, 0], head: ['neck', 0, 0.08, 0],
  leftShoulder: ['upperChest', 0.03, 0.1, 0], leftUpperArm: ['leftShoulder', 0.1, 0, 0], leftLowerArm: ['leftUpperArm', 0.25, 0, 0], leftHand: ['leftLowerArm', 0.24, 0, 0],
  leftUpperLeg: ['hips', 0.08, -0.05, 0], leftLowerLeg: ['leftUpperLeg', 0, -0.4, 0], leftFoot: ['leftLowerLeg', 0, -0.4, 0],
  rightUpperLeg: ['hips', -0.08, -0.05, 0], rightLowerLeg: ['rightUpperLeg', 0, -0.4, 0], rightFoot: ['rightLowerLeg', 0, -0.4, 0] }
const names = Object.keys(FIGURE)
const file = kind => glb({ asset: { version: '2.0' }, extensions: { [kind]: { humanoid: { humanBones: Object.fromEntries(names.map((name, i) => [name, { node: i + 1 }])) } } },
  nodes: [{ children: [1], scale: [2, 2, 2] }, ...names.map(name => ({ translation: FIGURE[name].slice(1).map(x => x / 2), children: names.flatMap((n, i) => FIGURE[n][0] === name ? [i + 1] : []) }))] }, new Float32Array(1))
const bones = readSkeleton(file('VRMC_vrm'), THREE)

/** Where a bone ends up, worked out from the motion alone. */
function pose(motion, seconds) {
  const nodes = {}
  for (const [name, [parent, ...at]] of Object.entries(FIGURE)) {
    const node = nodes[name] = new THREE.Object3D(), track = motion.bones[name]
    node.position.set(...at)
    if (track) node.quaternion.fromArray(track.values, (track.times.length > 2 ? Math.round(seconds * 30) : 0) * 4)
    nodes[parent]?.add(node)
  }
  if (motion.hips) nodes.hips.position.add(new THREE.Vector3().fromArray(motion.hips.values, Math.round(seconds * 30) * 3))
  nodes.hips.updateMatrixWorld(true)
  return nodes
}
const near = (a, b, within) => a.length !== b.length ? assert.fail(`${a} is not ${b}`) : a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= within, `${a} is not ${b}`))

test('the skeleton is read in meters, bone by bone', () => {
  assert.deepEqual(bones.map(bone => [bone.name, bone.parent]), names.map(name => [name, FIGURE[name][0]]))
  bones.forEach(bone => near(bone.position, FIGURE[bone.name].slice(1), 1e-9))
})

test('a VRM 0 file is refused', () => {
  assert.throws(() => readSkeleton(file('VRM'), THREE), /VRMC_vrm/)
})

test('a baked reach puts the wrist on its point', () => {
  const target = s => [0.03, 0.02 + 0.03 * s, 0.2]
  const motion = bake(bones, { seconds: 2, pose: (rig, s) => { rig.torso(-4, 0, 3); rig.reach('left', target(s), [1, -1, 0]) } }, THREE)
  assert.equal(motion.duration, 2)
  for (const s of [0, 1.5, 2]) {
    const nodes = pose(motion, s)
    near(nodes.leftHand.getWorldPosition(new THREE.Vector3()).toArray(), nodes.upperChest.localToWorld(new THREE.Vector3(...target(s))).toArray(), 0.005)
  }
})

test('only bones that the pose moves are written, and a still one with two keys', () => {
  const motion = bake(bones, { seconds: 1, pose: (rig, s) => { rig.head(10, 0, 0); rig.turn('leftHand', 0, 0, 30 * s) } }, THREE)
  assert.deepEqual(Object.keys(motion.bones).sort(), ['head', 'leftHand', 'neck'])
  assert.deepEqual(motion.bones.head.times, [0, 1])
  assert.equal(motion.bones.leftHand.times.length, 31)
})

test('over an idle pose, the head holds only what is added', () => {
  const idle = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3), down = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.2)
  const over = { duration: 1, bones: { head: { times: [0], values: idle.toArray() }, leftUpperArm: { times: [0], values: down.toArray() }, leftLowerArm: { times: [0], values: down.toArray() } } }
  const motion = bake(bones, { seconds: 1, pose: (rig) => { rig.turn('head', 20, 0, 0); rig.turn('leftUpperArm', 0, 10, 0) } }, THREE, over)
  const turn = (axis, degrees) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), degrees * Math.PI / 180)
  assert.deepEqual(Object.keys(motion.bones).sort(), ['head', 'leftUpperArm'])
  near(motion.bones.head.values.slice(0, 4), turn([1, 0, 0], 20).toArray(), 1e-6)
  near(motion.bones.leftUpperArm.values.slice(0, 4), turn([0, 1, 0], 10).multiply(down).toArray(), 1e-6)
})

test('a pose that holds still keeps its length in the file', () => {
  const motion = bake(bones, { seconds: 2, pose: rig => rig.head(10, 0, 0) }, THREE)
  assert.equal(readVrma(writeVrma(motion, bones)).duration, 2)
})

const place = node => node.getWorldPosition(new THREE.Vector3())

test('raise is baked as hip movement', () => {
  const motion = bake(bones, { seconds: 1, pose: (rig, s) => rig.raise(0, 0.15 * s, 0) }, THREE)
  assert.equal(motion.hips.times.length, 31)
  near(motion.hips.values.slice(-3), [0, 0.15, 0], 1e-9)
  near([motion.hips.height], [0.9], 1e-9)
  near(readVrma(writeVrma(motion, bones)).hips.values.slice(-3), [0, 0.15, 0], 1e-6)
  assert.equal(bake(bones, { seconds: 1, pose: rig => rig.head(10, 0, 0) }, THREE).hips, undefined)
})

test('a planted foot stays where it stood while the hips dip', () => {
  const motion = bake(bones, { seconds: 1, pose: (rig, s) => { rig.raise(0, -0.06 * s, 0); rig.plant('left'); rig.plant('right') } }, THREE)
  const stood = pose({ bones: {} }, 0), dipped = pose(motion, 1)
  near([place(dipped.hips).y], [0.84], 1e-9)
  for (const side of ['left', 'right']) {
    near(place(dipped[`${side}Foot`]).toArray(), place(stood[`${side}Foot`]).toArray(), 0.001)
    assert.ok(place(dipped[`${side}LowerLeg`]).z > place(stood[`${side}LowerLeg`]).z + 0.05, 'the knee bends forward')
    assert.ok(dipped[`${side}Foot`].getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion()) < 1e-3, 'the sole stays level')
  }
})

test('a planted foot goes to its point, counted from where the hips rest', () => {
  const motion = bake(bones, { seconds: 1, pose: (rig) => { rig.raise(0, 0.1, 0); rig.plant('left', [0.1, -0.6, 0.2], [0, 0, 1]) } }, THREE)
  near(place(pose(motion, 1).leftFoot).toArray(), [0.1, 0.3, 0.2], 0.001)
})

test('a foot planted out of reach stretches the leg', () => {
  const motion = bake(bones, { seconds: 1, pose: rig => rig.plant('left', [0.08, -2, 0]) }, THREE)
  assert.ok(Object.values(motion.bones).every(track => track.values.every(Number.isFinite)))
  const foot = place(pose(motion, 1).leftFoot)
  near([foot.x, foot.z], [0.08, 0], 0.001)
  assert.ok(foot.y < 0.06 && foot.y > 0.04, `the leg hangs straight: ${foot.y}`)
})
