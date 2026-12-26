# Fork Notes

Notes for work that stays in this fork. For AIRI itself, see [README.md](README.md).

## Local Windows Build

```sh
pnpm -F @proj-airi/stage-tamagotchi update-local-app
```

This command builds the current commit into the app directory, without an installer. To start AIRI, open `current/airi.exe` there.

| Task | Steps |
| --- | --- |
| Update AIRI | Commit your changes, close AIRI, then run the command |
| Finish an update that stopped because AIRI was open | Close AIRI, then run the command with `--no-build` |
| Go back to the last build | Close AIRI, then exchange the `current` and `previous` directories |
| Build a different commit or branch | Add `--ref <ref>` |
| Use a different app directory | Add `--app-dir <dir>`. The default is next to the repository and has its name with `-app` at the end |

### What the Command Does

1. It checks out the commit in the worktree `.worktrees/build`. Uncommitted changes are not in the build.
2. It installs the dependencies and builds the app there, with updates off. An official update cannot replace your code.
3. It moves the build to `current` in the app directory, and keeps the last build in `previous`.
4. It updates the extensions from `plugins/` that AIRI already has. It keeps each `instance.json`.

Steps 3 and 4 need AIRI closed. If AIRI is open, the command keeps the build and stops before step 3.

The build uses the same data directory as an installed AIRI, so both have the same chats and settings.
