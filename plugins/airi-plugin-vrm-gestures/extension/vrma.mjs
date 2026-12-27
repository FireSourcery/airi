// Reads and writes VRM Animation files (.vrma): https://github.com/vrm-c/vrm-specification, VRMC_vrm_animation-1.0.
// A motion is { duration, bones: { [human bone]: { times, values } } }. The values are quaternions x, y, z, w as
// turns away from the T-pose in the model's own axes, which is how three-vrm's normalized bones count.
// A motion that moves the hips also has hips: { height, times, values }, with x, y, z in meters from their rest place.
import { BIN_CHUNK, JSON_CHUNK, MAGIC, openGlb, track } from './glb.mjs'

export { openGlb }

const KIND = 'VRMC_vrm_animation', STILL = 1e-5

const times = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
]
const inverse = ([x, y, z, w]) => [-x, -y, -z, w]

/** A vector turned by a quaternion. */
const turned = ([x, y, z], q) => times(times(q, [x, y, z, 0]), inverse(q)).slice(0, 3)

/** Reads a .vrma file. Faces and gaze in it are left out. */
export function readVrma(bytes) {
  const { json, bin } = openGlb(bytes, KIND), human = json.extensions?.[KIND]?.humanoid?.humanBones
  if (!human) throw new Error(`not a ${KIND} file`)
  const parent = new Map(json.nodes.flatMap((node, i) => (node.children ?? []).map(child => [child, i])))
  const rest = i => i === undefined ? [0, 0, 0, 1] : times(rest(parent.get(i)), json.nodes[i].rotation ?? [0, 0, 0, 1])
  // How large a node is and where it stands, counted from the root down.
  const size = i => i === undefined ? [1, 1, 1] : size(parent.get(i)).map((s, k) => s * (json.nodes[i].scale?.[k] ?? 1))
  const carried = (above, v) => turned(v.map((x, k) => x * size(above)[k]), rest(above))
  const place = i => i === undefined ? [0, 0, 0] : carried(parent.get(i), json.nodes[i].translation ?? [0, 0, 0]).map((x, k) => x + place(parent.get(i))[k])
  const names = new Map(Object.entries(human).map(([name, { node }]) => [node, name])), animation = json.animations?.[0], motion = { duration: 0, bones: {} }
  for (const { sampler, target } of animation?.channels ?? []) {
    const hips = target.path === 'translation' && names.get(target.node) === 'hips', width = hips ? 3 : 4
    if ((target.path !== 'rotation' && !hips) || !names.has(target.node)) continue
    const { times: at, keys } = track(json, bin, animation.samplers[sampler], width)
    motion.duration = Math.max(motion.duration, at.at(-1))
    if (hips) {
      // Hip movement is kept as the way from the rest place, in meters, so it fits a model of any size.
      const above = parent.get(target.node), from = json.nodes[target.node].translation ?? [0, 0, 0]
      const values = keys.flatMap(key => carried(above, key.map((x, k) => x - from[k])))
      if (values.some(x => Math.abs(x) > STILL)) motion.hips = { height: place(target.node)[1], times: at, values }
      continue
    }
    const before = rest(parent.get(target.node)), after = inverse(rest(target.node))
    motion.bones[names.get(target.node)] = { times: at, values: keys.flatMap(key => times(times(before, key), after)) }
  }
  return motion
}

const WIDTHS = { SCALAR: 1, VEC3: 3, VEC4: 4 }

/** Writes a motion for a skeleton in its T-pose: bones is [{ name, parent, position from the parent }]. */
export function writeVrma(motion, bones) {
  const index = new Map(bones.map(({ name }, i) => [name, i])), parts = [], json = {
    asset: { version: '2.0', generator: 'airi-plugin-vrm-gestures' },
    extensionsUsed: [KIND],
    extensions: { [KIND]: { specVersion: '1.0', humanoid: { humanBones: Object.fromEntries(bones.map(({ name }, i) => [name, { node: i }])) } } },
    scene: 0,
    scenes: [{ nodes: bones.flatMap(({ parent }, i) => parent === null ? [i] : []) }],
    nodes: bones.map(({ name, position }) => {
      const children = bones.flatMap(({ parent }, i) => parent === name ? [i] : [])
      return { name, translation: position, ...(children.length && { children }) }
    }),
    accessors: [], bufferViews: [], animations: [{ channels: [], samplers: [] }],
  }
  let offset = 0
  const add = (list, type) => {
    const data = new Uint8Array(new Float32Array(list).buffer)
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length })
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: list.length / WIDTHS[type], type, ...(type === 'SCALAR' && { min: [Math.fround(list[0])], max: [Math.fround(list.at(-1))] }) })
    parts.push(data)
    offset += data.length
    return json.accessors.length - 1
  }
  const [{ channels, samplers }] = json.animations
  for (const [name, track] of Object.entries(motion.bones)) {
    samplers.push({ input: add(track.times, 'SCALAR'), output: add(track.values, 'VEC4'), interpolation: 'LINEAR' })
    channels.push({ sampler: samplers.length - 1, target: { node: index.get(name), path: 'rotation' } })
  }
  if (motion.hips) {
    const from = bones.find(({ name }) => name === 'hips').position
    samplers.push({ input: add(motion.hips.times, 'SCALAR'), output: add(motion.hips.values.map((x, i) => x + from[i % 3]), 'VEC3'), interpolation: 'LINEAR' })
    channels.push({ sampler: samplers.length - 1, target: { node: index.get('hips'), path: 'translation' } })
  }
  json.buffers = [{ byteLength: offset }]
  const text = new TextEncoder().encode(JSON.stringify(json)), room = Math.ceil(text.length / 4) * 4, file = new Uint8Array(28 + room + offset), view = new DataView(file.buffer)
  ;[MAGIC, 2, file.length, room, JSON_CHUNK].forEach((n, i) => view.setUint32(i * 4, n, true))
  file.fill(0x20, 20, 20 + room).set(text, 20)
  view.setUint32(20 + room, offset, true)
  view.setUint32(24 + room, BIN_CHUNK, true)
  let at = 28 + room
  for (const part of parts) { file.set(part, at); at += part.length }
  return file
}
