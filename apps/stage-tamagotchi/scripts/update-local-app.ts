import { execFileSync, execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { env, exit, platform } from 'node:process'

import { cac } from 'cac'

import packageJSON from '../package.json' with { type: 'json' }

const PACKAGE_ROOT = resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

/**
 * Moves a finished build to `<appDir>/current` and keeps the build that was there in `<appDir>/previous`.
 *
 * Also copies the user data to `<appDir>/previous-data`. A new build can change how the data is stored, so the old build
 * needs the data from before the swap. AIRI must be closed.
 *
 * If the build cannot move into place, the old build goes back to `current`, so the app directory always has a build
 * that starts.
 */
export async function swapBuild(options: { built: string, appDir: string, userData: string }) {
  const current = join(options.appDir, 'current')
  const previous = join(options.appDir, 'previous')
  const previousData = join(options.appDir, 'previous-data')
  const newData = join(options.appDir, 'previous-data.new')
  if (!existsSync(options.built))
    throw new Error(`No build in ${options.built}.`)

  await mkdir(options.appDir, { recursive: true })

  // The last copy stays until the swap is done, so it always matches the build in `previous`.
  const hasData = existsSync(options.userData)
  await rm(newData, { recursive: true, force: true })
  if (hasData)
    await cp(options.userData, newData, { recursive: true, preserveTimestamps: true })

  const replaces = existsSync(current)
  if (replaces) {
    await rm(previous, { recursive: true, force: true })
    await rename(current, previous)
  }

  try {
    await rename(options.built, current)
  }
  catch (error) {
    if (replaces)
      await rename(previous, current)

    throw error
  }

  if (hasData) {
    await rm(previousData, { recursive: true, force: true })
    await rename(newData, previousData)
  }
}

/**
 * Copies the extensions of the repository over the copies that AIRI made when the user imported them.
 *
 * Extensions that the user did not import stay out. `instance.json` holds the settings of the user, so the copy in
 * the data directory always stays.
 *
 * @returns The names of the updated extensions.
 */
export async function updateExtensions(options: { pluginsDir: string, installedDir: string }) {
  const updated: string[] = []
  for (const name of await readdir(options.pluginsDir)) {
    const source = join(options.pluginsDir, name, 'extension')
    const installed = join(options.installedDir, name)
    if (!existsSync(join(source, 'extension.airi.json')) || !existsSync(installed))
      continue

    await cp(source, installed, { recursive: true, filter: path => basename(path) !== 'instance.json' })
    updated.push(name)
  }

  return updated
}

function build(options: { worktree: string, commit: string }) {
  if (!existsSync(options.worktree))
    git(PACKAGE_ROOT, 'worktree', 'add', '--detach', options.worktree, options.commit)

  const changes = git(options.worktree, 'status', '--porcelain')
  if (changes)
    throw new Error(`${options.worktree} has changes that are not in a commit:\n${changes}`)

  git(options.worktree, 'checkout', '--detach', options.commit)

  // pnpm sets NODE_PATH to the dependencies of this checkout. The build must use only those of the worktree.
  const { NODE_PATH: _, ...inherited } = env
  const buildEnv = { ...inherited, AIRI_DISABLE_UPDATES: '1' }
  execSync('pnpm install --frozen-lockfile', { cwd: options.worktree, env: buildEnv, stdio: 'inherit' })
  execSync(`pnpm -F ${packageJSON.name} run build:unpack`, { cwd: options.worktree, env: buildEnv, stdio: 'inherit' })
}

/**
 * Builds a commit in its own worktree and replaces the local app with the build. `README.fork.md` tells how to use it.
 *
 * Call stack:
 *
 * main
 *   -> {@link build}
 *   -> {@link swapBuild}
 *   -> {@link updateExtensions}
 */
async function main() {
  if (platform !== 'win32')
    throw new Error('update-local-app supports only Windows.')

  // The common Git directory is the same in each worktree, so the paths do not depend on where the command runs.
  const repository = dirname(git(PACKAGE_ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'))

  const cli = cac('update-local-app')
  cli.option('--ref <ref>', 'The commit or the branch to build.', { default: 'HEAD' })
  cli.option('--app-dir <dir>', 'The directory that gets the build.', { default: `${repository}-app` })
  cli.option('--no-build', 'Use the build that the worktree already has.')
  cli.help()
  const { options } = cli.parse()
  if (options.help)
    return

  const worktree = join(repository, '.worktrees', 'build')
  const appDir = resolve(String(options.appDir))
  const userData = env.APP_USER_DATA_PATH?.trim() || join(env.APPDATA!, packageJSON.build.appId)

  if (options.build) {
    const commit = git(PACKAGE_ROOT, 'rev-parse', '--verify', `${options.ref}^{commit}`)
    console.info(`Building ${git(PACKAGE_ROOT, 'log', '-1', '--format=%h %s', commit)}`)
    build({ worktree, commit })
  }

  // Chromium holds this file while an app uses the data directory, and Windows deletes it when that app stops.
  if (existsSync(join(userData, 'lockfile')))
    throw new Error('AIRI is open. Close it, then run this command again with --no-build.')

  await swapBuild({ built: join(worktree, 'apps', 'stage-tamagotchi', 'dist', 'win-unpacked'), appDir, userData })
  const extensions = await updateExtensions({
    pluginsDir: join(worktree, 'plugins'),
    installedDir: join(userData, 'extensions', 'v1'),
  })

  console.info(`AIRI is in ${join(appDir, 'current')}.`)
  console.info(`The data from before the update is in ${join(appDir, 'previous-data')}.`)
  console.info(`Updated extensions: ${extensions.join(', ') || 'none'}.`)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error)
    exit(1)
  })
}
