# airi-plugin-vrm-gestures

An extension for the [AIRI](https://github.com/moeru-ai/airi) desktop app that gives a VRM character gestures and abilities. When AIRI shows a feeling, the character plays the motion of that name over the idle loop. An ability is a longer show of motion and effects, such as wings of flame, that the character casts herself through a chat tool. AIRI plays only its idle loop on a VRM.

| Feeling | Named in AIRI |
|---|---|
| Any with a motion | `happy`, `sad`, `angry`, `surprised`, `think`, `question`, `curious`, `awkward`, `neutral` |

## Install

1. Put the character's motions into one folder, each named after its feeling, such as `happy.vrma`.
2. Copy [airi-vrm-gestures.example.json](airi-vrm-gestures.example.json) into the character's folder as `airi-vrm-gestures.json`, and fill it in ([Configuration](#configuration)).
3. Copy [extension/instance.example.json](extension/instance.example.json) to `extension/instance.json`, and set `config` to that file's absolute path. Git ignores it.
4. In AIRI, open Settings → System → Developer → **Plugin Host Debug**, choose **Import Folder**, and pick `extension/`.
5. Choose **Enable and Load**.

AIRI copies the folder on import, to `extensions/v1/airi-plugin-vrm-gestures/` in its data folder. To update it, quit AIRI, copy `extension/` over that folder, and start AIRI.

## Configuration

`airi-vrm-gestures.json`, in the character's folder. Changes to it and to the motions apply when AIRI restarts.

| Key | Meaning | Default |
|---|---|---|
| `motions` | The folder of `.vrma` files. A relative path starts at the config file's folder | `motions` |
| `strength` | How far a gesture leaves the idle loop, from 0 to 1 | 1 |
| `fadeIn`, `fadeOut` | Seconds to go into a gesture and back out | 0.4, 0.6 |
| `feelings` | Settings for single feelings, by name | |
| `abilities` | The folder of abilities ([Abilities](#abilities)). A relative path starts at the config file's folder | none |
| `castNote` | A note for the character on when to cast, added to her instructions | none |

Under `feelings`, a feeling can have its own `strength`, `fadeIn` and `fadeOut`, and:

| Key | Meaning | Default |
|---|---|---|
| `file` | Its motion | the feeling's name and `.vrma` |
| `face` | Expressions of the VRM to show with it, and how strongly, such as `{ "awkward": 0.7 }`. For feelings whose face AIRI doesn't show | none |

## Motions

`.vrma` is [VRM Animation](https://github.com/vrm-c/vrm-specification), the VRM standard's motion format, so motions from other tools work too.

- **The trunk, neck, head and shoulders add to the idle loop.** The character keeps breathing. Arms, hands and legs leave it for the motion.
- **A new feeling starts from the pose of the moment.** Nothing jumps. A motion shorter than its fades holds its last pose.
- **A gesture that was due while AIRI was minimized is dropped.**
- **Turns and hip movement are played.** Hip movement is added to where the idle loop has the hips, scaled to the model's size. Faces and gaze in a file are left out.

### Motions from Code

`tools/bake.mjs` turns poses written as code into motions that fit one model's proportions:

```
node tools/bake.mjs --vrm MODEL.vrm --poses POSES.mjs --three three.module.js --over idle_loop.vrma --out FOLDER
```

- `--poses` exports `{ [feeling]: { seconds, pose(rig, s) } }`. `rig` has `torso`, `head`, `shoulders`, `reach`, `hand`, `curl` and `turn`, and for the lower body `raise`, which moves the hips, and `plant`, which puts a foot on a point.
- `--over` is the idle loop the poses start from. AIRI's is `packages/stage-ui-three/src/assets/vrm/animations/idle_loop.vrma` in its source.

### Assets from Blender

`tools/build_asset.py` builds an ability's asset, such as a pair of wings, from a shape written as a Blender script:

```
blender -b --factory-startup --python-exit-code 1 -P tools/build_asset.py -- --shape SHAPE.py --out ASSET.glb --set KEY=VALUE
```

- `--shape` defines `build(options)`, which fills the empty scene with `bpy`. `options` holds the `--set` pairs, as text.
- **Axes:** in Blender she faces -Y, with X to her left and Z up. The file is written with Y up, as glTF has it.
- **Size:** true meters. Every transform is applied, so the bones and the corners carry it all.
- **Clips:** each action becomes a clip of its name. The scene runs at 30 frames a second, and a clip starts at frame 0.
- **Materials:** a material's base color image is its *shape*, and its emission image is its *noise*.
- It prints what it wrote: meshes, bones, each clip with its seconds, and the size. Needs Blender 5.

## Abilities

An ability is a folder named after it, inside the `abilities` folder:

| File | Holds |
|---|---|
| `ability.json` | What the ability shows, how long it is, and its cues |
| `motion.vrma` | Its body motion, which may move the hips |
| An asset, such as `wings.glb` | What a cue draws: a glTF file with meshes, bones, clips and pictures |

The character casts one with the chat tool `cast_ability`, which lists each ability with what it shows. The folder's name is the ability's name, and she may write it loosely: `Ember Wings` casts `ember_wings`.

A path in an ability file starts at the ability's own folder. It may lead to another folder, so several abilities can share one motion or one asset: `"motion": "../flame_wings/motion.vrma"`.

| When | What happens |
|---|---|
| A feeling arrives during a cast | Its face shows. Its gesture is skipped |
| A cast starts during a gesture | The cast takes over from the pose of the moment and keeps the face that is showing |
| A second cast during a cast | Refused: `already casting` |
| The model changes, or AIRI is minimized | The cast is dropped, and its effects are removed |

### The Ability File

It is plain data with no term of AIRI or three.js in it: lengths in meters, times in seconds from the cast's start, colors as hex, bones by their VRM names, and x to her left, y up, z forward.

| Key | Meaning | Default |
|---|---|---|
| `shows` | One line saying what the ability shows. The character reads it | required |
| `seconds` | How long a cast lasts | required |
| `fadeIn`, `fadeOut` | Seconds to go into the motion and back to the idle loop | 0.4, 0.6 |
| `motion` | The motion file | `motion.vrma` |
| `phases` | `[{ name, from, to }]`: the cast's parts, from 0 to `seconds` with no gap. For people and other players; this one checks them and plays without them | required |
| `cues` | The effects, each with its time | none |

### Cues

Every cue has a `kind`, a time `from` and `to`, the `bone` it hangs on, and an `offset` from that bone. A number that is missing, or is not a number, takes its usual value. An effect that still fails is left out and named in the log, and the cast plays on. A cue for `upperChest` moves to the chest on a model without that bone. Any other missing bone leaves the cue out.

| Kind | Draws | Its numbers |
|---|---|---|
| `wings` | An asset, with a flame scrolling over it | `asset`, the file. `size`, a scale. `layers`, such as `{ "core": "cover", "edge": "add" }`: whether a material covers what is behind it, adds light to it, or is `solid`. A solid layer is a painted model: its base color picture is its true color, it is drawn with depth as the character's body is, and nothing shows through it. `colors`, three, from the edge to the core. `scroll`, how far the flame moves a second along u and v. `clips`, `[{ clip, from, to, times }]`: the last one that has begun plays, `times` times over, and holds its end. `fade`, `{ from, to }`: the wing breaks up over that time. `opacity`, from 0 to 1: how solid the wing's coolest parts are, 0.35 unless set; its hottest parts are always solid |
| `embers` | Sparks, born one after another | `count`. `size` and `life` of one. `spread`, the box they are born in. `drift`, their speed. `pull`, how fast they are drawn to the bone. `colors`, from cooled to newborn. `seed` |
| `glow` | A soft round light, such as in an eye | `size`, `color`, `strength` from 0 to 1, and `ease`, the seconds it takes to come and go |

An asset's meshes and its armature have no transform of their own. A material's base color picture is the wing's *shape*: red is heat, from the edge to the core, and alpha is how much of the wing is there. Its emission picture is the *noise* that the flame scrolls. [Assets from Blender](#assets-from-blender) builds such a file.

## When a Gesture Is Missing

Look into `logs/airi-vrm-gestures.log` in AIRI's data folder (`%APPDATA%\ai.moeru.airi` on Windows). It starts afresh with AIRI.

| Line | Meaning |
|---|---|
| `gestures for …` | The feelings that have a gesture |
| `abilities: …` | The abilities she can cast |
| `… could not be read`, `… must be …` | A motion or a setting that is left out |
| `ready on AIRI's stage` | A VRM is on the stage, and its feelings arrive |
| `not ready after 2 minutes …` | No VRM on the stage yet, or an AIRI update renamed something this extension uses |
| `gestures are off: …` | A fault stopped gestures and abilities, until AIRI restarts |
| `abilities are off: …` | AIRI's tool kit did not take the tool. The gestures go on |
| `abilities play without fire: …` | An update of AIRI changed its three.js. A cast still plays its motion |
| `a cue is left out: …`, `… could not be shown` | An effect that this model or this asset cannot have |

A motion is only missed when the settings name it with `file`. Without that, a feeling simply has no gesture.

## Limits

- **It uses an unofficial way in.** AIRI's extension kit can't reach the model, so the extension adds a script to AIRI's page. It uses `setVrmFrameHook` on the stage and the `llm-streaming-control` store. Built for 0.16.2; 0.17.1 still has both. An update that renames either turns the gestures off. AIRI itself keeps working.
- **Effects are built from AIRI's own three.js,** whose classes the extension finds in the character's scene. They need a skinned mesh, a shader material and a texture somewhere in that scene, which a VRM with MToon materials has. Without them, or after an update of AIRI that changes three.js, a cast plays its motion without its effects.
- **The cast tool uses AIRI's tool kit,** the official way, and asks for that permission.
- **It reads the feelings, not the chat,** and sends nothing out.
- **The motions and abilities reach every VRM character in AIRI,** not only the one the folder is for.
- **A gesture is always played in full,** however strongly AIRI rates the feeling. Its face does follow that rating.
- **Touching the character plays no gesture.** AIRI shows a face for it without the signal this extension listens to.

## Test

```
pnpm -F @proj-airi/airi-plugin-vrm-gestures test:run
```
