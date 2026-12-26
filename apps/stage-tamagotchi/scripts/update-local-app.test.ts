import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { swapBuild, updateExtensions } from './update-local-app'

let root: string

async function put(path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}

const read = (path: string) => readFile(join(root, path), 'utf8')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'airi-update-local-app-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('swapBuild', () => {
  const swap = () => swapBuild({ built: join(root, 'built'), appDir: join(root, 'app'), userData: join(root, 'data') })

  it('keeps only the last build beside the new one', async () => {
    for (const version of ['1', '2', '3']) {
      await put('built/airi.exe', version)
      await swap()
    }

    expect(await read('app/current/airi.exe')).toBe('3')
    expect(await read('app/previous/airi.exe')).toBe('2')
    expect(await readdir(root)).toEqual(['app'])
  })

  it('keeps the data from before the last swap', async () => {
    for (const version of ['1', '2']) {
      await put('built/airi.exe', version)
      await put(`data/chats/${version}`, version)
      await swap()
    }
    await put('data/chats/3', '3')

    expect(await readdir(join(root, 'app/previous-data/chats'))).toEqual(['1', '2'])
    expect(await readdir(join(root, 'data/chats'))).toEqual(['1', '2', '3'])
    expect(await readdir(join(root, 'app'))).toEqual(['current', 'previous', 'previous-data'])
  })

  it('leaves the app and the last data copy alone when there is no build', async () => {
    await put('app/current/airi.exe', '1')
    await put('app/previous-data/chats/1', 'old')
    await put('data/chats/1', 'new')

    await expect(swap()).rejects.toThrow('No build in')
    expect(await read('app/current/airi.exe')).toBe('1')
    expect(await read('app/previous-data/chats/1')).toBe('old')
  })
})

describe('updateExtensions', () => {
  it('updates imported extensions and keeps their settings', async () => {
    await put('plugins/imported/extension/extension.airi.json', '{}')
    await put('plugins/imported/extension/index.mjs', 'new')
    await put('plugins/imported/extension/instance.json', 'repository')
    await put('plugins/not-imported/extension/extension.airi.json', '{}')
    await put('plugins/no-extension/package.json', '{}')
    await put('installed/imported/index.mjs', 'old')
    await put('installed/imported/instance.json', 'user')

    const updated = await updateExtensions({ pluginsDir: join(root, 'plugins'), installedDir: join(root, 'installed') })

    expect(updated).toEqual(['imported'])
    expect(await read('installed/imported/index.mjs')).toBe('new')
    expect(await read('installed/imported/instance.json')).toBe('user')
    expect(await readdir(join(root, 'installed'))).toEqual(['imported'])
  })
})
