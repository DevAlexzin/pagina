import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openAccounts } from '../accounts.mjs'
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

test('a seller can use their quota once and only the buyer can claim the design', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'princess-sales-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const tokens = await openPremiumTokens(dir, fault)
  const design = { name: 'Tienda Aurora', photo: '', commandStyles: [{ command: 'menu', template: 'Hola' }] }
  const details = { seller: 'vendedor', requestId: 'sale-1', price: 1500, currency: 'PEN', design }

  await assert.rejects(tokens.issueSale('comprador', details, () => 0), { status: 403 })
  const sale = await tokens.issueSale('comprador', details, () => 1)
  assert.equal(sale.code, undefined)
  assert.deepEqual(await tokens.issueSale('comprador', details, () => 1), sale)
  await assert.rejects(tokens.issueSale('comprador', { ...details, requestId: 'sale-2' }, () => 1), { status: 409 })
  assert.deepEqual(await tokens.listSales('otra-cuenta', false), { received: [], sent: [] })
  await assert.rejects(tokens.redeemDelivery(sale.id, 'vendedor', () => {}), { status: 409 })
  await assert.rejects(tokens.redeemDelivery(sale.id, 'comprador', () => {
    throw new Error('El perfil no pudo guardarse')
  }), /no pudo guardarse/)

  const reopened = await openPremiumTokens(dir, fault)
  assert.deepEqual((await reopened.listSales('comprador', false)).received, [sale])
  await reopened.redeemDelivery(sale.id, 'comprador', received => assert.deepEqual(received, design))
  await assert.rejects(reopened.redeemDelivery(sale.id, 'comprador', () => {}), { status: 409 })
})

test('seller activation grants five deliveries and keeps any purchased increase', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'princess-seller-plan-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const accounts = await openAccounts(dir, 'test-secret', fault)
  const tokens = await openPremiumTokens(dir, fault)
  await accounts.update('vendedor', { action: 'create', password: 'prueba-local', days: 30, botLimit: 1 })
  const limit = () => accounts.sellerLimit('vendedor')
  const sale = requestId => tokens.issueSale('comprador', {
    seller: 'vendedor', requestId, price: 1000, currency: 'USD', design: { name: 'Socket de prueba' }
  }, limit)
  await assert.rejects(sale('sale-1'), { status: 403 })
  const seller = await accounts.update('vendedor', { action: 'seller-start' })
  assert.equal(seller.sellerLimit, 5)
  assert.equal(seller.botLimit, 1)
  for (let delivery = 1; delivery <= 5; delivery++) await sale('sale-' + delivery)
  await assert.rejects(sale('sale-6'), { status: 409 })
  await accounts.update('vendedor', { action: 'seller', sellerLimit: 7 })
  assert.equal((await accounts.update('vendedor', { action: 'seller-start' })).sellerLimit, 7)
  await sale('sale-6')
  assert.equal((await tokens.listSales('vendedor', false)).sent.length, 6)
})
