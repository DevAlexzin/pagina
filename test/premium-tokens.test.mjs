import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openPremiumTokens } from '../premium-tokens.mjs'

const fault = (status, message) => Object.assign(new Error(message), { status })

test('Premium tokens belong to an account, survive restart and can only be redeemed once', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'princess-tokens-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const tokens = await openPremiumTokens(dir, fault)
  const issued = await tokens.issue('cliente')
  assert.doesNotMatch(await readFile(join(dir, 'premium-tokens', issued.id + '.json'), 'utf8'), new RegExp(issued.code))
  await assert.rejects(tokens.verify(issued.code, 'otra-cuenta'), { status: 409 })
  await tokens.verify(issued.code, 'cliente')
  assert.equal((await tokens.list('cliente'))[0].code, undefined)
  assert.deepEqual(await tokens.list('otra-cuenta'), [])

  await assert.rejects(tokens.redeem(issued.code, 'cliente', () => {
    throw new Error('No se pudo guardar el perfil')
  }), /No se pudo guardar/)
  await tokens.verify(issued.code, 'cliente')

  let saved = 0
  const attempts = await Promise.allSettled([1, 2].map(() => tokens.redeem(issued.code, 'cliente', () => { saved++ })))
  assert.equal(saved, 1)
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1)
  const reopened = await openPremiumTokens(dir, fault)
  await assert.rejects(reopened.verify(issued.code, 'cliente'), { status: 409 })
  await assert.rejects(reopened.revoke(issued.id), { status: 409 })

  const revoked = await reopened.issue('cliente')
  await reopened.revoke(revoked.id)
  await assert.rejects(reopened.verify(revoked.code, 'cliente'), { status: 409 })
})
