import { cp, mkdir, readFile, readdir, rm, writeFile, symlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commandAccess, socketPlan } from './socket-plan.mjs'

const retiredSubbotPlugins = [
  'serbot-bots.js', 'serbot-code.js', 'serbot-delserbot.js', 'serbot-serbot.js', 'serbot-stop.js'
]
const excluded = new Set([
  'owner-exec.js', 'owner-exec2.js', 'owner-savefile.js', 'owner-deletefile.js',
  'owner-update.js', 'owner-getsesion.js', 'owner-clearsession.js',
  'owner-getdb.js', 'owner-restart.js', ...retiredSubbotPlugins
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
  await Promise.all(retiredSubbotPlugins.map(name => rm(join(target, 'plugins', name), { force: true })))
  const handler = join(target, 'handler.js')
  const free = socketPlan(profile) === 'free'
  const styles = profile.commandStyles ?? []
  let sourceHandler = await readFile(handler, 'utf8')
  if (free) {
    await cp(fileURLToPath(new URL('./socket-plan.mjs', import.meta.url)), join(target, 'socket-plan.mjs'))
    sourceHandler = replaceRequired(sourceHandler, '                m.isCommand = true',
      `                let planError
                try {
                    planError = panelFreeCommand(plugin, name)
                } catch (error) {
                    console.error('No se pudo registrar el uso del socket:', error)
                    planError = 'No pudimos comprobar tu cupo de descargas. Intenta más tarde.'
                }
                if (planError) {
                    await this.reply(m.chat, planError, m)
                    break
                }
                m.isCommand = true`)
    sourceHandler = `import { freeCommandPolicy } from './socket-plan.mjs'
import { fileURLToPath as panelFileURLToPath } from 'node:url'
const panelFreeCommand = freeCommandPolicy(panelFileURLToPath(new URL('../command-usage.json', import.meta.url)))
` + sourceHandler
  }
  if (styles.length) {
    const instrumented = replaceRequired(sourceHandler, 'await plugin.call(this, m, extra)',
      'await panelCommandReply(this, m, command, () => plugin.call(this, m, extra))')
    sourceHandler = `import { AsyncLocalStorage as PanelReplyContext } from 'node:async_hooks'
const panelReplyContext = new PanelReplyContext()
const panelReplySockets = new WeakSet()
const panelCommandStyles = new Map(${JSON.stringify(styles.map(style => [style.command, style]))})

async function panelCommandReply(socket, message, command, run) {
  const style = panelCommandStyles.get(command)
  if (!style) return run()
  if (!panelReplySockets.has(socket)) {
    const sendMessage = socket.sendMessage
    socket.sendMessage = function (jid, content, ...options) {
      const context = panelReplyContext.getStore()
      if (context?.chat === jid && content) {
        const field = typeof content.text === 'string' ? 'text' : typeof content.caption === 'string' ? 'caption' : null
        if (field && content[field]) {
          const { template, find, replace } = context.style
          const original = find ? content[field].replaceAll(find, () => replace ?? '') : content[field]
          const sender = template.includes('{usuario}') ? context.sender : ''
          const mention = sender ? '@' + sender.split('@')[0] : 'usuario'
          const formatted = template.replace(/[{](respuesta|usuario)[}]/g,
            (_, variable) => variable === 'respuesta' ? original : mention)
          content = { ...content, [field]: formatted }
          if (sender) {
            const mentions = [...new Set([
              ...(content.mentions ?? []), ...(content.contextInfo?.mentionedJid ?? []), sender
            ])]
            content.mentions = mentions
            if (content.contextInfo) content.contextInfo = { ...content.contextInfo, mentionedJid: mentions }
          }
        }
      }
      return sendMessage.call(this, jid, content, ...options)
    }
    panelReplySockets.add(socket)
  }
  const sender = [message.sender, message.key?.participantAlt, message.key?.participant]
    .filter(jid => typeof jid === 'string')
    .map(jid => jid.replace(/:[0-9]+@/, '@'))
    .find(jid => /^[0-9]+@(lid|s[.]whatsapp[.]net)$/.test(jid)) || ''
  return panelReplyContext.run({ chat: message.chat, sender, style }, run)
}

` + instrumented
  }
  if (free || styles.length) await writeFile(handler, sourceHandler)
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
  worker = worker.replace(prompt, '    pairingNumber = process.env.PAIRING_METHOD === "qr" ? "" : process.env.PAIRING_NUMBER || ""')
  worker = replaceRequired(worker, 'if (!/^\\d{10,15}$/.test(pairingNumber))',
    'if (process.env.PAIRING_METHOD !== "qr" && !/^\\d{10,15}$/.test(pairingNumber))')
  worker = replaceRequired(worker, '    global.stopped = connection', `    if (process.env.PAIRING_METHOD === 'qr' && update.qr && !state.creds.registered) {
        const { default: QRCode } = await import('qrcode')
        process.send?.({ type: 'qr', image: await QRCode.toDataURL(update.qr, { margin: 2, width: 288 }) })
    }
    global.stopped = connection`)
  worker = replaceRequired(worker, 'const code = await socket.requestPairingCode(pairingNumber)', `const code = await socket.requestPairingCode(pairingNumber)
            process.send?.({ type: 'code', code })`)
  worker = replaceRequired(worker, '            pairingCodeRequested = false', "            pairingCodeRequested = false\n            process.send?.({ type: 'pairing-error' })")
  worker = replaceRequired(worker, "    if (connection === 'close') {", "    if (connection === 'close') {\n        process.send?.({ type: 'closed', reason, loggedOut: reason === DisconnectReason.loggedOut })")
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
  await writeFile(menu, menuSource.replace(/^ *'serbot': 'Sub-Bots',\r?\n/m, '').replace('soy *Princess*', 'soy *${global.botname}*').replace('*Alex*', '*${global.botname}*'))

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

export async function listCommands(source) {
  const directory = join(source, 'plugins')
  const files = await readdir(directory)
  const entries = await Promise.all(files.filter(name => name.endsWith('.js') && !excluded.has(name)).map(async file => {
    const code = await readFile(join(directory, file), 'utf8')
    const declaration = code.match(/\.command\s*=\s*(\[[^\]]*\]|\/[^\n]+\/\w*|'[^']+'|"[^"]+")/)?.[1] || ''
    const names = declaration.startsWith('/')
      ? declaration.slice(1, declaration.lastIndexOf('/')).replace(/^[\^($]+|[)$]+$/g, '').split('|')
      : [...declaration.matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1])
    const help = code.match(/\.help\s*=\s*(\[[^\]]*\]|'[^']+'|"[^"]+")/)?.[1] || ''
    const tags = code.match(/\.tags\s*=\s*(\[[^\]]*\]|'[^']+'|"[^"]+")/)?.[1] || ''
    const flags = [...tags.matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1])
    const access = /\.premium\s*=\s*true\b/.test(code) ? 'premium' : commandAccess(flags, file)
    const metadata = [...(help + tags).matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1]).join(' ')
    return names.filter(name => /^[\p{L}\p{N}_-]{1,40}$/u.test(name)).map(command => ({
      command: command.toLowerCase(), access,
      description: [file.slice(0, -3).replaceAll('-', ' '), metadata, ...names.filter(name => name !== command)].join(' ').trim()
    }))
  }))
  return [...new Map(entries.flat().map(entry => [entry.command, entry])).values()].sort((a, b) => a.command.localeCompare(b.command))
}
