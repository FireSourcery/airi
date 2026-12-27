// The effects that an ability's cues draw. It runs in AIRI's own page, so it is one self-contained function that takes
// the three.js classes it needs: T is { Object3D, Mesh, SkinnedMesh, Bone, Skeleton, BufferGeometry, BufferAttribute,
// ShaderMaterial, Texture }. Each maker takes a cue and returns { object, update(seconds), dispose() }: the object
// carries the cue's offset and size and is hung on a bone by the caller, and seconds are the cast's clock.
(function effects(T) {
  // T has classes only, so these are three.js' own numbers for blending, sides and wrapping.
  const NORMAL = 1, CUSTOM = 5, ZERO = 200, ONE = 201, SOURCE_ALPHA = 204, BOTH_SIDES = 2, REPEAT = 1000
  // What covers blends in as usual. What adds light adds to the color alone and leaves the alpha as it is: the stage
  // is a see-through window, and alpha raised there would lay a grey veil over a light desktop.
  const COVERS = { blending: NORMAL }, ADDS = { blending: CUSTOM, blendSrc: SOURCE_ALPHA, blendDst: ONE, blendSrcAlpha: ZERO, blendDstAlpha: ONE }
  // What is solid is drawn as her own body is: nothing shows through it, and it hides what is behind it.
  const SOLID = { blending: NORMAL, transparent: false, depthWrite: true }, COLOR = 'srgb'
  const FIRE = ['#8a0f14', '#ff6a1a', '#fff1c9']

  const clamp = x => Math.min(1, Math.max(0, x))
  // A cue's numbers come from a file a person wrote. A number that is missing or is not one takes its usual value:
  // an effect must never throw in AIRI's frame, nor hand three.js something it cannot draw.
  const number = (value, usual, least = -Infinity) => Number.isFinite(value) && value >= least ? value : usual
  const several = (value, usual) => usual.map((one, i) => Number.isFinite(value?.[i]) ? value[i] : one)
  /** A hex color as linear red, green and blue, which is what a shader counts in. */
  const color = (hex, usual) => [1, 3, 5].map((i) => {
    const c = Number.parseInt((typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex : usual).slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const material = (vertexShader, fragmentShader, uniforms, more) => new T.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, side: BOTH_SIDES, ...more })
  const numbers = (Kind, list, width) => new T.BufferAttribute(new Kind(list), width)
  function placed(object, { offset }, size = 1) {
    object.position.set(...several(offset, [0, 0, 0]))
    object.scale.setScalar(size)
    return object
  }
  /** Where a moment falls among a track's keys: the key before, the key after, and how far between them. */
  function between(times, seconds) {
    let next = times.findIndex(time => time > seconds)
    if (next < 0) next = times.length
    const i = Math.max(0, next - 1)
    return next > 0 && next < times.length ? [i, next, (seconds - times[i]) / (times[next] - times[i])] : [i, i, 0]
  }

  const FLAME_VERTEX = `
    #include <common>
    #include <skinning_pars_vertex>
    varying vec2 vUv;
    varying vec2 vPlace;
    void main() {
      vUv = uv;
      vPlace = position.xy;
      #include <skinbase_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      #include <project_vertex>
    }`
  // The shape's red is heat, from the edge to the core, and its alpha is how much of the wing is there.
  const FLAME_FRAGMENT = `
    uniform sampler2D shape;
    uniform sampler2D noise;
    uniform vec3 edge;
    uniform vec3 mid;
    uniform vec3 core;
    uniform vec2 scroll;
    uniform float time;
    uniform float fade;
    uniform float opacity;
    varying vec2 vUv;
    void main() {
      vec4 form = texture2D(shape, vUv);
      // Two layers of noise that drift apart make the flame lick without repeating.
      float lick = texture2D(noise, vUv * vec2(2.0, 1.0) - scroll * time).r * texture2D(noise, vUv * vec2(3.1, 1.7) - scroll * time * 1.6 + 0.37).r * 2.0;
      float heat = clamp(form.r * (0.45 + lick), 0.0, 1.0);
      vec3 lit = heat < 0.5 ? mix(edge, mid, heat * 2.0) : mix(mid, core, heat * 2.0 - 1.0);
      // As it fades, the noise eats the wing away, the coolest parts first.
      float gone = (1.0 - fade) * 1.2;
      float left = smoothstep(gone - 0.2, gone, lick * 0.5 + heat * 0.5);
      // The hottest parts are solid. The coolest are as solid as the cue says, so a dark wing still shows over a light ground.
      gl_FragColor = vec4(lit, form.a * clamp(opacity + heat, 0.0, 1.0) * left);
      #include <colorspace_fragment>
    }`

  // A painted model: its picture is its true color. It still burns, with a flicker over its painting.
  const SOLID_FRAGMENT = `
    uniform sampler2D paint;
    uniform sampler2D noise;
    uniform vec3 core;
    uniform vec2 scroll;
    uniform float time;
    uniform float fade;
    varying vec2 vUv;
    varying vec2 vPlace;
    void main() {
      // The flicker lies over the wing by where a point is on it, not by its place in the picture: a painted model's
      // picture is cut into many small islands.
      float lick = texture2D(noise, vPlace * 1.3 - scroll * time).r * texture2D(noise, vPlace * 2.1 - scroll * time * 1.6 + 0.37).r * 2.0;
      // It has no alpha to fade with. As it fades, the noise leaves more and more of it out, and what goes next glows.
      float left = lick * 0.6 + 0.2 - (1.0 - fade) * 1.25;
      if (left < 0.0) discard;
      vec3 lit = texture2D(paint, vUv).rgb * (0.8 + 0.4 * lick);
      gl_FragColor = vec4(mix(lit, core, (1.0 - smoothstep(0.0, 0.06, left)) * step(fade, 0.999)), 1.0);
      #include <colorspace_fragment>
    }`

  /** A wing asset: its meshes on its skeleton, playing the clip of the moment, with a flame scrolling over it. */
  function wings(cue, asset, textures) {
    const size = number(cue.size, 1), opacity = number(cue.opacity, 0.35, 0), scroll = several(cue.scroll, [0, 0.5]), layers = cue.layers ?? {}
    const clips = (Array.isArray(cue.clips) ? cue.clips : []).filter(clip => Number.isFinite(clip?.from) && clip.to > clip.from)
    const fade = Number.isFinite(cue.fade?.from) && cue.fade.to > cue.fade.from ? cue.fade : undefined
    // Three colors, from the edge to the core. One that is missing is the fire's own.
    const object = new T.Object3D(), [edge, mid, core] = FIRE.map((usual, i) => color(Array.isArray(cue.colors) ? cue.colors[i] : undefined, usual))
    const bones = asset.bones.map(({ name, position, rotation, scale }) => {
      const bone = new T.Bone()
      bone.name = name
      bone.position.fromArray(position)
      bone.quaternion.fromArray(rotation)
      bone.scale.fromArray(scale)
      return bone
    })
    asset.bones.forEach(({ parent }, i) => (parent === null ? object : bones[asset.bones.findIndex(({ name }) => name === parent)]).add(bones[i]))
    // The skeleton is bound while everything stands at the origin. The offset and the size come after.
    object.updateMatrixWorld(true)
    const skeleton = new T.Skeleton(bones)
    const meshes = asset.meshes.map(({ material: name, positions, uvs, indices, joints, weights }) => {
      const corners = positions.length / 3, geometry = new T.BufferGeometry(), { shape, noise } = asset.materials[name] ?? {}
      geometry.setAttribute('position', numbers(Float32Array, positions, 3))
      geometry.setAttribute('uv', numbers(Float32Array, uvs ?? corners * 2, 2))
      if (joints) {
        geometry.setAttribute('skinIndex', numbers(Uint16Array, joints, 4))
        geometry.setAttribute('skinWeight', numbers(Float32Array, weights, 4))
      }
      geometry.setIndex(numbers(corners > 65535 ? Uint32Array : Uint16Array, indices, 1))
      if (textures[noise]) textures[noise].wrapS = textures[noise].wrapT = REPEAT
      const adds = layers[name] === 'add', solid = layers[name] === 'solid', shared = { noise: { value: textures[noise] }, core: { value: core }, scroll: { value: scroll }, time: { value: 0 }, fade: { value: 1 } }
      // A solid layer's picture is color, and is read as color. Any other layer's is heat and coverage: plain numbers.
      if (solid && textures[shape] && textures[shape].colorSpace !== COLOR) {
        textures[shape].colorSpace = COLOR
        textures[shape].needsUpdate = true
      }
      const uniforms = solid ? { ...shared, paint: { value: textures[shape] } } : { ...shared, shape: { value: textures[shape] }, edge: { value: edge }, mid: { value: mid }, opacity: { value: opacity } }
      const mesh = new (joints ? T.SkinnedMesh : T.Mesh)(geometry, material(FLAME_VERTEX, solid ? SOLID_FRAGMENT : FLAME_FRAGMENT, uniforms, solid ? SOLID : adds ? ADDS : COVERS))
      // A layer that adds light is drawn over the one that covers. A wing is never culled: its bones move it.
      mesh.renderOrder = adds ? 1 : 0
      mesh.frustumCulled = false
      mesh.visible = Boolean(textures[shape] && textures[noise])
      object.add(mesh)
      if (joints) mesh.bind(skeleton)
      return mesh
    })
    placed(object, cue, size)

    function update(seconds) {
      // The clip of the moment is the last one that has begun. Before the first, the wing waits in its first pose.
      const now = clips.findLast(({ from }) => seconds >= from) ?? clips[0], clip = asset.clips[now?.clip]
      const turns = now ? clamp((seconds - now.from) / (now.to - now.from)) * (now.times ?? 1) : 0, part = turns - Math.floor(turns)
      const at = (turns > 0 && part === 0 ? 1 : part) * (clip?.duration ?? 0)
      asset.bones.forEach((rest, i) => {
        const tracks = clip?.bones[rest.name] ?? {}, bone = bones[i]
        for (const key of ['position', 'scale']) {
          if (!tracks[key]) { bone[key].fromArray(rest[key]); continue }
          const [a, b, t] = between(tracks[key].times, at), { values } = tracks[key]
          bone[key].set(...[0, 1, 2].map(k => values[a * 3 + k] + (values[b * 3 + k] - values[a * 3 + k]) * t))
        }
        if (!tracks.rotation) { bone.quaternion.fromArray(rest.rotation); return }
        const [a, b, t] = between(tracks.rotation.times, at)
        bone.quaternion.fromArray(tracks.rotation.values, a * 4).slerp(bone.quaternion.clone().fromArray(tracks.rotation.values, b * 4), t)
      })
      for (const { material: { uniforms } } of meshes) {
        uniforms.time.value = seconds
        uniforms.fade.value = fade ? 1 - clamp((seconds - fade.from) / (fade.to - fade.from)) : 1
      }
    }
    function dispose() {
      for (const mesh of meshes) { mesh.geometry.dispose(); mesh.material.dispose() }
      skeleton.dispose()
    }
    return { object, update, dispose }
  }

  // A square that always faces the camera. An age below 0 hides it, and it shrinks as it ages.
  const SPRITE_VERTEX = `
    attribute vec2 corner;
    attribute float age;
    uniform float size;
    varying vec2 vCorner;
    varying float vAge;
    void main() {
      vCorner = corner;
      vAge = age;
      vec4 at = modelViewMatrix * vec4(position, 1.0);
      at.xy += corner * (age < 0.0 ? 0.0 : size * 0.5 * (1.0 - 0.5 * age));
      gl_Position = projectionMatrix * at;
    }`
  const EMBER_FRAGMENT = `
    uniform vec3 cool;
    uniform vec3 hot;
    varying vec2 vCorner;
    varying float vAge;
    void main() {
      float round = 1.0 - smoothstep(0.3, 1.0, length(vCorner));
      gl_FragColor = vec4(mix(hot, cool, vAge), round * (1.0 - vAge * vAge));
      #include <colorspace_fragment>
    }`
  const GLOW_FRAGMENT = `
    uniform vec3 tint;
    uniform float strength;
    varying vec2 vCorner;
    void main() {
      float soft = max(0.0, 1.0 - length(vCorner));
      gl_FragColor = vec4(tint, soft * soft * strength);
      #include <colorspace_fragment>
    }`

  /** So many squares in one mesh, each with four corners that share a place and an age. */
  function squares(count, fragmentShader, uniforms, more) {
    const geometry = new T.BufferGeometry(), each = Array.from({ length: count })
    geometry.setAttribute('position', numbers(Float32Array, count * 12, 3))
    geometry.setAttribute('age', numbers(Float32Array, count * 4, 1))
    geometry.setAttribute('corner', numbers(Float32Array, each.flatMap(() => [-1, -1, 1, -1, -1, 1, 1, 1]), 2))
    geometry.setIndex(numbers(count * 4 > 65535 ? Uint32Array : Uint16Array, each.flatMap((_, i) => [0, 1, 2, 2, 1, 3].map(corner => i * 4 + corner)), 1))
    const mesh = new T.Mesh(geometry, material(SPRITE_VERTEX, fragmentShader, uniforms, more))
    mesh.frustumCulled = false
    return mesh
  }
  const freed = mesh => () => { mesh.geometry.dispose(); mesh.material.dispose() }

  /** A random number from 0 to 1 that a seed fixes: mulberry32. */
  function seeded(seed) {
    let a = seed >>> 0
    return () => {
      a = a + 0x6D2B79F5 | 0
      let t = Math.imul(a ^ a >>> 15, 1 | a)
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
      return ((t ^ t >>> 14) >>> 0) / 4294967296
    }
  }

  /** Embers, born one after another inside a box. An ember's place follows from its age alone, so nothing is kept between frames. */
  function embers(cue) {
    const from = number(cue.from, 0), to = number(cue.to, from), count = Math.floor(number(cue.count, 40, 0)), size = number(cue.size, 0.012, 0), life = number(cue.life, 1, 1e-3), pull = number(cue.pull, 0)
    const spread = several(cue.spread, [0.5, 0.5, 0.5]), drift = several(cue.drift, [0, 0, 0]), colors = Array.isArray(cue.colors) ? cue.colors : []
    const random = seeded(number(cue.seed, 1)), mesh = squares(count, EMBER_FRAGMENT, { size: { value: size }, cool: { value: color(colors[0], FIRE[1]) }, hot: { value: color(colors.at(-1), FIRE[2]) } }, COVERS)
    const born = Array.from({ length: count }, (_, i) => ({ at: from + Math.max(0, to - life - from) * (count > 1 ? i / (count - 1) : 0), place: spread.map(side => (random() - 0.5) * side), speed: 0.6 + 0.8 * random() }))
    const places = mesh.geometry.getAttribute('position'), ages = mesh.geometry.getAttribute('age'), object = placed(new T.Object3D(), cue)
    object.add(mesh)
    function update(seconds) {
      born.forEach(({ at, place, speed }, i) => {
        const age = seconds - at, alive = seconds >= from && seconds < to && age >= 0 && age < life
        const now = place.map((x, k) => x * Math.exp(-pull * Math.max(0, age)) + drift[k] * Math.max(0, age) * speed)
        for (let corner = 0; corner < 4; corner++) {
          places.array.set(now, (i * 4 + corner) * 3)
          ages.array[i * 4 + corner] = alive ? age / life : -1
        }
      })
      places.needsUpdate = ages.needsUpdate = true
    }
    update(from - 1)
    return { object, update, dispose: freed(mesh) }
  }

  /** A soft round light, such as in an eye. It shows through what is in front of it, as a glow from inside does. */
  function glow(cue) {
    const from = number(cue.from, 0), to = number(cue.to, from), size = number(cue.size, 0.05, 0), strength = number(cue.strength, 1, 0), ease = number(cue.ease, 0.3, 0)
    const mesh = squares(1, GLOW_FRAGMENT, { size: { value: size }, tint: { value: color(cue.color, '#ff8a2a') }, strength: { value: 0 } }, { ...ADDS, depthTest: false }), object = placed(new T.Object3D(), cue)
    object.add(mesh)
    const update = (seconds) => { mesh.material.uniforms.strength.value = strength * clamp(Math.min(seconds - from, to - seconds) / Math.max(ease, 1e-6)) }
    return { object, update, dispose: freed(mesh) }
  }

  return { wings, embers, glow }
})
