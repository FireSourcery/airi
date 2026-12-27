#!/usr/bin/env node
// Turns poses written as code into .vrma motions that fit one model's proportions.
//   node tools/bake.mjs --vrm MODEL.vrm --poses POSES.mjs --three three.module.js [--over IDLE.vrma] --out FOLDER
// POSES.mjs exports by default { [feeling]: { seconds, pose(rig, s) } }: pose sets the figure for the second s.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { ADDED } from '../extension/layers.mjs'
import { openGlb, readVrma, writeVrma } from '../extension/vrma.mjs'

const KEYS_PER_SECOND = 30, STILL = 1e-5, RADIAN = Math.PI / 180

/** The human bones of a VRM 1.0 file in its T-pose: [{ name, parent, position from the parent, in meters }]. */
export function readSkeleton(bytes, THREE) {
  const { json } = openGlb(bytes), human = json.extensions?.VRMC_vrm?.humanoid?.humanBones
  if (!human) throw new Error('not a VRM 1.0 model: it has no VRMC_vrm')
  const parent = new Map(json.nodes.flatMap((node, i) => (node.children ?? []).map(child => [child, i]))), names = new Map(Object.entries(human).map(([name, { node }]) => [node, name]))
  const world = (i) => {
    const { matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } = json.nodes[i]
    const own = matrix ? new THREE.Matrix4().fromArray(matrix) : new THREE.Matrix4().compose(new THREE.Vector3(...translation), new THREE.Quaternion(...rotation), new THREE.Vector3(...scale))
    return parent.has(i) ? world(parent.get(i)).multiply(own) : own
  }
  const place = i => new THREE.Vector3().setFromMatrixPosition(world(i))
  return [...names].map(([node, name]) => {
    let above = parent.get(node)
    while (above !== undefined && !names.has(above)) above = parent.get(above)
    return { name, parent: names.get(above) ?? null, position: place(node).sub(above === undefined ? new THREE.Vector3() : place(above)).toArray() }
  })
}

/** What a pose can do with the figure. Angles are in degrees. Points are in meters: an arm's from the upper chest, a leg's from where the hips rest. */
function figure(bones, THREE) {
  const nodes = new Map(bones.map(({ name }) => [name, new THREE.Object3D()]))
  const root = new THREE.Object3D()
  for (const { name, parent, position } of bones) { nodes.get(name).position.set(...position); (nodes.get(parent) ?? root).add(nodes.get(name)) }
  const turn = (name, x = 0, y = 0, z = 0) => { nodes.get(name)?.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x * RADIAN, y * RADIAN, z * RADIAN))) }
  const share = (parts, x, y, z) => { for (const [name, part] of Object.entries(parts)) turn(name, x * part, y * part, z * part) }
  const trunk = Object.fromEntries(['spine', 'chest', 'upperChest'].filter(name => nodes.has(name)).map((name, _, all) => [name, 1 / all.length]))
  const top = nodes.get('upperChest') ?? nodes.get('chest') ?? nodes.get('spine')
  const aim = (node, along, direction) => {
    const above = node.parent.getWorldQuaternion(new THREE.Quaternion()), now = along.clone().normalize().applyQuaternion(node.quaternion).applyQuaternion(above)
    node.quaternion.copy(above.clone().invert().multiply(new THREE.Quaternion().setFromUnitVectors(now, direction)).multiply(above).multiply(node.quaternion))
    node.updateMatrixWorld(true)
  }
  /** Puts the end of a limb of two bones on a place in the world, bent toward `out`: two-bone inverse kinematics. */
  const limb = (upper, lower, end, to, out) => {
    const way = to.clone().sub(upper.getWorldPosition(new THREE.Vector3()))
    const a = lower.position.length(), b = end.position.length(), far = Math.min(way.length(), (a + b) * 0.999)
    way.normalize()
    out.addScaledVector(way, -out.dot(way)).normalize()
    const cos = (a * a + far * far - b * b) / (2 * a * far)
    const bend = way.clone().multiplyScalar(a * cos).addScaledVector(out, a * Math.sqrt(Math.max(0, 1 - cos * cos)))
    aim(upper, lower.position, bend.clone().normalize())
    aim(lower, end.position, way.clone().multiplyScalar(far).sub(bend).normalize())
  }
  root.updateMatrixWorld(true)
  const hips = nodes.get('hips'), home = hips.position.clone()
  const stood = side => nodes.get(`${side}Foot`).getWorldPosition(new THREE.Vector3())
  const feet = { left: stood('left'), right: stood('right') }
  return { nodes, raised: () => hips.position.clone().sub(home).toArray(), height: home.y, rig: {
    turn,
    torso: (x, y, z) => share(trunk, x, y, z),
    head: (x, y, z) => share({ neck: 0.4, head: 0.6 }, x, y, z),
    shoulders: (left, right = left) => { turn('leftShoulder', 0, 0, left); turn('rightShoulder', 0, 0, -right) },
    /** Sets a hand's turn from the forearm. */
    hand: (side, x, y, z) => { nodes.get(`${side}Hand`).quaternion.identity(); turn(`${side}Hand`, x, y, z) },
    curl: (side, angle) => { for (const finger of ['Index', 'Middle', 'Ring', 'Little']) for (const joint of ['Proximal', 'Intermediate', 'Distal']) turn(`${side}${finger}${joint}`, 0, 0, side === 'left' ? -angle : angle) },
    /** Puts the wrist on a point, with the elbow toward `elbow`. */
    reach: (side, point, elbow) => {
      root.updateMatrixWorld(true)
      limb(nodes.get(`${side}UpperArm`), nodes.get(`${side}LowerArm`), nodes.get(`${side}Hand`), top.localToWorld(new THREE.Vector3(...point)), new THREE.Vector3(...elbow).applyQuaternion(top.getWorldQuaternion(new THREE.Quaternion())))
    },
    /** Moves the hips this far from where they rest. The idle loop's own hip movement is added when it plays. */
    raise: (x, y, z) => { hips.position.set(home.x + x, home.y + y, home.z + z) },
    /** Puts the ankle on a point, with the knee toward `knee` and the sole level. Without a point the foot stays where it stands at rest. Call it after `raise`. */
    plant: (side, point, knee = [0, 0, 1]) => {
      const lower = nodes.get(`${side}LowerLeg`), foot = nodes.get(`${side}Foot`)
      root.updateMatrixWorld(true)
      limb(nodes.get(`${side}UpperLeg`), lower, foot, point ? home.clone().add(new THREE.Vector3(...point)) : feet[side].clone(), new THREE.Vector3(...knee))
      foot.quaternion.copy(lower.getWorldQuaternion(new THREE.Quaternion()).invert())
    },
  } }
}

/** One motion. `over` is the idle loop it will play on: its first pose is where every pose starts from. */
export function bake(bones, { seconds, pose }, THREE, over) {
  const { nodes, rig, raised, height } = figure(bones, THREE), lifts = [], start = name => new THREE.Quaternion().fromArray(over?.bones[name]?.values ?? [0, 0, 0, 1]).normalize()
  const times = Array.from({ length: Math.round(seconds * KEYS_PER_SECOND) + 1 }, (_, i) => i / KEYS_PER_SECOND), keys = new Map([...nodes.keys()].map(name => [name, []]))
  times[times.length - 1] = seconds
  for (const s of times) {
    for (const [name, node] of nodes) node.quaternion.copy(start(name))
    rig.raise(0, 0, 0)
    pose(rig, s)
    lifts.push(...raised())
    for (const [name, node] of nodes) keys.get(name).push(ADDED.includes(name) ? node.quaternion.clone().multiply(start(name).invert()) : node.quaternion.clone())
  }
  const motion = { duration: seconds, bones: {} }
  for (const [name, turns] of keys) {
    const unmoved = ADDED.includes(name) ? new THREE.Quaternion() : start(name)
    if (turns.every(q => q.angleTo(unmoved) < STILL)) continue
    const still = turns.every(q => q.angleTo(turns[0]) < STILL)
    motion.bones[name] = { times: still ? [0, seconds] : times, values: (still ? [turns[0], turns[0]] : turns).flatMap(q => q.toArray()) }
  }
  if (lifts.some(x => Math.abs(x) > STILL)) motion.hips = { height, times, values: lifts }
  return motion
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: { vrm, poses, three, over, out } } = parseArgs({ options: { vrm: { type: 'string' }, poses: { type: 'string' }, three: { type: 'string' }, over: { type: 'string' }, out: { type: 'string' } } })
  if (!vrm || !poses || !three || !out) throw new Error('Usage: node tools/bake.mjs --vrm MODEL.vrm --poses POSES.mjs --three three.module.js [--over IDLE.vrma] --out FOLDER')
  const load = file => import(pathToFileURL(resolve(file)))
  const THREE = await load(three), bones = readSkeleton(await readFile(vrm), THREE), idle = over && readVrma(await readFile(over))
  await mkdir(out, { recursive: true })
  for (const [feeling, one] of Object.entries((await load(poses)).default)) {
    const motion = bake(bones, one, THREE, idle), file = writeVrma(motion, bones)
    await writeFile(join(out, `${feeling}.vrma`), file)
    console.log(`${feeling}.vrma: ${motion.duration} s, ${Object.keys(motion.bones).length} bones, ${Math.round(file.length / 1024)} KB`)
  }
}
