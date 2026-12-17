import { readFileSync, renameSync, writeFileSync } from 'node:fs'

export const dailyDownloads = 10
export const socketPlan = profile => profile.plan === 'free' ? 'free' : 'premium'

export function commandAccess(tags, file) {
  if (tags.includes('premium') || tags.includes('nsfw') || /^nsfw-|^tools-(ai|blackbox)\.js$/.test(file)) return 'premium'
  if (tags.includes('downloader') || file.startsWith('downloader-')) return 'download'
  return 'free'
}

export function freeCommandPolicy(file, now = () => new Date()) {
  let saved
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return (plugin, filename) => {
    const access = plugin.premium ? 'premium' : commandAccess(plugin.tags ?? [], filename)
    if (access === 'premium') return 'Este comando está disponible en sockets Premium.'
    if (access !== 'download') return ''
    const day = now().toISOString().slice(0, 10)
    const used = saved?.day === day ? saved.used : 0
    if (used >= dailyDownloads) return 'Este socket gratuito agotó sus descargas de hoy. El cupo se renueva a las 00:00 UTC.'
    const next = { day, used: used + 1 }
    writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
    renameSync(file + '.tmp', file)
    saved = next
    return ''
  }
}
