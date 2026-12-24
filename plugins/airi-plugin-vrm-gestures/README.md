# airi-plugin-vrm-gestures

An extension for the [AIRI](https://github.com/moeru-ai/airi) desktop app that gives a VRM character gestures: when AIRI shows a feeling, the character plays the motion of that name over the idle loop. AIRI 0.16 plays only its idle loop on a VRM.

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
- **Only turns are played.** Movement of the hips, faces and gaze in a file are left out.

### Motions from Code

`tools/bake.mjs` turns poses written as code into motions that fit one model's proportions:

```
node tools/bake.mjs --vrm MODEL.vrm --poses POSES.mjs --three three.module.js --over idle_loop.vrma --out FOLDER
```

- `--poses` exports `{ [feeling]: { seconds, pose(rig, s) } }`. `rig` has `torso`, `head`, `shoulders`, `reach`, `hand`, `curl` and `turn`.
- `--over` is the idle loop the poses start from. AIRI's is `packages/stage-ui-three/src/assets/vrm/animations/idle_loop.vrma` in its source.

## When a Gesture Is Missing

Look into `logs/airi-vrm-gestures.log` in AIRI's data folder (`%APPDATA%\ai.moeru.airi` on Windows). It starts afresh with AIRI.

| Line | Meaning |
|---|---|
| `gestures for …` | The feelings that have a gesture |
| `… could not be read`, `… must be …` | A motion or a setting that is left out |
| `ready on AIRI's stage` | A VRM is on the stage, and its feelings arrive |
| `not ready after 2 minutes …` | No VRM on the stage yet, or an AIRI update renamed something this extension uses |
| `gestures are off: …` | A fault stopped them, until AIRI restarts |

A motion is only missed when the settings name it with `file`. Without that, a feeling simply has no gesture.

## Limits

- **It uses an unofficial way in.** AIRI's extension kit can't reach the model, so the extension adds a script to AIRI's page. It uses `setVrmFrameHook` on the stage and the `llm-streaming-control` store. Built for 0.16.2, and 0.17.0 still has both. An update that renames either turns the gestures off. AIRI itself keeps working.
- **It reads the feelings, not the chat,** and sends nothing out.
- **The motions reach every VRM character in AIRI,** not only the one the folder is for.
- **A gesture is always played in full,** however strongly AIRI rates the feeling. Its face does follow that rating.
- **Touching the character plays no gesture.** AIRI shows a face for it without the signal this extension listens to.

## Test

```
pnpm -F @proj-airi/airi-plugin-vrm-gestures test:run
```
