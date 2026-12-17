import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('profile edits respect plan permissions and connection periods are fixed', { timeout: 10_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'princess-profile-access-'))
  const secret = 'princess-test-admin-password'
  const connectionMinutes = 30 * 24 * 60
  const existingId = randomUUID()
  const existingDirectory = join(directory, existingId)
  const owner = '15550100101'
  const expiresAt = Date.now() + 60_000
  await mkdir(existingDirectory)
  await writeFile(join(existingDirectory, 'profile.json'), JSON.stringify({
    id: existingId, name: 'Premium anterior', owner, plan: 'premium', durationMinutes: 60
  }))
  await writeFile(join(existingDirectory, 'deadline.json'), String(expiresAt))
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, DATA_DIR: directory, PANEL_TOKEN: secret, PORT: '0', HOST: '127.0.0.1', RENDER: 'false' },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const closed = once(server, 'close')
  t.after(async () => {
    server.kill()
    await closed
    await rm(directory, { recursive: true, force: true })
  })
  const [startup] = await once(server.stdout, 'data')
  const port = String(startup).match(/127\.0\.0\.1:(\d+)/)?.[1]
  assert.ok(port)
  async function send(path, payload, expected) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/bots' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const record = await response.json()
    assert.equal(response.status, expected, record.error)
    return record
  }

  const free = await send('', { name: 'Gratis' }, 201)
  assert.equal(free.plan, 'free')
  assert.equal(free.durationMinutes, connectionMinutes)
  assert.equal(free.expiresAt, null)
  const freePath = '/' + free.id
  assert.equal((await send(freePath, { name: 'Nombre nuevo' }, 200)).name, 'Nombre nuevo')
  for (const patch of [{ owner }, { durationMinutes: 30 }, { plan: 'premium' }]) {
    await send(freePath, { name: 'Gratis', ...patch }, 403)
  }
  const style = { commandStyles: [{ command: 'menu', template: 'Hola' }] }
  await send(freePath + '/commands', style, 403)
  await send(freePath + '/channel', { channel: '' }, 403)

  const premium = await send('', { name: 'Premium', owner, plan: 'premium' }, 201)
  assert.equal(premium.durationMinutes, connectionMinutes)
  assert.equal(premium.expiresAt, null)
  await send('/' + premium.id, { name: 'Premium', owner, durationMinutes: 1440 }, 403)
  const custom = await send('/' + premium.id + '/commands', style, 200)
  assert.deepEqual(custom.commandStyles, style.commandStyles)

  const existing = await send('/' + existingId, { name: 'Nombre actualizado', owner }, 200)
  assert.equal(existing.durationMinutes, connectionMinutes)
  assert.equal(existing.expiresAt, expiresAt)
})
