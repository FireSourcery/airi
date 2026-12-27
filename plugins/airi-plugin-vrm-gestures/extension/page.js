// The page side. It runs in AIRI's own page, so it is one self-contained function that takes what it needs.
// It finds the stage and the feeling signal in AIRI's page, and turns the VRM's bones after the idle loop has.
// A feeling plays its gesture. cast() plays an ability: a gesture of a set length that feelings do not interrupt,
// with cues that draw effects on her bones for a part of it.
(function install(gestures, abilities, { added, document, now, setInterval, clearInterval, log, effects, decode }) {
  const HOLD_SECONDS = 3, LOOK_EVERY = 500, PAUSE = 1000
  const kept = new Map(), shown = new Map(), drawn = new Map(), pictures = new Map(), textures = new Map(), told = new Set()
  let stage, unsubscribe, model, playing, lifted, three, makers, sought, ready = false, off = false

  const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }
  const fade = (seconds, over) => over > 0 ? smooth(seconds / over) : 1
  const node = name => model.humanoid.normalizedHumanBones[name]?.node
  // The models of VRM 0 face the other way.
  const turned = () => model.meta?.metaVersion === '0'
  const once = (line) => { if (!told.has(line)) { told.add(line); log(line) } }

  // Every component on the page, except the model preview in the settings: it looks like the stage but isn't.
  function* components(vnode) {
    if (!vnode || typeof vnode !== 'object') return
    if (Array.isArray(vnode)) { for (const one of vnode) yield* components(one); return }
    if (vnode.component?.exposed?.capturePreviewFrame) return
    if (vnode.component) { yield vnode.component; yield* components(vnode.component.subTree) }
    if (vnode.suspense) yield* components(vnode.suspense.activeBranch)
    if (Array.isArray(vnode.children)) yield* components(vnode.children)
  }

  /** Where a moment falls among a track's keys: the key before, the key after, and how far between them. */
  function between(times, seconds) {
    let next = times.findIndex(time => time > seconds)
    if (next < 0) next = times.length
    const i = Math.max(0, next - 1)
    return next > 0 && next < times.length ? [i, next, (seconds - times[i]) / (times[next] - times[i])] : [i, i, 0]
  }

  function sample({ times, values }, seconds, like) {
    const [i, next, t] = between(times, seconds), at = like.clone().fromArray(values, i * 4)
    if (next !== i) at.slerp(like.clone().fromArray(values, next * 4), t)
    return turned() ? at.set(-at.x, at.y, -at.z, at.w) : at
  }

  /** How far the hips are from their rest place at a moment, for a model of this size. */
  function lift({ height, times, values }, seconds, like) {
    const [i, next, t] = between(times, seconds), size = height > 0 ? (model.humanoid.normalizedRestPose?.hips?.position?.[1] ?? height) / height : 1, side = turned() ? -size : size
    const one = k => values[i * 3 + k] + (values[next * 3 + k] - values[i * 3 + k]) * t
    return like.clone().set(one(0) * side, one(1) * size, one(2) * side)
  }

  // three.js' names are minified in AIRI's build, so a class is found by its place among those a thing is made of,
  // from the first one down. `events` is the class most of them start from, which is not counted: which ones do
  // has changed between versions of three.js.
  function made(thing, place, events) {
    const chain = []
    for (let kind = thing && Object.getPrototypeOf(thing); kind && kind !== Object.prototype; kind = Object.getPrototypeOf(kind)) if (kind.constructor !== events) chain.unshift(kind.constructor)
    return chain[place - 1]
  }

  /** The three.js classes the effects are built from, borrowed from what her scene holds. Nothing, when one is missing. */
  function threeOf(vrm) {
    let skinned, shader, texture
    vrm.scene?.traverse((part) => {
      if (!skinned && part.isSkinnedMesh && part.geometry?.index) skinned = part
      // Her body may be drawn with a plain material: any shader material and any texture in her scene will do.
      for (const material of [part.material].flat().filter(Boolean)) {
        if (material.isShaderMaterial) shader ??= material
        texture ??= Object.values(material.uniforms ?? {}).map(uniform => uniform?.value).find(value => value?.isTexture) ?? (material.map?.isTexture ? material.map : undefined)
      }
    })
    if (!skinned || !shader || !texture) return
    const events = made(skinned, 1), from = (thing, place) => made(thing, place, events)
    const T = { Object3D: from(skinned, 1), Mesh: from(skinned, 2), SkinnedMesh: from(skinned, 3), Bone: from(skinned.skeleton?.bones[0], 2), Skeleton: from(skinned.skeleton, 1), BufferGeometry: from(skinned.geometry, 1), BufferAttribute: from(skinned.geometry.index, 1), ShaderMaterial: from(shader, 2), Texture: from(texture, 1) }
    // What was found is tried before it is trusted: each class must make the thing it is taken for.
    try {
      return new T.Object3D().isObject3D && new T.Mesh().isMesh && new T.SkinnedMesh().isSkinnedMesh && new T.Bone().isBone && Array.isArray(new T.Skeleton([]).bones) && new T.BufferGeometry().isBufferGeometry
        && new T.BufferAttribute(new Float32Array(3), 3).isBufferAttribute && new T.ShaderMaterial().isShaderMaterial && new T.Texture().isTexture ? T : undefined
    }
    catch { /* A class is missing or is something else. Then there is no fire. */ }
  }

  /** An asset's pictures as textures. Nothing, while one of them is not decoded. */
  function textured(asset) {
    const all = {}
    for (const [name, image] of Object.entries(asset?.images ?? {})) {
      if (!pictures.has(image)) return
      if (!textures.has(image)) {
        const texture = new three.Texture(pictures.get(image))
        // A decoded picture is the right way up already, as glTF counts it.
        texture.flipY = false
        texture.needsUpdate = true
        textures.set(image, texture)
      }
      all[name] = textures.get(image)
    }
    return all
  }

  /** Makes a cue's effect and hangs it on its bone. Nothing comes back for a cue that cannot be drawn. */
  function draw(cue, ability) {
    if (sought !== model) { sought = model; three ??= effects && threeOf(model) }
    makers ??= three && effects(three)
    if (!makers) return once('abilities play without fire: three.js could not be reached')
    const anchor = node(cue.bone) ?? (cue.bone === 'upperChest' ? node('chest') ?? node('spine') : undefined)
    if (!anchor) return once(`a cue is left out: this model has no ${cue.bone} bone`)
    const asset = ability.assets?.[cue.asset], pictured = cue.kind === 'wings' ? textured(asset) : {}
    if (!pictured) return
    const effect = cue.kind === 'wings' ? makers.wings(cue, asset, pictured) : makers[cue.kind](cue)
    // The models of VRM 0 face the other way, so what hangs on one is turned half round with it.
    let hung = effect.object
    if (turned()) {
      hung = new three.Object3D()
      hung.rotation.y = Math.PI
      hung.add(effect.object)
    }
    anchor.add(hung)
    return { effect, anchor, hung }
  }

  function wipe(cue) {
    const { effect, anchor, hung } = drawn.get(cue) ?? {}
    drawn.delete(cue)
    anchor?.remove(hung)
    try { effect?.dispose() }
    catch { /* What it held goes with it. */ }
  }

  const back = seconds => ({ strength: 0, fadeIn: seconds, fadeOut: seconds, face: {}, motion: { duration: seconds, bones: {} } })

  function start(gesture, length, face = { to: gesture.face, fadeIn: gesture.fadeIn }) {
    const left = new Map()
    // What the last gesture still adds fades out while this one fades in, so she never jumps.
    for (const [bone, { base, ours }] of kept) left.set(bone, ours.clone().multiply(base.clone().invert()))
    playing = { gesture, left, leftLift: lifted && lifted.ours.clone().sub(lifted.base), face: { ...face, left: new Map(shown), since: 0 }, seconds: 0, seen: now(), length, bones: new Set([...kept.keys(), ...Object.keys(gesture.motion?.bones ?? {})]) }
  }

  function play(name) {
    const known = Object.hasOwn(gestures, name) ? gestures[name] : undefined
    if (playing?.casting) {
      // During a cast a feeling changes only her face. One without a gesture, such as neutral, changes nothing.
      if (known) playing.face = { to: known.face, fadeIn: known.fadeIn, left: new Map(shown), since: playing.seconds }
      return
    }
    // A feeling without a gesture, such as neutral, takes her back to the idle loop.
    const gesture = known ?? (playing && back(playing.gesture.fadeOut))
    // A motion shorter than its fades holds its last pose, so there is time for both.
    if (gesture) start(gesture, Math.max(gesture.motion?.duration || HOLD_SECONDS, gesture.fadeIn + gesture.fadeOut))
  }

  /** Plays an ability, and says whether it does: { ok: true, seconds } or { ok: false, why }. */
  function cast(name) {
    if (off) return { ok: false, why: 'abilities are off' }
    if (!Object.hasOwn(abilities, name)) return { ok: false, why: 'no such ability' }
    if (!stage || !model) return { ok: false, why: 'no VRM on the stage' }
    if (playing?.casting) return { ok: false, why: 'already casting' }
    const ability = abilities[name]
    // A cast has no face of its own: the one that is showing stays, and goes with the cast.
    start(ability, ability.seconds, playing ? { to: playing.face.to, fadeIn: ability.fadeIn } : undefined)
    playing.casting = true
    return { ok: true, seconds: ability.seconds }
  }

  function setFace(name, value) {
    if (!model.expressionManager?.getExpression(name)) return
    model.expressionManager.setValue(name, value)
    shown.set(name, value)
  }

  function rest() {
    playing = undefined
    for (const cue of [...drawn.keys()]) wipe(cue)
    if (model) {
      for (const [bone, { base, ours }] of kept) if (node(bone)?.quaternion.equals(ours)) node(bone).quaternion.copy(base)
      if (lifted && node('hips')?.position.equals(lifted.ours)) node('hips').position.copy(lifted.base)
      for (const name of shown.keys()) setFace(name, 0)
    }
    kept.clear()
    shown.clear()
    lifted = undefined
  }

  function step(vrm, delta) {
    if (vrm !== model) {
      // Another model starts afresh. A feeling that came before the first frame still plays.
      if (model) playing = undefined
      for (const cue of [...drawn.keys()]) wipe(cue)
      model = vrm
      kept.clear()
      shown.clear()
      lifted = undefined
    }
    if (!playing) return
    // AIRI stops drawing while it is minimized. What was due then is over.
    if (now() - playing.seen > PAUSE) return rest()
    playing.seen = now()
    const { gesture, left, leftLift, face, length } = playing, seconds = playing.seconds += delta
    if (seconds >= length) return rest()
    const into = fade(seconds, gesture.fadeIn), out = fade(length - seconds, gesture.fadeOut), weight = Math.min(1, gesture.strength) * into * out
    for (const bone of playing.bones) {
      const q = node(bone)?.quaternion, was = kept.get(bone), track = gesture.motion?.bones[bone]
      if (!q) continue
      // three.js' mixer leaves a bone alone while its value stays the same. Then the value there is ours, not the idle loop's.
      const base = was && q.equals(was.ours) ? was.base : q.clone(), ours = base.clone()
      if (track) {
        const to = sample(track, seconds, base)
        ours.slerp(added.includes(bone) ? to.multiply(base) : to, weight)
      }
      if (left.has(bone) && into < 1) ours.premultiply(left.get(bone).clone().slerp(base.clone().identity(), into))
      q.copy(ours)
      kept.set(bone, { base, ours })
    }
    // The hips move on top of where the idle loop has them, and are kept as the bones are.
    const hips = node('hips')?.position, track = gesture.motion?.hips
    if (hips && (track || lifted || leftLift)) {
      const base = lifted && hips.equals(lifted.ours) ? lifted.base : hips.clone(), ours = base.clone()
      if (track) ours.add(lift(track, seconds, base).multiplyScalar(weight))
      if (leftLift && into < 1) ours.add(leftLift.clone().multiplyScalar(1 - into))
      hips.copy(ours)
      lifted = { base, ours }
    }
    // A face comes in over its own fade, and goes out with what plays.
    const turn = fade(seconds - face.since, face.fadeIn)
    for (const name of new Set([...face.left.keys(), ...Object.keys(face.to)])) setFace(name, (face.left.get(name) ?? 0) * (1 - turn) + (face.to[name] ?? 0) * Math.min(1, gesture.strength) * turn * out)
    // A cue's effect is there from its start to its end. One whose time a slow frame jumped over is never made.
    for (const cue of playing.casting ? gesture.cues ?? [] : []) {
      const live = seconds >= cue.from && seconds < cue.to
      if (!live) { if (drawn.get(cue)) wipe(cue); continue }
      // One effect's fault costs that effect alone: the cast and the gestures go on.
      try {
        if (!drawn.has(cue)) drawn.set(cue, draw(cue, gesture))
        drawn.get(cue)?.effect.update(seconds)
      }
      catch (error) {
        wipe(cue)
        drawn.set(cue, undefined)
        once(`a cue is left out: ${cue.kind} (${error.message})`)
      }
    }
  }

  function stop() {
    off = true
    clearInterval(timer)
    unsubscribe?.()
    stage?.setVrmFrameHook(undefined)
    stage = unsubscribe = undefined
    try { rest() }
    catch { /* The model is gone or not what it was. There is nothing to give back. */ }
    for (const texture of textures.values()) texture.dispose()
    for (const picture of pictures.values()) picture?.close?.()
    textures.clear()
    pictures.clear()
  }

  // A fault here must not stop AIRI's own drawing.
  const guarded = (work, failed) => (...input) => {
    try { return work(...input) }
    catch (error) { stop(); log(`gestures are off: ${error.message}`); return failed }
  }

  function hear(signal) {
    const emotion = signal?.type === 'act' ? signal.payload?.emotion : undefined, name = typeof emotion === 'string' ? emotion : emotion?.name
    if (typeof name === 'string') play(name.trim().toLowerCase())
  }

  function look() {
    const root = document.querySelector('#app'), stores = root?.__vue_app__?.config.globalProperties.$pinia?._s
    unsubscribe ??= stores?.get('llm-streaming-control')?.onSignal(guarded(hear))
    let found
    for (const { exposed } of components(root?._vnode)) if (exposed?.setVrmFrameHook) { found = exposed; break }
    if (found && found !== stage) found.setVrmFrameHook(frame)
    stage = found
    if (!ready && stage && unsubscribe) { ready = true; log('ready on AIRI\'s stage') }
  }

  // Every picture of an ability's assets is decoded once, when the script starts. Abilities may share an asset.
  const decoding = new Set()
  for (const [name, { assets }] of Object.entries(decode ? abilities : {})) {
    for (const [file, asset] of Object.entries(assets ?? {})) {
      for (const [as, image] of Object.entries(asset.images ?? {})) {
        if (decoding.has(image)) continue
        decoding.add(image)
        Promise.resolve(image).then(decode).then(picture => off ? picture?.close?.() : pictures.set(image, picture), error => log(`${name}: the picture ${as} of ${file} could not be shown (${error.message})`))
      }
    }
  }

  const frame = guarded(step), timer = setInterval(guarded(look), LOOK_EVERY)
  return { play: guarded(play), cast: guarded(cast, { ok: false, why: 'abilities are off' }), stop, threeOf }
})
