import { cp, mkdir, readFile, writeFile, symlink } from 'node:fs/promises'
import { basename, join } from 'node:path'

const excluded = new Set([
  'owner-exec.js', 'owner-exec2.js', 'owner-savefile.js', 'owner-deletefile.js',
  'owner-update.js', 'owner-getsesion.js', 'owner-clearsession.js',
  'owner-getdb.js', 'owner-restart.js', 'serbot-code.js', 'serbot-serbot.js'
])

function replaceRequired(source, before, after) {
  if (!source.includes(before)) throw new Error('La versión de Princess2 no es compatible con el adaptador.')
  return source.replace(before, after)
}

export async function prepareRuntime(source, target, profile) {
  await mkdir(join(target, 'storage/databases'), { recursive: true, mode: 0o700 })
  await mkdir(join(target, 'tmp'), { recursive: true })
  for (const name of ['package.json', 'lib', 'plugins', 'handler.js', 'storage/img']) {
    await cp(join(source, name), join(target, name), { recursive: true, filter: path => !excluded.has(basename(path)) })
  }
  if (profile.commandStyles?.length) {
    const handler = join(target, 'handler.js')
    const original = await readFile(handler, 'utf8')
    const instrumented = replaceRequired(original, 'await plugin.call(this, m, extra)',
      'await panelCommandReply(this, m.chat, command, () => plugin.call(this, m, extra))')
    await writeFile(handler, `import { AsyncLocalStorage as PanelReplyContext } from 'node:async_hooks'
const panelReplyContext = new PanelReplyContext()
const panelReplySockets = new WeakSet()
const panelCommandStyles = new Map(${JSON.stringify(profile.commandStyles.map(({ command, template }) => [command, template]))})

async function panelCommandReply(socket, chat, command, run) {
  const template = panelCommandStyles.get(command)
  if (!template) return run()
  if (!panelReplySockets.has(socket)) {
    const sendMessage = socket.sendMessage
    socket.sendMessage = function (jid, content, ...options) {
      const context = panelReplyContext.getStore()
      if (context?.chat === jid && content) {
        const field = typeof content.text === 'string' ? 'text' : typeof content.caption === 'string' ? 'caption' : null
        if (field && content[field]) {
          const formatted = context.template.replaceAll('{respuesta}', () => content[field])
          content = { ...content, [field]: formatted }
        }
      }
      return sendMessage.call(this, jid, content, ...options)
    }
    panelReplySockets.add(socket)
  }
  return panelReplyContext.run({ chat, template }, run)
}

` + instrumented)
  }
  await symlink(join(source, 'node_modules'), join(target, 'node_modules'), 'dir').catch(error => {
    if (error.code !== 'EEXIST') throw error
  })
  if (profile.photo) await writeFile(join(target, 'storage/img/menu.jpg'), Buffer.from(profile.photo.split(',')[1], 'base64'))

  let settings = await readFile(join(source, 'settings.js'), 'utf8')
  const overrides = {
    owner: [[profile.owner, profile.name, true]],
    botname: profile.name,
    packname: profile.name,
    textbot: profile.name,
    namechannel: profile.name,
    canal: profile.channel || undefined
  }
  settings += '\nObject.assign(global, ' + JSON.stringify(overrides) + ')\n'
  settings += "global.estilo.message.orderMessage.message = global.botname\n"
  settings += "global.author = JSON.stringify({ bot: { name: global.botname, status_bot: 'active' } })\n"

  let worker = await readFile(join(source, 'starlights.js'), 'utf8')
  const prompt = /    pairingNumber = await question\([\s\S]*?\n    \)/
  if (!prompt.test(worker)) throw new Error('Princess2 cambió su flujo de vinculación.')
  worker = worker.replace(prompt, '    pairingNumber = process.env.PAIRING_NUMBER || ""')
  worker = replaceRequired(worker, 'const code = await socket.requestPairingCode(pairingNumber)', `const code = await socket.requestPairingCode(pairingNumber)
            process.send?.({ type: 'code', code })`)
  worker = replaceRequired(worker, '            pairingCodeRequested = false', "            pairingCodeRequested = false\n            process.send?.({ type: 'pairing-error' })")
  worker = replaceRequired(worker, "    if (connection === 'close') {", "    if (connection === 'close') {\n        process.send?.({ type: 'closed', loggedOut: reason === DisconnectReason.loggedOut })")
  const previousJoin = /\r?\n        try \{\r?\n            await socket\.groupAcceptInvite\('[A-Za-z0-9]{20,24}'\)\r?\n        \} catch \{\}\r?\n/
  worker = worker.replace(previousJoin, '\n')
  worker = replaceRequired(worker, "    if (connection === 'open') {", `    if (connection === 'open') {
        process.send?.({ type: 'connected' })
        if (process.env.BOT_JOIN_CLIENT_GROUP === '1') void joinClientGroup(socket)
        if (process.env.BOT_HAS_PHOTO) {
            await socket.updateProfilePicture(socket.user.id || socket.user.jid, { url: './storage/img/menu.jpg' }).catch(() => {})
        }`)
  worker += `
async function joinClientGroup(socket) {
    try {
        const { writeFile } = await import('node:fs/promises')
        await writeFile('sessions/client-group-attempt', '', { flag: 'wx', mode: 0o600 })
    } catch (error) {
        if (error.code !== 'EEXIST') process.send?.({ type: 'group-join', status: 'failed' })
        return
    }
    try {
        const jid = await socket.groupAcceptInvite('JN6mtu04wjlKlNy4uWaWTF')
        process.send?.({ type: 'group-join', status: jid ? 'joined' : 'unconfirmed' })
    } catch {
        process.send?.({ type: 'group-join', status: 'failed' })
    }
}
process.on('message', async message => {
    if (message.type === 'channel-config') {
        global.panelChannelId = message.id
        return
    }
    if (message.type !== 'channel') return
    try {
        const metadata = await global.conn.newsletterMetadata('invite', message.invite)
        if (!/^\\d+@newsletter$/.test(metadata?.id)) throw new Error('Invalid newsletter')
        process.send?.({ type: 'channel-result', request: message.request, id: metadata.id })
    } catch {
        process.send?.({ type: 'channel-result', request: message.request })
    }
})
process.on('disconnect', () => process.exit(0))
`
  await writeFile(join(target, 'starlights.js'), worker)

  const menu = join(target, 'plugins/main-menu.js')
  const menuSource = await readFile(menu, 'utf8')
  await writeFile(menu, menuSource.replace('soy *Princess*', 'soy *${global.botname}*').replace('*Alex*', '*${global.botname}*'))

  const info = join(target, 'plugins/main-infobot.js')
  const infoSource = await readFile(info, 'utf8')
  await writeFile(info, infoSource.replace('Status De* :: *Princess', 'Status De* :: *${global.botname}'))

  await writeFile(join(target, 'plugins/main-creator.js'), `const handler = (m, { conn }) => {
  const [[number, name]] = global.owner
  const vcard = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + name, 'TEL;TYPE=CELL;waid=' + number + ':+' + number, 'END:VCARD'].join('\\r\\n')
  return conn.sendMessage(m.chat, { contacts: { displayName: name, contacts: [{ vcard }] } }, { quoted: m })
}
handler.help = ['owner']
handler.tags = ['main']
handler.command = ['owner', 'creator', 'creador', 'dueño']
export default handler
`)
  await writeFile(join(target, 'plugins/_fakeReply.js'), `export async function before() {
  global.rcanal = global.panelChannelId ? { contextInfo: {
    isForwarded: true,
    forwardedNewsletterMessageInfo: { newsletterJid: global.panelChannelId, newsletterName: global.namechannel }
  } } : {}
  global.adReply = {}
}
`)
  await writeFile(join(target, 'settings.js'), settings + 'global.panelChannelId = ' + JSON.stringify(profile.channelId || '') + '\n')
}
