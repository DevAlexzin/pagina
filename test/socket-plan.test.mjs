import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { prepareRuntime } from '../runtime.mjs'
import { dailyDownloads, freeCommandPolicy, socketPlan } from '../socket-plan.mjs'

test('free downloads share a daily budget and retain it when the worker restarts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'princess-quota-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const file = join(dir, 'command-usage.json')
  let date = new Date('2026-06-01T23:55:00Z')
  const now = () => date
  let policy = freeCommandPolicy(file, now)
  assert.equal(policy({ tags: ['game'] }, 'game-math.js'), '')
  assert.match(policy({ premium: true }, 'tools-example.js'), /Premium/)
  assert.match(policy({ tags: ['downloader', 'nsfw'] }, 'nsfw-xvideosdl.js'), /Premium/)
  assert.match(policy({ tags: ['tools'] }, 'tools-ai.js'), /Premium/)
  for (let count = 0; count < dailyDownloads; count++) {
    assert.equal(policy({ tags: ['downloader'] }, 'downloader-ig.js'), '')
  }
  policy = freeCommandPolicy(file, now)
  assert.match(policy({ tags: [] }, 'downloader-fb.js'), /agotó/)
  assert.equal(policy({ tags: ['sticker'] }, 'sticker-sticker.js'), '')
  date = new Date('2026-06-02T00:00:00Z')
  assert.equal(policy({ tags: [] }, 'downloader-fb.js'), '')
})

test('profiles without a plan retain Premium behavior', () => {
  assert.equal(socketPlan({}), 'premium')
  assert.equal(socketPlan({ plan: 'premium' }), 'premium')
  assert.equal(socketPlan({ plan: 'free' }), 'free')
})

if (process.env.PRINCESS_DIR) {
  test('the adapter instruments free sockets, preserves Premium and adds code and QR startup', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'princess-runtime-'))
    t.after(() => rm(dir, { force: true, recursive: true }))
    const source = resolve(process.env.PRINCESS_DIR)
    const profile = { name: 'Test socket', owner: '12025550123' }
    await prepareRuntime(source, join(dir, 'free'), {
      ...profile, plan: 'free', commandStyles: [{ command: 'menu', template: '{respuesta}' }]
    })
    await prepareRuntime(source, join(dir, 'premium'), { ...profile, plan: 'premium' })
    const actual = await readFile(join(dir, 'free', 'handler.js'), 'utf8')
    assert.match(actual, /await panelCommandReply\(this, m, command/)
    assert.ok(actual.indexOf('panelFreeCommand(plugin, name)') < actual.indexOf('() => plugin.call(this, m, extra)'))
    assert.equal(await readFile(join(dir, 'premium', 'handler.js'), 'utf8'), await readFile(join(source, 'handler.js'), 'utf8'))
    for (const plan of ['free', 'premium']) {
      for (const file of ['handler.js', 'starlights.js']) {
        execFileSync(process.execPath, ['--check', join(dir, plan, file)])
      }
    }
  })
}
