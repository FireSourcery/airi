// Reads an ability's asset: a glTF file with meshes, and perhaps one armature, clips and pictures.
// The asset is plain data, so it can be handed to the page as text:
//   bones      [{ name, parent, position, rotation, scale }], parents before children, each from its parent
//   meshes     [{ material, positions, uvs, indices, joints, weights }], joints counting into bones
//   materials  { [name]: { shape, noise } }: the images that are its base color and its emission
//   images     { [name]: { mime, base64 } }
//   clips      { [name]: { duration, bones: { [bone]: { rotation, position, scale } } } }, each { times, values }
import { accessor, openGlb, track } from './glb.mjs'

const UNMOVED = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }
const PATHS = { rotation: ['rotation', 4], translation: ['position', 3], scale: ['scale', 3] }
const unmoved = node => !node.matrix && Object.entries(UNMOVED).every(([key, rest]) => (node[key] ?? rest).every((x, i) => Math.abs(x - rest[i]) < 1e-6))

/** Reads an asset. Its meshes and its armature must have no transform of their own: the bones and the corners carry it all. */
export function readAsset(bytes) {
  const { json, bin } = openGlb(bytes, 'glTF asset'), nodes = json.nodes ?? []
  const parent = new Map(nodes.flatMap((node, i) => (node.children ?? []).map(child => [child, i])))
  const drawn = nodes.flatMap((node, i) => node.mesh === undefined ? [] : [i])
  if (!drawn.length) throw new Error('not a glTF asset: it has no mesh')
  const skins = [...new Set(drawn.flatMap(i => nodes[i].skin ?? []))]
  if (skins.length > 1) throw new Error(`an asset has one armature, and this file has ${skins.length}`)
  const joints = json.skins?.[skins[0]]?.joints ?? [], jointed = new Set(joints)
  const above = (i) => {
    let up = parent.get(i)
    while (up !== undefined && !jointed.has(up)) up = parent.get(up)
    return up
  }
  for (const i of [...drawn, ...joints.filter(i => above(i) === undefined).map(i => parent.get(i))]) {
    for (let up = i; up !== undefined; up = parent.get(up)) if (!unmoved(nodes[up])) throw new Error(`${nodes[up].name ?? `node ${up}`} has a transform of its own: apply it before the export`)
  }
  const depth = i => above(i) === undefined ? 0 : depth(above(i)) + 1
  const ordered = [...joints].sort((a, b) => depth(a) - depth(b)), place = joints.map(i => ordered.indexOf(i))
  const bones = ordered.map(i => ({ name: nodes[i].name, parent: above(i) === undefined ? null : nodes[above(i)].name, position: nodes[i].translation ?? UNMOVED.translation, rotation: nodes[i].rotation ?? UNMOVED.rotation, scale: nodes[i].scale ?? UNMOVED.scale }))

  const read = index => accessor(json, bin, index).values
  const meshes = drawn.flatMap(i => json.meshes[nodes[i].mesh].primitives.map(({ attributes, indices, material }) => {
    const positions = read(attributes.POSITION)
    return {
      material: json.materials?.[material]?.name ?? '',
      positions,
      ...(attributes.TEXCOORD_0 !== undefined && { uvs: read(attributes.TEXCOORD_0) }),
      indices: indices === undefined ? positions.slice(0, positions.length / 3).map((_, n) => n) : read(indices),
      ...(attributes.JOINTS_0 !== undefined && { joints: read(attributes.JOINTS_0).map(joint => place[joint]), weights: read(attributes.WEIGHTS_0) }),
    }
  }))

  // Two images of one name are told apart by their place in the file.
  const packed = (json.images ?? []).map((image, i, all) => image.bufferView === undefined ? undefined : all.findIndex(other => (other.name ?? '') === (image.name ?? '')) === i && image.name ? image.name : `${image.name ?? 'image'}.${i}`)
  const images = Object.fromEntries((json.images ?? []).flatMap((image, i) => {
    if (!packed[i]) return []
    const { byteOffset = 0, byteLength } = json.bufferViews[image.bufferView]
    return [[packed[i], { mime: image.mimeType, base64: Buffer.from(bin.buffer, bin.byteOffset + byteOffset, byteLength).toString('base64') }]]
  }))
  const picture = texture => texture === undefined ? undefined : packed[json.textures[texture.index].source]
  const materials = Object.fromEntries((json.materials ?? []).map(({ name, pbrMetallicRoughness, emissiveTexture }) => {
    const shape = picture(pbrMetallicRoughness?.baseColorTexture), noise = picture(emissiveTexture)
    return [name ?? '', { ...(shape && { shape }), ...(noise && { noise }) }]
  }))

  const named = new Map(joints.map(i => [i, nodes[i].name]))
  const clips = Object.fromEntries((json.animations ?? []).map((animation, n) => {
    const clip = { duration: 0, bones: {} }
    for (const { sampler, target } of animation.channels) {
      const [as, width] = PATHS[target.path] ?? []
      if (!as || !named.has(target.node)) continue
      const { times, keys } = track(json, bin, animation.samplers[sampler], width)
      ;(clip.bones[named.get(target.node)] ??= {})[as] = { times, values: keys.flat() }
      clip.duration = Math.max(clip.duration, times.at(-1))
    }
    return [animation.name ?? `clip${n}`, clip]
  }))
  return { bones, meshes, materials, images, clips }
}
