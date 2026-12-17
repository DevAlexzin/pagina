import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openAccounts } from '../accounts.mjs'
import { createPublicAuth } from '../public-auth.mjs'

const fault = (status, message) => Object.assign(new Error(message), { status })
const challenge = value => createHash('sha256').update(value).digest('base64url')
const env = {
  PANEL_PUBLIC_ORIGIN: 'https://panel.example.test',
  PANEL_AUTH_ORIGIN: 'https://backend.example.test',
  TURNSTILE_SITE_KEY: 'site-test', TURNSTILE_SECRET_KEY: 'secret-test',
  GOOGLE_CLIENT_ID: 'google-test', GOOGLE_CLIENT_SECRET: 'google-secret-test',
  GITHUB_CLIENT_ID: 'github-test', GITHUB_CLIENT_SECRET: 'github-secret-test'
}

test('registration requires a valid Turnstile action and creates a limited client account', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'princess-register-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const accounts = await openAccounts(dir, 'secret-session-test', fault)
  const fakeFetch = async (_url, { body }) => Response.json({
    success: true, action: body.get('response'), hostname: 'panel.example.test'
  })
  const auth = createPublicAuth(env, { fault, accounts, fetch: fakeFetch })
  const registration = { username: 'cliente', password: 'password-test', acceptTerms: true, captcha: 'register' }
  await assert.rejects(createPublicAuth({}, { fault, accounts }).register(registration), { status: 503 })
  await assert.rejects(auth.register({ ...registration, captcha: 'login' }), { status: 400 })
  await assert.rejects(auth.register({ ...registration, acceptTerms: false }), { status: 400 })
  await assert.rejects(auth.register({ ...registration, username: 'admin' }), { status: 400 })
  const session = await auth.register(registration)
  const account = accounts.authenticate(session)
  assert.equal(account.username, 'cliente')
  assert.equal(account.botLimit, 1)
  assert.equal(account.hasPassword, true)
  assert.ok(account.expiresAt > Date.now())
  await assert.rejects(auth.register(registration), { status: 409 })
  await accounts.login(registration)
})

test('both OAuth providers use PKCE, a browser-bound one-use exchange and separate identities', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'princess-oauth-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let accounts = await openAccounts(dir, 'secret-session-test', fault)
  await accounts.register('local', 'password-test')
  const requests = new Map()
  const fakeFetch = async (url, options) => {
    if (url.includes('siteverify')) return Response.json({ success: true, action: 'login', hostname: 'panel.example.test' })
    if (url.endsWith('/token') || url.endsWith('/access_token')) {
      const body = options.body
      const expected = requests.get(body.get('code'))
      assert.equal(body.get('redirect_uri'), expected.callback)
      assert.equal(challenge(body.get('code_verifier')), expected.pkce)
      return Response.json({ access_token: 'provider-test' })
    }
    assert.equal(options.headers.Authorization, 'Bearer provider-test')
    return Response.json(url.includes('googleapis.com') ? { sub: '8080', email: 'local@example.test' } : { id: 8080, login: 'local' })
  }
  const auth = createPublicAuth(env, { fault, accounts, fetch: fakeFetch })
  assert.deepEqual(auth.config.providers, ['google', 'github'])
  let googleUsername
  let previous
  for (const provider of ['google', 'github', 'google']) {
    const verifier = randomBytes(32).toString('base64url')
    const start = new URL(await auth.start({ provider, challenge: challenge(verifier), captcha: 'login-proof' }))
    assert.equal(start.searchParams.get('code_challenge_method'), 'S256')
    assert.notEqual(start.searchParams.get('code_challenge'), challenge(verifier))
    const callback = start.searchParams.get('redirect_uri')
    assert.equal(callback, env.PANEL_AUTH_ORIGIN + '/api/bots/auth/callback/' + provider)
    const code = 'provider-code'
    requests.set(code, { callback, pkce: start.searchParams.get('code_challenge') })
    const params = new URLSearchParams({ state: start.searchParams.get('state'), code })
    const wrongProvider = provider === 'google' ? 'github' : 'google'
    assert.match(await auth.callback(wrongProvider, params), /oauth_error=expired/)
    const result = new URL(await auth.callback(provider, params))
    assert.equal(result.origin, env.PANEL_PUBLIC_ORIGIN)
    const exchange = new URLSearchParams(result.hash.slice(1)).get('oauth_exchange')
    await assert.rejects(auth.exchange({ code: exchange, verifier: randomBytes(32).toString('base64url') }), { status: 400 })
    const session = await auth.exchange({ code: exchange, verifier })
    await assert.rejects(auth.exchange({ code: exchange, verifier }), { status: 400 })
    assert.match(await auth.callback(provider, params), /oauth_error=expired/)
    const account = accounts.authenticate(session)
    assert.equal(account.provider, provider)
    assert.equal(account.hasPassword, false)
    assert.notEqual(account.username, 'local')
    if (provider === 'google') {
      googleUsername ??= account.username
      assert.equal(googleUsername, account.username)
    } else assert.notEqual(account.username, previous)
    previous = account.username
    await assert.rejects(accounts.login({ username: account.username, password: 'password-test' }), { status: 401 })
  }
  accounts = await openAccounts(dir, 'secret-session-test', fault)
  const returning = await accounts.socialLogin({ provider: 'google', subject: '8080' })
  assert.equal(accounts.authenticate(returning).username, googleUsername)
  await accounts.update(googleUsername, { action: 'delete' })
  await assert.rejects(accounts.socialLogin({ provider: 'google', subject: '8080' }), { status: 403 })
})
