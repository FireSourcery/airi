// The page side. It runs in AIRI's own page, so it is one self-contained function that takes what it needs.
// It finds the stage and the feeling signal in AIRI's page, and turns the VRM's bones after the idle loop has.
(function install(gestures, { added, document, now, setInterval, clearInterval, log }) {
  const HOLD_SECONDS = 3, LOOK_EVERY = 500, PAUSE = 1000
  const kept = new Map(), shown = new Map()
  let stage, unsubscribe, model, playing, ready = false

  const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }
  const fade = (seconds, over) => over > 0 ? smooth(seconds / over) : 1
  const node = name => model.humanoid.normalizedHumanBones[name]?.node

  // Every component on the page, except the model preview in the settings: it looks like the stage but isn't.
  function* components(vnode) {
    if (!vnode || typeof vnode !== 'object') return
    if (Array.isArray(vnode)) { for (const one of vnode) yield* components(one); return }
    if (vnode.component?.exposed?.capturePreviewFrame) return
    if (vnode.component) { yield vnode.component; yield* components(vnode.component.subTree) }
    if (vnode.suspense) yield* components(vnode.suspense.activeBranch)
    if (Array.isArray(vnode.children)) yield* components(vnode.children)
  }

  function sample({ times, values }, seconds, like) {
    let next = times.findIndex(time => time > seconds)
    if (next < 0) next = times.length
    const i = Math.max(0, next - 1), at = like.clone().fromArray(values, i * 4)
    if (next > 0 && next < times.length) at.slerp(like.clone().fromArray(values, next * 4), (seconds - times[i]) / (times[next] - times[i]))
    // The models of VRM 0 face the other way.
    return model.meta?.metaVersion === '0' ? at.set(-at.x, at.y, -at.z, at.w) : at
  }

  const back = seconds => ({ strength: 0, fadeIn: seconds, fadeOut: seconds, face: {}, motion: { duration: seconds, bones: {} } })

  function play(name) {
    // A feeling without a gesture, such as neutral, takes her back to the idle loop.
    const gesture = Object.hasOwn(gestures, name) ? gestures[name] : playing && back(playing.gesture.fadeOut), left = new Map()
    if (!gesture) return
    // What the last gesture still adds fades out while this one fades in, so she never jumps.
    for (const [bone, { base, ours }] of kept) left.set(bone, ours.clone().multiply(base.clone().invert()))
    // A motion shorter than its fades holds its last pose, so there is time for both.
    const length = Math.max(gesture.motion?.duration || HOLD_SECONDS, gesture.fadeIn + gesture.fadeOut)
    playing = { gesture, left, leftFaces: new Map(shown), seconds: 0, seen: now(), length, bones: new Set([...kept.keys(), ...Object.keys(gesture.motion?.bones ?? {})]) }
  }

  function setFace(name, value) {
    if (!model.expressionManager?.getExpression(name)) return
    model.expressionManager.setValue(name, value)
    shown.set(name, value)
  }

  function rest() {
    playing = undefined
    if (model) {
      for (const [bone, { base, ours }] of kept) if (node(bone)?.quaternion.equals(ours)) node(bone).quaternion.copy(base)
      for (const name of shown.keys()) setFace(name, 0)
    }
    kept.clear()
    shown.clear()
  }

  function step(vrm, delta) {
    if (vrm !== model) {
      // Another model starts afresh. A feeling that came before the first frame still plays.
      if (model) playing = undefined
      model = vrm
      kept.clear()
      shown.clear()
    }
    if (!playing) return
    // AIRI stops drawing while it is minimized. What was due then is over.
    if (now() - playing.seen > PAUSE) return rest()
    playing.seen = now()
    const { gesture, left, leftFaces, length } = playing, seconds = playing.seconds += delta
    if (seconds >= length) return rest()
    const into = fade(seconds, gesture.fadeIn), weight = Math.min(1, gesture.strength) * into * fade(length - seconds, gesture.fadeOut)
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
    for (const name of new Set([...leftFaces.keys(), ...Object.keys(gesture.face)])) setFace(name, (leftFaces.get(name) ?? 0) * (1 - into) + (gesture.face[name] ?? 0) * weight)
  }

  function stop() {
    clearInterval(timer)
    unsubscribe?.()
    stage?.setVrmFrameHook(undefined)
    stage = unsubscribe = undefined
    try { rest() }
    catch { /* The model is gone or not what it was. There is nothing to give back. */ }
  }

  // A fault here must not stop AIRI's own drawing.
  const guarded = work => (...input) => {
    try { work(...input) }
    catch (error) { stop(); log(`gestures are off: ${error.message}`) }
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

  const frame = guarded(step), timer = setInterval(guarded(look), LOOK_EVERY)
  return { play: guarded(play), stop }
})
