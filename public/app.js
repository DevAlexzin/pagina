import { catalog, formatPrice } from './catalog.js?v=1'

const $ = id => document.getElementById(id)
const apiOrigin = location.origin === 'https://pagina-public.vercel.app'
  ? 'https://pagina-dmiv.onrender.com'
  : ''
let token = sessionStorage.getItem('princess-panel-key') || ''
let profile = null
let photo = ''
let refreshTimer
let selection = 0
let listStamp = ''
let currentAccount = null
let isAdmin = false
let currentSockets = []
let socketFilter = 'all'
let afterLogin = 'active-view'
let botCount = 0
const states = {
  offline: 'Desconectado', connecting: 'Conectando', code: 'Esperando vínculo',
  qr: 'Esperando QR', connected: 'Conectado', expired: 'Vencido'
}
const expirationFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

const themeButtons = document.querySelectorAll('[data-theme-choice]')
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  for (const button of document.querySelectorAll('#theme-toggle, [data-toggle-theme]')) {
    button.firstElementChild.className = 'icon ' + (theme === 'dark' ? 'icon-moon' : 'icon-sun')
  }
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#08070a' : '#f7f5fc'
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme))
  }
}
let savedTheme
try { savedTheme = localStorage.getItem('princess-theme') } catch {}
applyTheme(savedTheme === 'light' ? 'light' : 'dark')
for (const button of themeButtons) {
  button.addEventListener('click', () => {
    const theme = button.dataset.themeChoice
    applyTheme(theme)
    try { localStorage.setItem('princess-theme', theme) } catch {}
  })
}

const palette = $('color-palette')
const plane = $('palette-plane')
const hueInput = $('palette-hue')
const hexInput = $('panel-hex')
const slots = document.querySelectorAll('[data-palette-slot]')
const swatches = document.querySelectorAll('[data-panel-color]')
const defaultColors = ['#8b57f5', '#6f2bd8']
const hexPattern = /^#[0-9a-f]{6}$/i
const clampUnit = value => Math.max(0, Math.min(1, value))
let paletteColors = [...defaultColors]
let customColors = false
let selectedColor = 0

function hexToHsv(hex) {
  const [red, green, blue] = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255)
  const maximum = Math.max(red, green, blue)
  const delta = maximum - Math.min(red, green, blue)
  let hue = 0
  if (delta) {
    if (maximum === red) hue = (green - blue) / delta
    else if (maximum === green) hue = 2 + (blue - red) / delta
    else hue = 4 + (red - green) / delta
  }
  return { hue: (hue * 60 + 360) % 360, saturation: maximum ? delta / maximum : 0, value: maximum }
}

function hsvToHex({ hue, saturation, value }) {
  const channel = offset => {
    const sector = (offset + hue / 60) % 6
    const intensity = value * (1 - saturation * Math.max(0, Math.min(sector, 4 - sector, 1)))
    return Math.round(intensity * 255).toString(16).padStart(2, '0')
  }
  return '#' + channel(5) + channel(3) + channel(1)
}

try {
  const saved = localStorage.getItem('princess-panel-color')
  const colors = saved && hexPattern.test(saved) ? [saved, saved] : JSON.parse(saved)
  if (Array.isArray(colors) && colors.length === 2 && colors.every(color => typeof color === 'string' && hexPattern.test(color))) {
    paletteColors = colors.map(color => color.toLowerCase())
    customColors = true
  }
} catch {}

let hsv = hexToHsv(paletteColors[selectedColor])

function renderPalette() {
  const root = document.documentElement
  root.style.setProperty('--panel-accent', paletteColors[0])
  root.style.setProperty('--panel-secondary', paletteColors[1])
  root.toggleAttribute('data-custom-color', customColors)
  hueInput.value = Math.round(hsv.hue) % 360
  hexInput.value = paletteColors[selectedColor]
  plane.style.setProperty('--pick-hue', hsv.hue)
  plane.style.setProperty('--pick-x', hsv.saturation * 100 + '%')
  plane.style.setProperty('--pick-y', (1 - hsv.value) * 100 + '%')
  for (const [index, slot] of slots.entries()) {
    slot.style.setProperty('--swatch', paletteColors[index])
    slot.setAttribute('aria-pressed', String(index === selectedColor))
  }
  for (const swatch of swatches) {
    swatch.setAttribute('aria-pressed', String(swatch.dataset.panelColor === paletteColors[selectedColor]))
  }
}

function updatePalette({ reset = false } = {}) {
  if (reset) {
    paletteColors = [...defaultColors]
    customColors = false
    hsv = hexToHsv(paletteColors[selectedColor])
  } else {
    paletteColors[selectedColor] = hsvToHex(hsv)
    customColors = true
  }
  renderPalette()
  try {
    if (customColors) localStorage.setItem('princess-panel-color', JSON.stringify(paletteColors))
    else localStorage.removeItem('princess-panel-color')
  } catch {}
}

function useHex(color) {
  hsv = hexToHsv(color)
  updatePalette()
}

for (const [index, slot] of slots.entries()) {
  slot.addEventListener('click', () => {
    selectedColor = index
    hsv = hexToHsv(paletteColors[index])
    renderPalette()
  })
}
hueInput.addEventListener('input', () => {
  hsv.hue = Number(hueInput.value)
  updatePalette()
})
function pointColor(event) {
  const bounds = plane.getBoundingClientRect()
  hsv.saturation = clampUnit((event.clientX - bounds.left) / bounds.width)
  hsv.value = 1 - clampUnit((event.clientY - bounds.top) / bounds.height)
  updatePalette()
}
plane.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  plane.setPointerCapture(event.pointerId)
  pointColor(event)
})
plane.addEventListener('pointermove', event => {
  if (plane.hasPointerCapture(event.pointerId)) pointColor(event)
})
plane.addEventListener('keydown', event => {
  const step = event.shiftKey ? .1 : .02
  if (event.key === 'ArrowLeft') hsv.saturation = clampUnit(hsv.saturation - step)
  else if (event.key === 'ArrowRight') hsv.saturation = clampUnit(hsv.saturation + step)
  else if (event.key === 'ArrowDown') hsv.value = clampUnit(hsv.value - step)
  else if (event.key === 'ArrowUp') hsv.value = clampUnit(hsv.value + step)
  else return
  event.preventDefault()
  updatePalette()
})
hexInput.addEventListener('change', () => {
  const value = '#' + hexInput.value.trim().replace(/^#/, '').toLowerCase()
  if (hexPattern.test(value)) useHex(value)
  else hexInput.value = paletteColors[selectedColor]
})
for (const swatch of swatches) {
  swatch.style.setProperty('--swatch', swatch.dataset.panelColor)
  swatch.addEventListener('click', () => useHex(swatch.dataset.panelColor))
}
$('reset-panel-color').addEventListener('click', () => updatePalette({ reset: true }))
document.addEventListener('pointerdown', event => {
  if (palette.open && !palette.contains(event.target)) palette.open = false
})
palette.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  palette.open = false
  palette.querySelector('summary').focus()
})
renderPalette()

async function request(path, body) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(apiOrigin + '/api/bots' + path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
    signal: AbortSignal.timeout(75_000)
  }).catch(() => {
    throw new Error('No se pudo conectar al servidor. Si estaba inactivo, puede tardar alrededor de un minuto en despertar.')
  })
  const data = await response.json().catch(() => {
    throw new Error(`La API del panel no respondió con el formato esperado (HTTP ${response.status}). Si Render estaba inactivo, espera un minuto y vuelve a intentar.`)
  })
  if (!response.ok) {
    if (response.status === 401 && path !== '/login') {
      showLogin()
      status('login-status', data.error, true)
    }
    throw new Error(data.error)
  }
  return data
}

const errorToast = $('error-toast')
const toastTitle = $('error-toast-title')
const toastMessage = $('error-toast-message')
const toastClose = $('error-toast-close')
const toastDuration = 6500
const numberWarning = 'Ingresa el código de país y el número del socket.'
let toastTimer
let toastReturnFocus
let handlingInvalid = false

function closeErrorToast(restoreFocus = false) {
  clearTimeout(toastTimer)
  const hadFocus = document.activeElement === toastClose
  if (typeof errorToast.hidePopover === 'function') errorToast.hidePopover()
  errorToast.hidden = true
  if (restoreFocus && hadFocus && toastReturnFocus?.getClientRects().length) {
    toastReturnFocus.focus({ preventScroll: true })
  }
}

function showErrorToast(title, message, announce = true) {
  if (!errorToast.hidden && toastTitle.textContent === title && toastMessage.textContent === message) return
  closeErrorToast()
  toastReturnFocus = document.activeElement
  const host = document.querySelector('dialog[open]') ?? document.body
  host.append(errorToast)
  if (announce) toastMessage.setAttribute('role', 'alert')
  else toastMessage.removeAttribute('role')
  toastTitle.textContent = title
  toastMessage.textContent = message
  errorToast.hidden = false
  if (typeof errorToast.showPopover === 'function') errorToast.showPopover()
  toastTimer = setTimeout(() => {
    if (!errorToast.matches(':hover, :focus-within')) closeErrorToast()
  }, toastDuration)
}

toastClose.addEventListener('click', () => closeErrorToast(true))
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    if (dialog.contains(errorToast)) closeErrorToast()
  })
}
document.addEventListener('invalid', event => {
  const field = event.target
  if (!field.form) return
  event.preventDefault()
  if (handlingInvalid) return
  handlingInvalid = true
  setTimeout(() => { handlingInvalid = false }, 0)
  field.focus()
  if (field.type === 'tel') {
    showErrorToast('Número inválido', field.id.includes('owner')
      ? 'Ingresa el número del propietario con su código de país.'
      : numberWarning)
  } else if (field.validity.valueMissing) {
    const label = field.labels?.[0]?.textContent.trim()
    showErrorToast('Campo obligatorio', label ? 'Completa el campo «' + label + '».' : 'Completa el campo marcado para continuar.')
  } else {
    showErrorToast('Revisa este dato', field.validationMessage)
  }
}, true)

function status(id, message = '', error = false, onlyIfChanged = false) {
  const output = $(id)
  const changed = output.textContent !== message || output.dataset.error !== String(error)
  if (changed) {
    output.textContent = message
    output.dataset.error = String(error)
  }
  if (!error || !message || (onlyIfChanged && !changed)) return
  const invalidNumber = id === 'wizard-phone-error' || message === numberWarning || /número válido con (el|su) código de país/i.test(message)
  const titles = {
    'login-status': 'No se pudo iniciar sesión',
    'wizard-status': /token/i.test(message) ? 'Revisa tu token Premium' : 'Revisa los datos',
    'pair-status': 'Aviso de vinculación',
    'account-dialog-status': 'Revisa los datos de tu cuenta'
  }
  showErrorToast(invalidNumber ? 'Número inválido' : titles[id] ?? 'No se pudo continuar', message,
    !changed || !output.matches('[role="status"], [aria-live="polite"]'))
}

function showLogin(showAccess = true) {
  ++selection
  clearTimeout(refreshTimer)
  token = ''
  sessionStorage.removeItem('princess-panel-key')
  listStamp = ''
  $('dashboard').hidden = true
  document.body.removeAttribute('data-panel-open')
  setMenu(false)
  $('menu-toggle').hidden = true
  $('session-button').hidden = true
  if (showAccess) setAuthScreen('login')
  else {
    $('saved-access').hidden = true
    $('access').hidden = true
    $('registration').hidden = true
    removeCaptcha()
    $('landing').hidden = false
    document.body.removeAttribute('data-auth-screen')
  }
  $('public-nav').hidden = false
  $('public-access').hidden = false
  $('bottom-nav').hidden = true
  $('community-shortcut').hidden = true
  $('notifications').hidden = true
  $('users-nav').hidden = true
  $('commands-nav').hidden = true
  for (const view of document.querySelectorAll('[data-panel-view]')) view.hidden = true
  $('user-form').reset()
  clearIssuedToken()
  $('wizard-form').reset()
  $('account-tokens').replaceChildren()
  $('premium-admin-list').replaceChildren()
  resetSales()
  $('user-list').replaceChildren()
  $('ticket-list').replaceChildren()
  $('community-messages').replaceChildren()
  $('community-form').reset()
  renderBotList('active-bots', 'active-empty', [], true)
  currentSockets = []
  lastCommandSocket = ''
  socketFilter = 'all'
  $('socket-search').value = ''
  renderSocketFilters()
  status('active-status')
  status('bots-status')
  botCount = 0
  profile = null
  currentAccount = null
  isAdmin = false
}

function preview() {
  $('photo-preview').hidden = !photo
  if (photo) $('photo-preview').src = photo
  else $('photo-preview').removeAttribute('src')
  $('initial').hidden = Boolean(photo)
  $('initial').textContent = $('name').value.trim().slice(0, 1).toUpperCase() || 'P'
  $('remove-photo').hidden = !photo
}

function renderState() {
  const state = profile?.state ?? 'offline'
  const active = ['connecting', 'code', 'qr', 'connected'].includes(state)
  const premium = profile?.plan === 'premium'
  $('editor-view').dataset.plan = premium ? 'premium' : 'free'
  for (const field of document.querySelectorAll('[data-premium-profile]')) field.hidden = !premium
  $('premium-profile-fields').disabled = !premium
  $('photo').disabled = !premium
  $('profile-title').textContent = premium ? 'Perfil del socket' : profile ? 'Cambiar nombre' : 'Crear perfil sin vincular'
  $('open-free-link').hidden = !profile || premium
  $('edit').textContent = premium ? 'Editar perfil' : 'Editar nombre'
  $('save').textContent = premium || !profile ? 'Guardar perfil' : 'Guardar nombre'
  $('page-title').textContent = profile?.name ?? 'Nuevo socket'
  $('connection-state').dataset.state = state
  $('connection-state').textContent = states[state]
  $('profile-actions').hidden = !profile
  $('expiration').hidden = !profile?.expiresAt
  $('expiration').textContent = profile?.expiresAt
    ? (state === 'expired' ? 'Venció el ' : 'Se apaga el ') + expirationFormat.format(profile.expiresAt)
    : ''
  $('profile-fields').disabled = active
  $('request-code').disabled = !profile || active
  $('reset-session').hidden = !profile?.phone || active
  $('phone').disabled = active
  $('pair-method').disabled = active
  $('socket-plan').disabled = !isAdmin || active
  $('join-client-group').disabled = active
  status('group-join-status', {
    joined: 'El socket se unió al grupo de clientes.',
    unconfirmed: 'WhatsApp no confirmó el ingreso. Revisa si el grupo requiere aprobación.',
    failed: 'WhatsApp no pudo completar el ingreso automático al grupo.'
  }[profile?.groupJoinStatus] ?? '')
  $('stop').hidden = !active
  $('restart-bot').hidden = !profile?.phone || !['offline', 'connected'].includes(state)
  $('bot-activity').hidden = !profile
  const history = (profile?.history || []).map(entry => {
    const item = document.createElement('li')
    item.textContent = `${expirationFormat.format(entry.at)} · ${entry.event}`
    return item
  })
  if (!history.length) {
    const empty = document.createElement('li')
    empty.textContent = 'Aún no hay actividad registrada.'
    history.push(empty)
  }
  $('bot-history').replaceChildren(...history)
  $('pair-qr').hidden = !profile?.qr
  if (profile?.qr) {
    if ($('qr-image').getAttribute('src') !== profile.qr) $('qr-image').src = profile.qr
  } else $('qr-image').removeAttribute('src')
  $('pair-code').hidden = !profile?.code
  $('code').textContent = profile?.code || ''
  $('lookup').disabled = !profile?.channel
  $('channel-id').textContent = profile?.channelId || ''
  if (premium) status('pair-status', profile?.error || (state === 'connecting' ? 'Esperando respuesta de WhatsApp…' : ''), Boolean(profile?.error), true)
  else if (profile) renderFreeLink(state, active)
}

function renderFreeLink(state, active) {
  const code = profile.code || ''
  $('free-link-title').textContent = code ? 'Ingresa el código' : profile.qr ? 'Escanea el código QR' : state === 'connected' ? 'Socket vinculado' : 'Vincula tu socket'
  $('free-link-name').textContent = profile.name
  $('free-pair').hidden = active
  $('free-request').disabled = active
  $('free-code-panel').hidden = !code
  $('free-qr-panel').hidden = !profile.qr
  if (profile.qr) {
    if ($('free-qr').getAttribute('src') !== profile.qr) $('free-qr').src = profile.qr
  } else $('free-qr').removeAttribute('src')
  if ($('free-code').textContent !== code) {
    $('free-code').replaceChildren(...Array.from(code, value => {
      const cell = document.createElement('span')
      cell.textContent = value
      if (value === '-') cell.className = 'code-divider'
      return cell
    }))
  }
  $('free-stop').hidden = !active
  $('free-restart').hidden = !profile.phone || !['offline', 'connected'].includes(state)
  $('free-reset').hidden = !profile.phone || active
  status('free-link-status', profile.error || (state === 'connecting' ? 'Esperando respuesta de WhatsApp…' : ''), Boolean(profile.error), true)
}

function scheduleRefresh() {
  clearTimeout(refreshTimer)
  if (!profile || ['offline', 'expired'].includes(profile.state)) return
  const version = selection
  const id = profile.id
  refreshTimer = setTimeout(async () => {
    try {
      const next = await request('/' + id)
      if (version !== selection) return
      profile = next
      renderState()
    } catch (error) {
      if (version === selection) status(profile?.plan === 'free' ? 'free-link-status' : 'pair-status', error.message, true, true)
    }
    if (version === selection) scheduleRefresh()
  }, 1700)
}

const originalReply = '{respuesta}'

function addCommandStyle({ command = '', template = '', find = '', replace = '' } = {}) {
  const row = $('command-style-row').content.firstElementChild.cloneNode(true)
  const commandInput = row.querySelector('.command-name')
  const templateInput = row.querySelector('textarea')
  const preview = row.querySelector('.command-style-preview p')
  commandInput.value = command ? '.' + command : ''
  templateInput.value = template
  row.querySelector('[data-find]').value = find
  row.querySelector('[data-replace]').value = replace

  function renderPreview() {
    preview.replaceChildren()
    const sample = row.querySelector('[data-original-sample]').value
    const search = row.querySelector('[data-find]').value
    const replacement = row.querySelector('[data-replace]').value
    const original = search ? sample.replaceAll(search, () => replacement) : sample
    const text = (templateInput.value || (sample ? originalReply : 'Tu mensaje aparecerá aquí.'))
      .replace(/[{](respuesta|usuario)[}]/g, (token, variable) =>
        variable === 'usuario' ? '@TuNombre' : sample ? original : token)
    for (const part of text.split(/(\{respuesta\}|\*[^*\n]+\*|_[^_\n]+_)/g)) {
      if (part === originalReply) {
        const original = document.createElement('span')
        original.textContent = 'Respuesta original del socket'
        original.className = 'command-preview-original'
        preview.append(original)
      } else if (part.length > 2 && (part.startsWith('*') && part.endsWith('*') || part.startsWith('_') && part.endsWith('_'))) {
        const format = document.createElement(part.startsWith('*') ? 'strong' : 'em')
        format.textContent = part.slice(1, -1)
        preview.append(format)
      } else {
        preview.append(part)
      }
    }
  }

  templateInput.addEventListener('input', renderPreview)
  for (const input of row.querySelectorAll('[data-original-sample], [data-find], [data-replace]')) {
    input.addEventListener('input', renderPreview)
  }
  const favoriteKey = () => `princess-design:${currentAccount?.username ?? 'admin'}:${commandInput.value.trim().replace(/^\./, '').toLowerCase()}`
  row.querySelector('[data-favorite-save]').addEventListener('click', () => {
    if (!commandInput.reportValidity()) return
    try {
      localStorage.setItem(favoriteKey(), JSON.stringify({
        template: templateInput.value,
        find: row.querySelector('[data-find]').value,
        replace: row.querySelector('[data-replace]').value
      }))
      status('commands-status', 'Diseño favorito guardado en este navegador.')
    } catch { status('commands-status', 'No se pudo guardar el diseño favorito.', true) }
  })
  row.querySelector('[data-favorite-load]').addEventListener('click', () => {
    if (!commandInput.reportValidity()) return
    try {
      const favorite = JSON.parse(localStorage.getItem(favoriteKey()))
      if (!favorite) return status('commands-status', 'Aún no hay un favorito para este comando.')
      templateInput.value = favorite.template
      row.querySelector('[data-find]').value = favorite.find
      row.querySelector('[data-replace]').value = favorite.replace
      renderPreview()
      status('commands-status', 'Favorito cargado. Pulsa «Guardar comandos» para aplicarlo.')
    } catch { status('commands-status', 'No se pudo cargar el diseño favorito.', true) }
  })
  function insertVariable(variable, newLine = false) {
    const { selectionStart, selectionEnd, value, maxLength } = templateInput
    const separator = newLine && selectionStart && value[selectionStart - 1] !== '\n' ? '\n' : ''
    const insertion = separator + variable
    if (value.length - (selectionEnd - selectionStart) + insertion.length > maxLength) {
      templateInput.setCustomValidity('Deja espacio para insertar esta variable.')
      templateInput.reportValidity()
      templateInput.setCustomValidity('')
      return
    }
    templateInput.setRangeText(insertion, selectionStart, selectionEnd, 'end')
    templateInput.focus()
    renderPreview()
  }
  row.querySelector('[data-insert-original]').addEventListener('click', () => insertVariable(originalReply, true))
  row.querySelector('[data-insert-user]').addEventListener('click', () => insertVariable('{usuario}'))
  row.querySelector('[data-remove-style]').addEventListener('click', () => {
    row.remove()
    $('command-no-styles').hidden = $('command-styles').childElementCount > 0
    $('add-command-style').focus()
    status('commands-status', 'Pulsa «Guardar comandos» para restaurar la respuesta original.')
  })
  renderPreview()
  $('command-styles').append(row)
  $('command-no-styles').hidden = true
  return commandInput
}

let commandCatalog = []
let commandLoad = 0
let lastCommandSocket = ''
let commandSocketState

function openCommandStyle(command = '') {
  if ($('command-fields').disabled) return
  const existing = [...$('command-styles').querySelectorAll('.command-name')]
    .find(input => input.value.trim().toLowerCase() === '.' + command)
  if (command && existing) {
    existing.closest('.command-style-row').querySelector('textarea').focus()
    return
  }
  if ($('command-styles').childElementCount >= 100) {
    return status('commands-status', 'Ya tienes 100 comandos personalizados. Quita uno para añadir otro.', true)
  }
  const input = addCommandStyle({ command })
  if (command) input.closest('.command-style-row').querySelector('textarea').focus()
  else input.focus()
}

function searchWords(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/g) || []
}

function renderCommandResults() {
  const results = $('command-results')
  results.replaceChildren()
  if (!commandCatalog.length) return
  const ignored = new Set(['quiero', 'como', 'para', 'el', 'la', 'un', 'una', 'de', 'mi', 'que', 'comando', 'buscar'])
  const words = searchWords($('command-search').value).filter(word => !ignored.has(word))
  const matches = commandCatalog.map(item => {
    const haystack = searchWords(item.command + ' ' + item.description)
    const score = words.reduce((total, word) => total + (item.command === word ? 5 :
      haystack.some(term => term.startsWith(word) || word.startsWith(term) && term.length >= 4) ? 1 : 0), 0)
    return { ...item, score }
  }).filter(item => !words.length || item.score).sort((a, b) => b.score - a.score)
  for (const item of matches.slice(0, 24)) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    button.textContent = '.' + item.command
    button.disabled = $('command-fields').disabled
    button.setAttribute('aria-label', 'Editar .' + item.command)
    button.title = item.description + (item.access === 'premium' ? ' · Premium' : item.access === 'download' ? ' · Sujeto al cupo Gratis' : '')
    button.addEventListener('click', () => openCommandStyle(item.command))
    results.append(button)
  }
  if (matches.length > 24 || !matches.length) {
    const hint = document.createElement('small')
    hint.textContent = matches.length ? `24 de ${matches.length} resultados. Escribe más para acotar.` : 'Sin coincidencias. Si conoces el nombre, usa «Editar por nombre».'
    results.append(hint)
  }
}

async function loadCommandBot() {
  const version = ++commandLoad
  const page = selection
  const id = $('command-bot').value
  $('command-fields').disabled = true
  $('command-form').hidden = !id
  $('add-command-style').disabled = true
  $('command-styles').replaceChildren()
  $('command-no-styles').hidden = true
  renderCommandResults()
  if (!id) return
  status('commands-status', 'Cargando respuestas…')
  try {
    const bot = await request('/' + id)
    if (version !== commandLoad || page !== selection) return
    if (bot.plan !== 'premium') {
      $('command-form').hidden = true
      return status('commands-status', 'Editar comandos requiere un socket Premium.', true)
    }
    lastCommandSocket = id
    commandSocketState = bot.state
    for (const style of bot.commandStyles || []) addCommandStyle(style)
    $('command-no-styles').hidden = $('command-styles').childElementCount > 0
    $('command-fields').disabled = false
    $('add-command-style').disabled = false
    renderCommandResults()
    status('commands-status')
  } catch (error) {
    if (version === commandLoad && page === selection) status('commands-status', error.message, true)
  }
}

async function showCommands(version, socketId = lastCommandSocket) {
  const select = $('command-bot')
  commandCatalog = []
  $('command-search').value = ''
  $('command-empty').hidden = true
  $('command-results').replaceChildren()
  status('commands-status', 'Cargando sockets…')
  select.disabled = true
  select.replaceChildren(new Option('Cargando sockets…', ''))
  await loadCommandBot()
  const bots = (await request('')).filter(bot => bot.plan === 'premium')
  if (version !== selection) return
  select.replaceChildren(new Option(bots.length ? 'Elige un socket Premium' : 'No hay sockets Premium', ''))
  select.disabled = bots.length === 0
  for (const bot of bots) select.add(new Option(bot.name, bot.id))
  if (bots.some(bot => bot.id === socketId)) select.value = socketId
  else if (bots.length === 1) select.value = bots[0].id
  $('command-empty').hidden = bots.length > 0
  if (select.value) await loadCommandBot()
  else status('commands-status', bots.length ? 'Elige el socket que quieras editar.' : '')
  if (!bots.length || version !== selection) return
  const catalog = await request('/commands')
  if (version !== selection) return
  commandCatalog = catalog
  renderCommandResults()
}

async function openSocketCommands(socketId) {
  if (!socketId) return
  const version = ++selection
  showView('commands-view')
  try { await showCommands(version, socketId) }
  catch (error) {
    if (version === selection) status('commands-status', error.message, true)
  }
}

$('command-search').addEventListener('input', renderCommandResults)
$('command-bot').addEventListener('change', loadCommandBot)
$('add-command-style').addEventListener('click', () => openCommandStyle())
$('edit-socket-commands').addEventListener('click', () => openSocketCommands(profile?.id))
$('command-form').addEventListener('submit', async event => {
  event.preventDefault()
  const id = $('command-bot').value
  const version = commandLoad
  const page = selection
  const button = $('save-command-styles')
  if (!id || button.disabled) return
  button.disabled = true
  try {
    const commandStyles = [...$('command-styles').children].map(row => ({
      command: row.querySelector('.command-name').value.trim().replace(/^\./, '').toLowerCase(),
      template: row.querySelector('textarea').value.trim() || originalReply,
      find: row.querySelector('[data-find]').value,
      replace: row.querySelector('[data-replace]').value
    }))
    await request('/' + id + '/commands', { commandStyles })
    if (version === commandLoad && page === selection) {
      status('commands-status', ['connected', 'connecting', 'code', 'qr'].includes(commandSocketState)
        ? 'Cambios guardados. Reinicia el socket para aplicarlos.'
        : 'Cambios guardados. Se aplicarán cuando inicies el socket.')
    }
  } catch (error) {
    if (version === commandLoad && page === selection) status('commands-status', error.message, true)
  } finally { button.disabled = false }
})

function showProfile(next) {
  profile = next
  $('name').value = next?.name || ''
  $('owner').value = next?.owner || ''
  $('channel').value = next?.channel || ''
  $('phone').value = next?.phone || ''
  $('pair-method').value = next?.pairingMethod || 'code'
  $('free-phone').value = next?.phone || ''
  $('free-method').value = next?.pairingMethod || 'code'
  $('socket-plan').value = next?.plan || 'free'
  $('join-client-group').checked = next?.joinClientGroup === true
  $('photo').value = ''
  photo = next?.photo || ''
  status('profile-status')
  preview()
  renderState()
  scheduleRefresh()
}

function updateMenuButton(open) {
  $('menu-toggle').setAttribute('aria-expanded', String(open))
  $('menu-toggle').setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú')
}
function setMenu(open) {
  const drawer = $('navigation')
  if (open && !drawer.open) drawer.showModal()
  else if (!open && drawer.open) drawer.close()
  updateMenuButton(drawer.open)
}

function showView(id) {
  closeErrorToast()
  if (id !== 'users-view') clearIssuedToken()
  for (const view of document.querySelectorAll('[data-panel-view]')) view.hidden = view.id !== id
  const section = ['editor-view', 'wizard-view', 'free-link-view'].includes(id) ? 'bots-view' : id
  for (const button of document.querySelectorAll('#navigation [data-view], #bottom-nav [data-view]')) {
    if (button.dataset.view === section) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  setMenu(false)
  window.scrollTo(0, 0)
  $(id).querySelector('h1').focus({ preventScroll: true })
}

async function openBot(id, statusId) {
  const version = ++selection
  try {
    const next = await request('/' + id)
    if (version !== selection) return
    showProfile(next)
    status(statusId)
    showView(next.plan === 'free' ? 'free-link-view' : 'editor-view')
  } catch (error) {
    if (version === selection) status(statusId, error.message, true)
  }
}

function renderBotList(id, empty, bots, activeOnly) {
  const list = $(id)
  const output = activeOnly ? 'active-status' : 'bots-status'
  list.replaceChildren()
  list.hidden = bots.length === 0
  $(empty).hidden = bots.length > 0
  for (const bot of bots) {
    const item = document.createElement('li')
    const icon = document.createElement('span')
    icon.className = 'bot-initial'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = bot.name.trim().match(/^./u)?.[0].toUpperCase() || 'P'
    const detail = document.createElement('div')
    detail.className = 'bot-list-detail'
    const name = document.createElement('strong')
    name.textContent = bot.name
    detail.append(name)
    const plan = document.createElement('small')
    plan.textContent = bot.plan === 'premium' ? 'Premium' : 'Gratis'
    if (bot.phone) plan.textContent += ' · +' + bot.phone
    detail.append(plan)
    if (bot.state === 'connected') {
      const description = document.createElement('small')
      description.textContent = bot.expiresAt ? 'Se apaga el ' + expirationFormat.format(bot.expiresAt) : '30 días desde la conexión'
      detail.append(description)
    }
    const stateLabel = document.createElement('span')
    stateLabel.className = 'pill'
    stateLabel.dataset.state = bot.state
    stateLabel.textContent = states[bot.state] || states.offline
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    button.textContent = bot.plan === 'premium' ? 'Ver perfil' : 'Gestionar'
    button.setAttribute('aria-label', (bot.plan === 'premium' ? 'Ver perfil de ' : 'Gestionar socket ') + bot.name)
    button.addEventListener('click', () => openBot(bot.id, output))
    const actions = document.createElement('div')
    actions.className = 'socket-row-actions'
    actions.append(button)
    if (bot.plan === 'premium') {
      const commands = document.createElement('button')
      commands.type = 'button'
      commands.className = 'secondary'
      commands.textContent = 'Editar comandos'
      commands.setAttribute('aria-label', 'Editar comandos de ' + bot.name)
      commands.addEventListener('click', () => openSocketCommands(bot.id))
      actions.append(commands)
    }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary danger'
    remove.textContent = 'Eliminar'
    remove.setAttribute('aria-label', 'Eliminar socket ' + bot.name)
    remove.addEventListener('click', () => deleteSocket(bot, remove, output))
    actions.append(remove)
    item.append(icon, detail, stateLabel, actions)
    list.append(item)
  }
}

async function refreshList() {
  const session = token
  const bots = await request('')
  if (session !== token) return
  currentSockets = bots
  $('commands-nav').hidden = !bots.some(bot => bot.plan === 'premium')
  botCount = bots.length
  const soon = timestamp => timestamp != null && timestamp > Date.now() && timestamp - Date.now() <= 3 * 86_400_000
  const notices = bots.filter(bot => soon(bot.expiresAt))
    .map(bot => `${bot.name} se apaga el ${expirationFormat.format(bot.expiresAt)}.`)
  if (soon(currentAccount?.expiresAt)) notices.unshift(`Tu plan vence el ${expirationFormat.format(currentAccount.expiresAt)}.`)
  const noticeList = $('panel-notices')
  $('notice-count').textContent = String(notices.length)
  $('notice-count').hidden = !notices.length
  noticeList.hidden = !notices.length
  noticeList.replaceChildren(...notices.map(message => {
    const item = document.createElement('li')
    item.textContent = message
    return item
  }))
  renderAccountSummary()
  const stamp = JSON.stringify(bots.map(({ id, name, state, expiresAt, phone, plan }) => [id, name, state, expiresAt, phone, plan]))
  if (stamp === listStamp) return
  listStamp = stamp
  const active = bots.filter(bot => bot.state === 'connected')
  $('active-count').textContent = String(active.length)
  $('saved-count').textContent = String(bots.length)
  $('pending-count').textContent = String(bots.filter(bot => ['connecting', 'code', 'qr'].includes(bot.state)).length)
  renderBotList('active-bots', 'active-empty', active, true)
  renderSocketFilters()
}

function renderAccountSummary() {
  const account = currentAccount
  const username = account?.username ?? 'admin'
  $('account-name').textContent = username
  $('session-name').textContent = username
  const initial = username[0].toUpperCase()
  $('session-initial').textContent = initial
  $('drawer-avatar').textContent = initial
  $('drawer-account').textContent = '@' + username
  $('hero-initial').textContent = initial
  $('hero-account').textContent = '@' + username
  $('account-initial').textContent = initial
  $('account-type').textContent = isAdmin ? 'Administrador' : 'Cliente'
  const socialOnly = account?.hasPassword === false
  $('change-password').disabled = isAdmin || socialOnly
  $('delete-account').hidden = isAdmin || socialOnly
  $('social-account-note').hidden = !socialOnly
  $('social-account-note').textContent = socialOnly ? 'Accedes con ' + (account.provider === 'google' ? 'Google' : 'GitHub') + '. El administrador puede ayudarte a gestionar el acceso.' : ''
  const premium = currentSockets.filter(socket => socket.plan === 'premium').length
  $('account-plans').textContent = premium ? `${premium} de ${botCount} sockets tienen acceso Premium.` : 'Aún no tienes sockets con acceso Premium.'
  renderAccountPhoto()
  $('account-quota').textContent = account ? `${botCount}/${account.botLimit}` : `${botCount} · Sin límite`
  $('account-expiration').textContent = account ? 'Vence el ' + expirationFormat.format(account.expiresAt) : ''
  if (!account) {
    $('account-time').textContent = 'Sin vencimiento'
    return
  }
  const remaining = account.expiresAt - Date.now()
  const hours = Math.max(0, Math.ceil(remaining / 3_600_000))
  const days = Math.floor(hours / 24)
  $('account-time').textContent = remaining <= 0 ? 'Vencido'
    : remaining < 3_600_000 ? 'Menos de 1 hora'
    : days ? `${days} ${days === 1 ? 'día' : 'días'} y ${hours % 24} h`
    : `${hours} h`
}

async function openPanel() {
  const { admin, account } = await request('/account')
  currentAccount = account
  isAdmin = admin
  await refreshList()
  $('users-nav').hidden = !admin
  showProfile(null)
  $('access').hidden = true
  $('saved-access').hidden = true
  $('registration').hidden = true
  removeCaptcha()
  document.body.removeAttribute('data-auth-screen')
  $('landing').hidden = true
  $('public-nav').hidden = true
  $('public-access').hidden = true
  $('bottom-nav').hidden = false
  $('community-shortcut').hidden = false
  $('notifications').hidden = false
  document.body.setAttribute('data-panel-open', '')
  $('menu-toggle').hidden = false
  $('session-button').hidden = true
  $('dashboard').hidden = false
  const pendingOffer = sessionStorage.getItem('princess-checkout')
  sessionStorage.removeItem('princess-checkout')
  const destination = pendingOffer && Object.hasOwn(catalog, pendingOffer) ? 'shop-view' : afterLogin
  showView(destination)
  if (destination === 'shop-view') refreshSales().catch(error => status('sales-status', error.message, true))
  if (pendingOffer && Object.hasOwn(catalog, pendingOffer)) openCheckout(pendingOffer, true)
  afterLogin = 'active-view'
  refreshCommandCount()
}

$('login').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('login-submit')
  if (button.disabled) return
  const username = $('username').value.trim()
  const password = $('token').value
  const remember = $('remember-user').checked
  token = ''
  button.disabled = true
  button.textContent = 'Conectando…'
  $('render-access').hidden = true
  status('login-status', 'Esperando al servidor. Si estaba inactivo, puede tardar alrededor de un minuto.')
  try {
    const captcha = username.toLowerCase() === 'admin' ? undefined : await captchaResponse('login')
    const session = await request('/login', { username, password, captcha })
    await startPanelSession(session, password)
    if (remember) rememberAccount(currentAccount?.username ?? 'admin')
    $('login').reset()
    resetPasswordVisibility()
    status('login-status')
  } catch (error) {
    status('login-status', error.message, true)
    $('render-access').hidden = !apiOrigin || !/servidor|HTTP/.test(error.message)
    resetCaptcha()
  } finally {
    button.disabled = false
    button.textContent = 'Iniciar sesión'
  }
})
function renderUserAction() {
  const action = $('user-action').value
  const withPassword = action === 'create' || action === 'password'
  const withDays = action === 'create' || action === 'renew'
  const withPlan = withDays || action === 'limit'
  $('user-days-field').hidden = !withDays
  $('user-days').labels[0].textContent = action === 'renew' ? 'Días a añadir' : 'Días de acceso'
  $('user-password-field').hidden = !withPassword
  $('user-password').required = withPassword
  $('user-password').disabled = !withPassword
  $('user-plan').hidden = !withPlan
  $('user-days').required = withDays
  $('user-limit').required = withPlan
  $('user-days').disabled = !withDays
  $('user-limit').disabled = !withPlan
  const withSeller = action === 'seller'
  $('seller-limit-field').hidden = !withSeller
  $('seller-limit').disabled = !withSeller
  $('seller-limit').required = withSeller
  if (withSeller) {
    const user = userDirectory.find(user => user.username === $('user-name').value.trim().toLowerCase())
    $('seller-limit').value = user?.sellerLimit ?? 0
  }
}

let userDirectory = []
let userBots = []

async function refreshUsers() {
  const session = token
  const [users, bots] = await Promise.all([request('/users'), request('')])
  if (session !== token) return
  userDirectory = users.sort((a, b) => a.username.localeCompare(b.username))
  userBots = bots
  renderUsers()
}

function renderUsers() {
  const search = $('user-search').value.trim().toLowerCase()
  const filter = $('user-filter').value
  const stateOf = user => user.suspended ? 'Suspendido' : user.expiresAt <= Date.now() ? 'Vencido' : 'Activo'
  const users = userDirectory.filter(user => user.username.includes(search) && (!filter || stateOf(user) === filter))
  $('user-list').replaceChildren()
  $('users-empty').hidden = users.length > 0
  $('users-empty').textContent = userDirectory.length ? 'No hay usuarios que coincidan.' : 'Aún no has creado usuarios.'
  for (const user of users) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    const name = document.createElement('strong')
    name.textContent = user.username
    const info = document.createElement('small')
    const owned = userBots.filter(bot => bot.account === user.username)
    info.textContent = `${stateOf(user)} · ${owned.length}/${user.botLimit} sockets · ${expirationFormat.format(user.expiresAt)}`
    const row = document.createElement('li')
    row.append(name, info, button)
    button.textContent = 'Editar'
    button.setAttribute('aria-label', `Editar ${user.username}`)
    button.addEventListener('click', () => {
      $('user-action').value = user.suspended ? 'resume' : 'renew'
      $('user-name').value = user.username
      $('user-limit').value = user.botLimit
      renderUserAction()
      $('user-action').focus()
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary danger'
    remove.textContent = 'Eliminar'
    remove.setAttribute('aria-label', `Eliminar ${user.username}`)
    remove.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar a ${user.username}? Perderá el acceso y sus sockets se detendrán. Sus perfiles seguirán disponibles para el administrador.`)) return
      remove.disabled = true
      try {
        await request('/users', { action: 'delete', username: user.username })
        if ($('user-name').value.trim().toLowerCase() === user.username) {
          $('user-form').reset()
          renderUserAction()
        }
        await refreshUsers()
        status('user-status', 'Usuario eliminado.')
      } catch (error) {
        status('user-status', error.message, true)
      } finally { remove.disabled = false }
    })
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = 'Ver sockets'
    details.append(summary)
    for (const bot of owned) {
      const link = document.createElement('button')
      link.type = 'button'
      link.className = 'link-button'
      link.textContent = bot.name
      link.addEventListener('click', () => openBot(bot.id, 'user-status'))
      details.append(link)
    }
    if (!owned.length) details.append('Este usuario aún no tiene sockets.')
    row.append(remove, details)
    $('user-list').append(row)
  }
}

$('user-search').addEventListener('input', renderUsers)
$('user-filter').addEventListener('change', renderUsers)
$('export-backup').addEventListener('click', async () => {
  const button = $('export-backup')
  button.disabled = true
  try {
    const backup = await request('/backup')
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `princess-respaldo-${backup.createdAt.slice(0, 10)}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    status('backup-status', 'Respaldo preparado.')
  } catch (error) {
    status('backup-status', error.message, true)
  } finally { button.disabled = false }
})

$('user-action').addEventListener('change', renderUserAction)
$('user-name').addEventListener('change', () => {
  if ($('user-action').value === 'seller') renderUserAction()
})
renderUserAction()
$('user-form').addEventListener('submit', async event => {
  event.preventDefault()
  const action = $('user-action').value
  const body = { action, username: $('user-name').value }
  if (action === 'create' || action === 'password') body.password = $('user-password').value
  if (action === 'create' || action === 'renew') {
    body.days = Number($('user-days').value)
  }
  if (action === 'create' || action === 'renew' || action === 'limit') body.botLimit = Number($('user-limit').value)
  if (action === 'seller') body.sellerLimit = Number($('seller-limit').value)
  $('user-submit').disabled = true
  try {
    await request('/users', body)
    $('user-password').value = ''
    status('user-status', 'Usuario actualizado.')
    await refreshUsers()
  } catch (error) {
    status('user-status', error.message, true)
  } finally { $('user-submit').disabled = false }
})

$('menu-toggle').addEventListener('click', () => setMenu(!$('navigation').open))
$('drawer-close').addEventListener('click', () => setMenu(false))
$('navigation').addEventListener('close', () => updateMenuButton($('navigation').open))
$('navigation').addEventListener('click', event => {
  if (event.target !== $('navigation')) return
  const rect = $('navigation').getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) setMenu(false)
})
function leaveForAccountPicker() {
  rememberAccount(currentAccount?.username ?? 'admin')
  showLogin(false)
  setAuthScreen('saved')
}
function confirmSignOut() {
  setMenu(false)
  $('signout-dialog').returnValue = ''
  $('signout-dialog').showModal()
}
$('logout').addEventListener('click', confirmSignOut)
$('profile-logout').addEventListener('click', confirmSignOut)
$('switch-account').addEventListener('click', leaveForAccountPicker)
$('signout-dialog').addEventListener('close', () => {
  if ($('signout-dialog').returnValue === 'confirm') leaveForAccountPicker()
  else if (document.activeElement === document.body) $('menu-toggle').focus()
})
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', async () => {
    const id = button.dataset.view
    const version = ++selection
    if (id === 'editor-view') showProfile(null)
    if (id === 'wizard-view') openWizard()
    showView(id)
    try {
      if (id === 'users-view') {
        await refreshUsers()
      } else if (id === 'shop-view') {
        await refreshSales()
      } else if (id === 'commands-view') {
        await showCommands(version)
      } else if (id === 'tickets-view') {
        await refreshReports()
      } else if (id === 'chat-view') {
        await refreshChat()
      } else if (id === 'account-view') {
        const { account } = await request('/account')
        if (version !== selection) return
        currentAccount = account
        await refreshList()
        if (version === selection) {
          status('account-status')
          refreshAccountTokens(version)
        }
      }
    } catch (error) {
      const output = { 'commands-view': 'commands-status', 'users-view': 'user-status', 'tickets-view': 'tickets-status', 'chat-view': 'chat-status', 'shop-view': 'sales-status' }[id]
      if (version === selection) status(output ?? 'account-status', error.message, true)
    }
  })
}
$('name').addEventListener('input', preview)
$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0]
  if (!file) return
  if (file.size > 2_000_000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    $('photo').value = ''
    return status('profile-status', 'Elige una imagen JPG, PNG o WebP de hasta 2 MB.', true)
  }
  const version = selection
  const reader = new FileReader()
  reader.addEventListener('load', () => {
    if (version !== selection) return
    photo = reader.result
    preview()
    status('profile-status')
  })
  reader.readAsDataURL(file)
})
$('remove-photo').addEventListener('click', () => {
  photo = ''
  $('photo').value = ''
  preview()
})

$('profile').addEventListener('submit', async event => {
  event.preventDefault()
  const version = selection
  if ($('profile-fields').disabled || $('save').disabled) return
  $('save').disabled = true
  try {
    const premium = profile?.plan === 'premium'
    const next = await request(profile ? '/' + profile.id : '', {
      name: $('name').value,
      ...(premium && {
        owner: $('owner').value, channel: $('channel').value, photo,
        ...(isAdmin && { plan: $('socket-plan').value })
      })
    })
    if (version === selection) {
      showProfile(next)
      status('profile-status', next.phone ? 'Perfil guardado.' : 'Perfil guardado. Ya puedes vincular WhatsApp.')
    }
    await refreshList()
  } catch (error) {
    if (version === selection) status('profile-status', error.message, true)
  } finally { $('save').disabled = false }
})

async function pairBot(resetSession = false) {
  const free = profile?.plan === 'free'
  const requestButton = $(free ? 'free-request' : 'request-code')
  const resetButton = $(free ? 'free-reset' : 'reset-session')
  const output = free ? 'free-link-status' : 'pair-status'
  if (!profile || requestButton.disabled) return
  const version = selection
  requestButton.disabled = true
  resetButton.disabled = true
  status(output, 'Iniciando la vinculación…')
  try {
    const next = await request('/' + profile.id + '/pair', {
      phone: $(free ? 'free-phone' : 'phone').value,
      method: $(free ? 'free-method' : 'pair-method').value,
      ...(!free && { joinClientGroup: $('join-client-group').checked }),
      resetSession
    })
    if (version === selection) showProfile(next)
  } catch (error) {
    if (version === selection) {
      renderState()
      status(output, error.message, true)
    }
  } finally {
    resetButton.disabled = false
  }
}
for (const [form, reset] of [['pair', 'reset-session'], ['free-pair', 'free-reset']]) {
  $(form).addEventListener('submit', event => {
    event.preventDefault()
    void pairBot()
  })
  $(reset).addEventListener('click', () => {
    if (!$(form).reportValidity()) return
    if (window.confirm('¿Reemplazar la sesión de WhatsApp de este socket? Su perfil y su tiempo de conexión se conservarán.')) {
      void pairBot(true)
    }
  })
}
$('open-free-link').addEventListener('click', () => showView('free-link-view'))
$('free-edit-name').addEventListener('click', () => {
  showView('editor-view')
  $('edit').click()
})

async function pauseBot() {
  const version = selection
  const next = await request('/' + profile.id + '/stop', {})
  if (version !== selection) return false
  showProfile(next)
  return true
}

for (const [stop, restart, output] of [['stop', 'restart-bot', 'pair-status'], ['free-stop', 'free-restart', 'free-link-status']]) {
  $(restart).addEventListener('click', async () => {
    if (!profile) return
    const version = selection
    $(restart).disabled = true
    try {
      const next = await request('/' + profile.id + '/restart', {})
      if (version === selection) showProfile(next)
    } catch (error) {
      if (version === selection) status(output, error.message, true)
    } finally { $(restart).disabled = false }
  })
  $(stop).addEventListener('click', async () => {
    if (!profile) return
    const version = selection
    $(stop).disabled = true
    try { await pauseBot() } catch (error) {
      if (version === selection) status(output, error.message, true)
    } finally { $(stop).disabled = false }
  })
}
$('edit').addEventListener('click', async () => {
  $('edit').disabled = true
  try {
    if ($('profile-fields').disabled) {
      if (!window.confirm('Para editar el perfil, el socket se detendrá. ¿Continuar?')) return
      if (!await pauseBot()) return
    }
    $('name').focus()
  } catch (error) {
    status('profile-status', error.message, true)
  } finally { $('edit').disabled = false }
})
async function deleteSocket(socket, button, output) {
  if (!socket || button.disabled || !window.confirm(`¿Eliminar «${socket.name}» y su sesión guardada?`)) return
  const version = selection
  const session = token
  button.disabled = true
  try {
    await request('/' + socket.id + '/delete', {})
    if (session !== token) return
    if (version === selection && profile?.id === socket.id) {
      ++selection
      showProfile(null)
    }
    status(output, 'Socket eliminado.')
    await refreshList()
  } catch (error) {
    if (session === token && version === selection) status(output, error.message, true)
  } finally { button.disabled = false }
}
$('delete').addEventListener('click', event => deleteSocket(profile, event.currentTarget, 'profile-status'))
setInterval(() => {
  if (!$('dashboard').hidden) refreshList().catch(() => {})
}, 5000)
$('lookup').addEventListener('click', async () => {
  const version = selection
  $('lookup').disabled = true
  status('profile-status', 'Consultando a WhatsApp…')
  try {
    const next = await request('/' + profile.id + '/channel', { channel: $('channel').value })
    if (version === selection) {
      profile = next
      status('profile-status', 'ID del canal verificado.')
    }
  } catch (error) {
    if (version === selection) status('profile-status', error.message, true)
  } finally {
    if (version === selection) renderState()
  }
})
for (const [button, code, output] of [['copy', 'code', 'pair-status'], ['free-copy', 'free-code', 'free-link-status']]) {
  $(button).addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($(code).textContent.replace('-', ''))
      status(output, 'Código copiado.')
    } catch { status(output, 'Puedes seleccionar y copiar el código manualmente.', true) }
  })
}

function renderSocketFilters() {
  const query = $('socket-search').value.trim().toLowerCase()
  const digits = query.replace(/\D/g, '')
  const filtered = currentSockets.filter(socket =>
    !query || socket.name.toLowerCase().includes(query) ||
      (/^[+\d ()-]+$/.test(query) && digits && [socket.phone, socket.owner].some(number => number?.includes(digits))))
  const matches = (socket, filter) => filter === 'all' || socket.state === filter ||
    (filter === 'offline' && socket.state === 'expired')
  for (const filter of $('socket-filters').querySelectorAll('button')) {
    filter.setAttribute('aria-pressed', String(filter.dataset.filter === socketFilter))
    filter.querySelector('small').textContent = filtered.filter(socket => matches(socket, filter.dataset.filter)).length
  }
  $('socket-count').textContent = String(currentSockets.length)
  $('socket-empty-message').textContent = currentSockets.length ? 'No hay sockets que coincidan con la búsqueda.' : 'Aún no tienes sockets registrados.'
  $('socket-empty-action').hidden = currentSockets.length > 0
  renderBotList('bots', 'bots-empty', filtered.filter(socket => matches(socket, socketFilter)), false)
}

$('socket-search').addEventListener('input', renderSocketFilters)
$('socket-filters').addEventListener('click', event => {
  const button = event.target.closest('[data-filter]')
  if (!button) return
  socketFilter = button.dataset.filter
  renderSocketFilters()
})
$('refresh-sockets').addEventListener('click', async () => {
  try { await refreshList(); status('bots-status', 'Sockets actualizados.') }
  catch (error) { status('bots-status', error.message, true) }
})

async function refreshCommandCount() {
  const session = token
  try {
    const commands = await request('/commands')
    if (session === token) $('command-count').textContent = String(commands.length)
  } catch {
    if (session === token) $('command-count').textContent = '—'
  }
}
$('refresh-network').addEventListener('click', () => {
  refreshList().catch(error => status('active-status', error.message, true))
  refreshCommandCount()
})

for (const button of document.querySelectorAll('[data-show-access]')) {
  button.addEventListener('click', () => {
    afterLogin = button.dataset.showAccess === 'shop' ? 'shop-view' : 'active-view'
    setAuthScreen(savedAccounts().length ? 'saved' : 'login')
    window.scrollTo(0, 0)
  })
}
document.querySelector('.brand').addEventListener('click', event => {
  event.preventDefault()
  if (token && !$('dashboard').hidden) showView('active-view')
  else showLogin(false)
  window.scrollTo(0, 0)
})
function toggleTheme() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  applyTheme(theme)
  try { localStorage.setItem('princess-theme', theme) } catch {}
}
$('theme-toggle').addEventListener('click', toggleTheme)
$('account-theme').addEventListener('click', toggleTheme)
for (const button of document.querySelectorAll('[data-toggle-theme]')) button.addEventListener('click', toggleTheme)
$('community-shortcut').addEventListener('click', () => {
  showView('active-view')
  $('community').scrollIntoView({ block: 'center' })
})
$('notifications').addEventListener('click', () => {
  showView('active-view')
  const notices = $('panel-notices')
  if (notices.hidden) {
    status('active-status', 'No tienes avisos pendientes.')
    $('active-status').scrollIntoView({ block: 'center' })
  } else notices.scrollIntoView({ block: 'center' })
})

const wizardTitles = {
  0: ['Elige tu instancia', 'Selecciona el tipo de instancia que deseas activar.'],
  1: ['Elige tu servidor', 'Selecciona la conexión y el servidor donde correrá tu socket.'],
  2: ['Vinculación', 'Ingresa el número del socket y elige cómo vincularlo.'],
  token: ['Verifica tu token', 'Ingresa el token de acceso que recibiste para activar Premium.'],
  3: ['Nombre del socket', 'Ponle un nombre para identificar tu socket.'],
  4: ['Vincula tu socket', 'Ten listo el dispositivo donde utilizas WhatsApp.']
}
const wizardFields = [...document.querySelectorAll('[data-wizard-step]')]
const wizardSteps = () => wizardChoice('wizard-plan') === 'premium' ? ['0', '1', '2', 'token', '3', '4'] : ['0', '1', '2', '3', '4']
let wizardStep = 0
let creatingSocket = false
let verifiedToken = ''

function wizardChoice(name) {
  return $('wizard-form').elements.namedItem(name).value
}
function wizardNumber() {
  return ($('wizard-country').value + $('wizard-phone').value).replace(/[^0-9]/g, '')
}
function showWizardStep(focus = true) {
  closeErrorToast()
  const steps = wizardSteps()
  const current = steps[wizardStep]
  const [title, description] = wizardTitles[current]
  for (const fieldset of wizardFields) {
    fieldset.hidden = current !== fieldset.dataset.wizardStep
    fieldset.disabled = fieldset.hidden
  }
  $('wizard-title').textContent = title
  $('wizard-number').textContent = 'Paso ' + (wizardStep + 1)
  $('wizard-description').textContent = description
  $('wizard-back').hidden = wizardStep === 0
  const premium = wizardChoice('wizard-plan') === 'premium'
  $('wizard-owner-field').hidden = !premium
  $('wizard-owner').disabled = !premium
  $('wizard-save-profile').hidden = current !== '4' || !premium
  $('wizard-next').textContent = current === 'token' ? 'Verificar ◈' : current === '4' ? '↗ Generar vinculación' : 'Continuar →'
  $('wizard-review').textContent = `${$('wizard-name').value.trim()} · +${wizardNumber()} · ${wizardChoice('wizard-method') === 'qr' ? 'Código QR' : 'Código de vinculación'}`
  $('wizard-progress').style.setProperty('--wizard-progress', (100 * wizardStep / (steps.length - 1)) + '%')
  $('wizard-progress').replaceChildren(...steps.map((stepId, index) => {
    const step = document.createElement('li')
    step.textContent = index < wizardStep ? '✓' : String(index + 1)
    step.dataset.stepState = index < wizardStep ? 'done' : index === wizardStep ? 'current' : 'next'
    step.setAttribute('aria-label', `Paso ${index + 1}: ${wizardTitles[stepId][0]}`)
    if (index === wizardStep) step.setAttribute('aria-current', 'step')
    return step
  }))
  if (current === '2') loadCountries().catch(() => {})
  if (focus) $('wizard-title').focus()
}
function openWizard() {
  if (creatingSocket) return
  $('wizard-form').reset()
  selectedCountry = ''
  updateCountryButton()
  clearPhoneError()
  verifiedToken = ''
  wizardStep = 0
  $('wizard-plan-hint').hidden = true
  status('wizard-status')
  showWizardStep(false)
}
$('wizard-form').noValidate = true
$('wizard-form').addEventListener('change', event => {
  if (event.target.name !== 'wizard-plan') return
  $('wizard-token').value = ''
  verifiedToken = ''
  $('wizard-plan-hint').hidden = wizardChoice('wizard-plan') !== 'premium'
  showWizardStep(false)
})
$('wizard-back').addEventListener('click', () => {
  if (!wizardStep || creatingSocket) return
  wizardStep--
  status('wizard-status')
  showWizardStep()
})
$('wizard-token').addEventListener('input', () => { verifiedToken = ''; status('wizard-status') })
$('wizard-token-clear').addEventListener('click', () => {
  $('wizard-token').value = ''
  verifiedToken = ''
  status('wizard-status')
  $('wizard-token').focus()
})
$('wizard-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (creatingSocket) return
  const current = wizardSteps()[wizardStep]
  const fields = wizardFields.find(fieldset => fieldset.dataset.wizardStep === current)
  if ([...fields.querySelectorAll('input:not(:disabled)')].some(input => !input.reportValidity())) return
  if (current === '2') {
    const prefix = $('wizard-country').value.trim().replace(/^\+/, '')
    if (!prefix) return showPhoneError('wizard-country', 'Falta el código de país, por ejemplo 57 para Colombia.')
    if (!/^[1-9]\d{0,2}$/.test(prefix) || (countries && !countries.some(country => country[2] === prefix))) {
      return showPhoneError('wizard-country', 'Elige un código de país válido.')
    }
    if (!/^[0-9 ()-]+$/.test($('wizard-phone').value.trim()) || !/^[1-9]\d{9,14}$/.test(wizardNumber())) {
      return showPhoneError('wizard-phone', numberWarning)
    }
    clearPhoneError()
  }
  if (current === '3' && (!$('wizard-name').value.trim() || /[;,\\]/.test($('wizard-name').value))) {
    return status('wizard-status', 'Indica un nombre sin comas, barras invertidas ni punto y coma.', true)
  }
  status('wizard-status')
  if (current !== 'token' && current !== '4') {
    wizardStep++
    showWizardStep()
    return
  }
  const version = selection
  const number = wizardNumber()
  let created
  creatingSocket = true
  $('wizard-next').disabled = true
  $('wizard-back').disabled = true
  $('wizard-save-profile').disabled = true
  try {
    if (current === 'token') {
      const code = $('wizard-token').value.trim()
      await request('/premium-tokens/verify', { code })
      if (version !== selection || code !== $('wizard-token').value.trim()) return
      verifiedToken = code
      wizardStep++
      showWizardStep()
      return
    }
    const plan = wizardChoice('wizard-plan')
    const method = wizardChoice('wizard-method')
    if (plan === 'premium' && !verifiedToken) {
      wizardStep = wizardSteps().indexOf('token')
      showWizardStep()
      return status('wizard-status', 'Verifica el token Premium para continuar.', true)
    }
    created = await request('', {
      name: $('wizard-name').value, plan,
      ...(plan === 'premium' && { owner: $('wizard-owner').value.trim() || number, premiumToken: verifiedToken })
    })
    verifiedToken = ''
    $('wizard-token').value = ''
    if (version !== selection) return
    if (plan === 'premium' && event.submitter === $('wizard-save-profile')) {
      showProfile(created)
      showView('editor-view')
      status('profile-status', 'Perfil Premium guardado. Ya puedes editar sus comandos o vincular WhatsApp.')
      return
    }
    const paired = await request('/' + created.id + '/pair', { phone: number, method })
    if (version === selection) {
      showProfile(paired)
      showView(paired.plan === 'free' ? 'free-link-view' : 'editor-view')
    }
  } catch (error) {
    if (version !== selection) return
    if (created) {
      showProfile(created)
      const free = created.plan === 'free'
      $(free ? 'free-phone' : 'phone').value = number
      $(free ? 'free-method' : 'pair-method').value = wizardChoice('wizard-method')
      showView(free ? 'free-link-view' : 'editor-view')
      status(free ? 'free-link-status' : 'pair-status', error.message, true)
    } else {
      if (current === '4' && wizardChoice('wizard-plan') === 'premium' && /token Premium/i.test(error.message)) {
        verifiedToken = ''
        wizardStep = wizardSteps().indexOf('token')
        showWizardStep()
      }
      status('wizard-status', error.message, true)
    }
  } finally {
    creatingSocket = false
    $('wizard-next').disabled = false
    $('wizard-back').disabled = false
    $('wizard-save-profile').disabled = false
    if (created && token) refreshList().catch(() => {})
  }
})

const popularCountries = ['CO', 'MX', 'AR', 'PE', 'VE', 'CL', 'EC', 'BO', 'PY', 'UY', 'US', 'ES']
let countries
let countriesRequest
let selectedCountry = ''
function loadCountries() {
  countriesRequest ??= fetch('/countries.json').then(response => {
    if (!response.ok) throw new Error('No pudimos cargar los países. También puedes escribir el código manualmente.')
    return response.json()
  }).then(data => { countries = data }).catch(error => {
    countriesRequest = undefined
    throw error
  })
  return countriesRequest
}
function clearPhoneError() {
  status('wizard-phone-error')
  $('wizard-phone-fields').removeAttribute('data-invalid')
  for (const field of [$('wizard-phone'), $('wizard-country')]) field.removeAttribute('aria-invalid')
}
function showPhoneError(id, message) {
  $('wizard-phone-fields').setAttribute('data-invalid', '')
  $(id).setAttribute('aria-invalid', 'true')
  $(id).focus()
  status('wizard-phone-error', message, true)
}
function updateCountryButton() {
  const country = countries?.find(entry => entry[0] === selectedCountry)
  $('country-open').firstChild.textContent = country ? country[0] + ' ' : '🌐 '
  $('country-open').setAttribute('aria-label', country ? 'Elegir país. Seleccionado: ' + country[1] : 'Elegir país')
}
function renderCountries() {
  const search = $('country-search').value.trim().toLocaleLowerCase('es')
  const words = searchWords(search)
  const numeric = /^\+?\d+$/.test(search) ? search.replace(/^\+/, '') : ''
  const visible = countries.filter(([region, name, code]) => !search || (numeric ? code.startsWith(numeric)
    : region.toLowerCase().startsWith(search) || (words.length > 0 && words.every(word => searchWords(name).some(value => value.startsWith(word))))))
  const results = $('country-results')
  results.replaceChildren()
  results.scrollTop = 0
  $('country-count').textContent = search ? `${visible.length} coincidencias` : `${countries.length} países y territorios`
  function display(title, entries) {
    if (!entries.length) return
    if (title) {
      const heading = document.createElement('h3')
      heading.textContent = title
      results.append(heading)
    }
    for (const [region, name, code] of entries) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'country-result'
      button.setAttribute('aria-pressed', String(selectedCountry === region))
      const initials = document.createElement('span')
      initials.textContent = region
      initials.setAttribute('aria-hidden', 'true')
      const label = document.createElement('strong')
      label.textContent = name
      const prefix = document.createElement('small')
      prefix.textContent = '+' + code
      button.append(initials, label, prefix)
      button.addEventListener('click', () => {
        selectedCountry = region
        $('wizard-country').value = code
        updateCountryButton()
        clearPhoneError()
        closeErrorToast()
        status('wizard-status')
        $('country-dialog').close()
        $('wizard-phone').focus()
      })
      results.append(button)
    }
  }
  if (!search) display('Más usados', popularCountries.map(region => visible.find(country => country[0] === region)).filter(Boolean))
  display(search ? '' : 'Todos los países y territorios', search ? visible : visible.filter(country => !popularCountries.includes(country[0])))
  if (!visible.length) results.textContent = 'No hay países que coincidan con la búsqueda.'
}
$('country-open').addEventListener('click', async () => {
  closeErrorToast()
  const dialog = $('country-dialog')
  $('country-search').value = ''
  $('country-count').textContent = 'Cargando países…'
  $('country-results').replaceChildren()
  dialog.showModal()
  $('country-search').focus()
  try { await loadCountries(); if (dialog.open) renderCountries() }
  catch { if (dialog.open) $('country-count').textContent = 'No pudimos cargar los países. Puedes escribir el código manualmente.' }
})
$('country-search').addEventListener('input', () => { if (countries) renderCountries() })
$('country-close').addEventListener('click', () => $('country-dialog').close())
for (const field of [$('wizard-country'), $('wizard-phone')]) {
  field.addEventListener('input', () => {
    if (field.id === 'wizard-country') {
      selectedCountry = ''
      updateCountryButton()
    }
    if ($('wizard-phone-fields').hasAttribute('data-invalid')) {
      clearPhoneError()
      status('wizard-status')
      closeErrorToast()
    }
  })
}

for (const option of $('shop-options').querySelectorAll('button')) {
  option.addEventListener('click', () => {
    for (const other of $('shop-options').querySelectorAll('button')) other.setAttribute('aria-pressed', String(option === other))
    $('shop-old-price').textContent = '$' + option.dataset.base
    $('shop-discount').textContent = '−' + option.dataset.discount + '%'
    $('shop-price').textContent = '$' + option.dataset.price
    $('shop-duration').textContent = '/ ' + option.dataset.durationLabel
  })
}

let checkoutOrderId
function renderCheckout() {
  const offer = catalog[$('checkout-plan').value]
  $('checkout-product').textContent = offer.name
  $('checkout-period').textContent = offer.period
  $('checkout-total').textContent = formatPrice(offer.cents)
}

function openCheckout(key, payment = false) {
  const selected = catalog[key]
  const options = Object.entries(catalog).filter(([, offer]) => offer.kind === selected.kind)
  $('checkout-options').hidden = options.length === 1 || payment
  $('checkout-plan').replaceChildren(...options.map(([id, offer]) => new Option(`${offer.period} · ${formatPrice(offer.cents)}`, id)))
  $('checkout-plan').value = key
  $('checkout-close').disabled = false
  $('checkout-continue').hidden = false
  $('checkout-continue').disabled = false
  $('checkout-title').textContent = payment ? 'Pago del pedido' : 'Tu carrito'
  $('checkout-payment').hidden = !payment
  $('checkout-email-field').hidden = !payment
  $('checkout-email').disabled = !payment
  $('checkout-email').required = payment
  $('checkout-email').value = ''
  $('checkout-terms-field').hidden = !payment
  $('checkout-terms').disabled = !payment
  $('checkout-terms').required = payment
  $('checkout-terms').checked = false
  $('checkout-continue').textContent = payment ? 'Solicitar instrucciones de pago' : 'Continuar al pago'
  status('checkout-status')
  checkoutOrderId = null
  renderCheckout()
  if (!$('checkout-dialog').open) $('checkout-dialog').showModal()
}

for (const button of document.querySelectorAll('[data-buy-plan]')) {
  button.addEventListener('click', () => {
    const key = button.dataset.buyPlan === 'selected-premium'
      ? $('shop-options').querySelector('[aria-pressed="true"]').dataset.offer
      : button.dataset.buyPlan
    openCheckout(key)
  })
}
$('checkout-plan').addEventListener('change', renderCheckout)
$('checkout-close').addEventListener('click', () => $('checkout-dialog').close())
$('checkout-dialog').addEventListener('cancel', event => {
  if ($('checkout-close').disabled) event.preventDefault()
})
$('checkout-form').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('checkout-continue')
  if (button.disabled || button.hidden) return
  const offer = $('checkout-plan').value
  if (!token) {
    sessionStorage.setItem('princess-checkout', offer)
    $('checkout-dialog').close()
    afterLogin = 'shop-view'
    setAuthScreen(savedAccounts().length ? 'saved' : 'login')
    return
  }
  if ($('checkout-payment').hidden) {
    openCheckout(offer, true)
    return
  }
  button.disabled = true
  $('checkout-close').disabled = true
  checkoutOrderId ??= crypto.randomUUID()
  try {
    const order = await request('/reports', { offer, orderId: checkoutOrderId,
      email: $('checkout-email').value.trim(), acceptTerms: $('checkout-terms').checked })
    $('checkout-title').textContent = 'Pedido pendiente de pago'
    $('checkout-payment').hidden = true
    $('checkout-email-field').hidden = true
    $('checkout-email').disabled = true
    $('checkout-terms-field').hidden = true
    $('checkout-terms').disabled = true
    button.hidden = true
    status('checkout-status', 'Referencia ' + order.id + '. El administrador te contactará por correo con las instrucciones de pago.')
  } catch (error) {
    if (!token) {
      sessionStorage.setItem('princess-checkout', offer)
      $('checkout-dialog').close()
    } else status('checkout-status', error.message, true)
  } finally {
    button.disabled = false
    $('checkout-close').disabled = false
  }
})
for (const tab of document.querySelectorAll('[data-account-tab]')) {
  tab.addEventListener('click', () => {
    for (const other of document.querySelectorAll('[data-account-tab]')) {
      if (other === tab) other.setAttribute('aria-current', 'page')
      else other.removeAttribute('aria-current')
    }
    for (const pane of document.querySelectorAll('[data-account-pane]')) pane.hidden = pane.id !== 'account-' + tab.dataset.accountTab
    $('account-title').textContent = tab.querySelector('span').firstChild.textContent
    $('account-title').focus()
  })
}
const avatarKey = () => 'princess-account-photo:' + (currentAccount?.username ?? 'admin')
function renderAccountPhoto() {
  let avatar
  try { avatar = localStorage.getItem(avatarKey()) } catch {}
  $('account-photo-preview').hidden = !avatar
  $('account-initial').hidden = Boolean(avatar)
  $('clear-account-photo').disabled = !avatar
  if (avatar) $('account-photo-preview').src = avatar
  else $('account-photo-preview').removeAttribute('src')
}
$('account-photo').addEventListener('change', () => {
  const file = $('account-photo').files[0]
  $('account-photo').value = ''
  if (!file) return
  if (file.size > 2_000_000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) return status('account-status', 'Selecciona una imagen JPG, PNG o WebP de hasta 2 MB.', true)
  const key = avatarKey()
  const reader = new FileReader()
  reader.addEventListener('load', () => {
    if (key !== avatarKey() || !token) return
    try { localStorage.setItem(key, reader.result); renderAccountPhoto(); status('account-status') }
    catch { status('account-status', 'No se pudo guardar la foto en este navegador.', true) }
  })
  reader.readAsDataURL(file)
})
$('clear-account-photo').addEventListener('click', () => {
  try { localStorage.removeItem(avatarKey()); renderAccountPhoto() } catch {}
})

const reportNames = {
  problem: 'Reporte de problema', suggestion: 'Sugerencia', premium: 'Solicitud de Premium',
  personalized: 'Compra de socket personalizado', seller: 'Solicitud de acceso de vendedor',
  'seller-quota': 'Compra de cupo adicional de vendedor'
}
let reportKind
for (const reportButton of document.querySelectorAll('[data-report]')) {
  reportButton.addEventListener('click', () => {
    reportKind = reportButton.dataset.report
    $('report-title').textContent = reportNames[reportKind]
    $('report-message').value = reportButton.hasAttribute('data-token-help') ? 'Necesito un token Premium nuevo para mi cuenta.'
      : reportKind === 'seller-quota' ? 'Quiero cotizar cupo adicional para vender. Cantidad de sockets que quiero añadir: ' : ''
    status('report-status')
    $('report-dialog').showModal()
    $('report-message').focus()
  })
}
$('cancel-report').addEventListener('click', () => $('report-dialog').close())
$('report-form').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('report-form').querySelector('[type="submit"]')
  const fromTickets = !$('tickets-view').hidden
  const stayInShop = !$('shop-view').hidden && ['seller', 'seller-quota'].includes(reportKind)
  const output = stayInShop ? 'sales-status' : fromTickets ? 'tickets-status' : 'reports-status'
  button.disabled = true
  try {
    await request('/reports', { kind: reportKind, message: $('report-message').value })
    $('report-dialog').close()
    if (!$('shop-view').hidden && !stayInShop) showView('active-view')
    if (!fromTickets && !stayInShop) $('reports').open = true
    await refreshReports()
    status(output, 'Tu mensaje fue enviado.')
  } catch (error) {
    status($('report-dialog').open ? 'report-status' : output, error.message, true)
  } finally { button.disabled = false }
})
async function refreshReports() {
  const session = token
  const reports = await request('/reports')
  if (session !== token) return
  for (const id of ['report-list', 'ticket-list']) {
    $(id).replaceChildren(...reports.map(report => {
      const item = document.createElement('li')
      const title = document.createElement('strong')
      title.textContent = reportNames[report.kind] + (isAdmin ? ' · ' + report.author : '')
      const message = document.createElement('p')
      message.textContent = report.message
      item.append(title, message)
      return item
    }))
  }
  for (const [id, empty] of [['reports-status', 'Aún no hay reportes.'], ['tickets-status', 'Aún no hay tickets.']]) {
    const current = $(id).textContent
    if (!reports.length || !current || current === empty) status(id, reports.length ? '' : empty)
  }
}
$('reports').addEventListener('toggle', () => {
  if ($('reports').open && token) refreshReports().catch(error => status('reports-status', error.message, true))
})

const helpAnswers = {
  vincular: 'Abre Sockets → Agregar socket y sigue los cinco pasos. En el teléfono, ve a Dispositivos vinculados para escanear el QR o introducir el código.',
  premium: 'Premium conserva los comandos habituales de Princess y elimina el cupo del plan gratis. En Tienda puedes consultar duraciones y solicitar la activación.',
  comandos: 'Escribe .menu en WhatsApp para ver los comandos de Princess. Un socket gratis tiene hasta 10 descargas por día. Algunos comandos requieren Premium.',
  soporte: 'Entra al panel y abre Reportes y sugerencias para enviar un mensaje al administrador.'
}
function setHelp(open) {
  $('help-panel').hidden = !open
  $('help-toggle').setAttribute('aria-expanded', String(open))
  $('help-toggle').textContent = open ? '×' : '✦'
  if (open) $('help-input').focus()
}
function answerHelp(question, topic) {
  const chat = $('help-messages')
  const ask = document.createElement('p')
  ask.className = 'chat-out'
  ask.textContent = question
  const reply = document.createElement('p')
  reply.className = 'chat-in'
  reply.textContent = helpAnswers[topic] || 'Prueba con una pregunta sobre vinculación, comandos, Premium o soporte.'
  chat.append(ask, reply)
  reply.scrollIntoView({ block: 'nearest' })
}
$('help-toggle').addEventListener('click', () => setHelp($('help-panel').hidden))
$('help-close').addEventListener('click', () => { setHelp(false); $('help-toggle').focus() })
$('help-clear').addEventListener('click', () => $('help-messages').replaceChildren())
for (const button of document.querySelectorAll('[data-help]')) button.addEventListener('click', () => setHelp(true))
for (const button of document.querySelectorAll('[data-question]')) {
  button.addEventListener('click', () => answerHelp(button.textContent, button.dataset.question))
}
$('help-form').addEventListener('submit', event => {
  event.preventDefault()
  const question = $('help-input').value.trim()
  if (!question) return
  const words = searchWords(question).join(' ')
  const topic = /vincul|codigo|\bqr\b/.test(words) ? 'vincular' : /premium|plan|pagar/.test(words) ? 'premium' :
    /comando|descarg|sticker/.test(words) ? 'comandos' : /soporte|ayuda|reporte|ticket/.test(words) ? 'soporte' : ''
  answerHelp(question, topic)
  $('help-form').reset()
})
renderSocketFilters()

$('account-settings').querySelector('.settings-grid').append(palette)
$('account-photo-shortcut').addEventListener('click', event => {
  event.preventDefault()
  $('account-photo').click()
})
for (const button of document.querySelectorAll('[data-account-go]')) {
  button.addEventListener('click', () => document.querySelector('[data-account-tab="' + button.dataset.accountGo + '"]').click())
}
let accountAction
for (const [id, action] of [['change-password', 'password'], ['delete-account', 'delete']]) {
  $(id).addEventListener('click', () => {
    accountAction = action
    $('account-form').reset()
    const removing = action === 'delete'
    $('account-dialog-title').textContent = removing ? 'Eliminar cuenta' : 'Cambiar contraseña'
    $('account-dialog-description').textContent = removing
      ? 'Perderás acceso al panel y tus sockets se detendrán. El administrador conservará sus perfiles.'
      : 'Al guardar la nueva contraseña volverás a la pantalla de acceso.'
    $('new-password-field').hidden = removing
    $('new-password').required = !removing
    $('submit-account-action').textContent = removing ? 'Eliminar cuenta' : 'Guardar contraseña'
    status('account-dialog-status')
    $('account-dialog').showModal()
  })
}
$('cancel-account-action').addEventListener('click', () => $('account-dialog').close())
$('account-form').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('submit-account-action')
  button.disabled = true
  try {
    await request('/account', { action: accountAction, currentPassword: $('current-password').value, password: $('new-password').value })
    $('account-dialog').close()
    $('account-form').reset()
    showLogin(accountAction === 'password')
    if (accountAction === 'password') status('login-status', 'Contraseña actualizada.')
  } catch (error) {
    if (!token) $('account-dialog').close()
    else status('account-dialog-status', error.message, true)
  } finally { button.disabled = false }
})

function clearIssuedToken() {
  $('premium-issued').hidden = true
  $('premium-issued-code').textContent = ''
}

function renderPremiumTokens(list, records, manage) {
  list.replaceChildren(...records.map(record => {
    const item = document.createElement('li')
    const description = document.createElement('div')
    const code = document.createElement('strong')
    code.textContent = '•••• ' + record.suffix
    const detail = document.createElement('small')
    const state = record.usedAt ? 'Canjeado' : record.revokedAt ? 'Revocado' : 'Disponible'
    detail.textContent = manage ? record.username + ' · ' + state : state
    description.append(code, detail)
    item.append(description)
    if (manage && !record.usedAt && !record.revokedAt) {
      const revoke = document.createElement('button')
      revoke.className = 'secondary'
      revoke.type = 'button'
      revoke.textContent = 'Revocar'
      revoke.setAttribute('aria-label', 'Revocar token terminado en ' + record.suffix)
      revoke.addEventListener('click', async () => {
        if (!confirm('¿Revocar este token Premium? El código dejará de estar disponible.')) return
        revoke.disabled = true
        try {
          await request('/premium-tokens', { action: 'revoke', id: record.id })
          clearIssuedToken()
          await refreshAdminTokens()
          status('premium-admin-status', 'Token revocado.')
        } catch (error) { status('premium-admin-status', error.message, true) }
        finally { revoke.disabled = false }
      })
      item.append(revoke)
    }
    return item
  }))
}

async function refreshAccountTokens(version) {
  try {
    const records = await request('/premium-tokens')
    if (version !== selection) return
    const own = isAdmin ? records.filter(record => record.username === 'admin') : records
    renderPremiumTokens($('account-tokens'), own, false)
    status('account-tokens-status', own.some(record => !record.usedAt && !record.revokedAt && !record.delivery)
      ? 'Si perdiste el código completo, solicita un reemplazo al administrador.' : '')
  } catch (error) {
    if (version === selection) status('account-tokens-status', error.message, true)
  }
}

async function refreshAdminTokens() {
  const records = await request('/premium-tokens')
  renderPremiumTokens($('premium-admin-list'), records, true)
  status('premium-admin-status', records.length ? '' : 'Aún no se han emitido tokens Premium.')
}

$('premium-admin').addEventListener('toggle', () => {
  if ($('premium-admin').open && isAdmin) {
    refreshAdminTokens().catch(error => status('premium-admin-status', error.message, true))
  } else clearIssuedToken()
})
$('premium-admin-form').addEventListener('submit', async event => {
  event.preventDefault()
  const version = selection
  const button = event.submitter
  button.disabled = true
  clearIssuedToken()
  try {
    const record = await request('/premium-tokens', { username: $('premium-username').value })
    if (version !== selection) return
    $('premium-issued-code').textContent = record.code
    $('premium-issued').hidden = false
    await refreshAdminTokens()
    status('premium-admin-status', 'Token generado para ' + record.username + '.')
  } catch (error) {
    if (version === selection) status('premium-admin-status', error.message, true)
  } finally { button.disabled = false }
})
$('premium-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('premium-issued-code').textContent)
    status('premium-admin-status', 'Token copiado.')
  } catch {
    status('premium-admin-status', 'Selecciona y copia el token manualmente.', true)
  }
})

let saleRequestId = ''
let selectedDelivery

function resetSales() {
  saleRequestId = ''
  selectedDelivery = null
  $('sales-delivery').close()
  $('sales-form').reset()
  $('sales-sent').replaceChildren()
  $('sales-received').replaceChildren()
  $('sales-received-empty').hidden = false
  $('sales-seller').open = false
  $('sales-orders').open = false
  $('sales-loading').hidden = false
  $('seller-access').hidden = true
  $('seller-manage').hidden = true
  $('seller-extra').hidden = true
  $('sales-tools').hidden = true
  status('sales-status')
  status('sales-seller-status')
}

function saleItem(sale, saleWasSent) {
  const item = document.createElement('li')
  const info = document.createElement('div')
  const name = document.createElement('strong')
  name.textContent = sale.name
  const detail = document.createElement('small')
  const price = new Intl.NumberFormat('es', { style: 'currency', currency: sale.currency, maximumFractionDigits: 2 }).format(sale.price / 100)
  const state = sale.usedAt ? 'Activado' : sale.revokedAt ? 'Revocado' : 'Por activar'
  detail.textContent = (saleWasSent ? 'Para ' + sale.username : 'De ' + sale.seller) + ' · ' + price + ' · ' + state
  info.append(name, detail)
  item.append(info)
  if (!saleWasSent && !sale.usedAt && !sale.revokedAt) {
    const activate = document.createElement('button')
    activate.type = 'button'
    activate.className = 'secondary'
    activate.textContent = 'Preparar socket'
    activate.setAttribute('aria-label', 'Preparar socket ' + sale.name)
    activate.addEventListener('click', () => {
      selectedDelivery = sale.id
      $('delivery-name').textContent = sale.name
      $('sales-delivery-form').reset()
      status('delivery-status')
      $('sales-delivery').showModal()
      $('delivery-owner').focus()
    })
    item.append(activate)
  }
  return item
}

async function refreshSales() {
  const session = token
  const version = selection
  const { received, sent, limit, sources } = await request('/sales')
  if (session !== token || version !== selection) return
  const canSell = limit === null || limit > 0
  $('sales-loading').hidden = true
  $('seller-access').hidden = canSell
  $('seller-manage').hidden = !canSell
  $('seller-extra').hidden = limit == null || !canSell
  $('sales-tools').hidden = !canSell
  $('sales-quota').textContent = limit === null ? 'Entregas administradas por Princess.' : `${Math.max(0, limit - sent.length)} disponibles · ${sent.length} de ${limit} sockets entregados.`
  $('sale-submit').disabled = !canSell || (limit !== null && sent.length >= limit)
  const source = $('sale-source')
  const previousSource = source.value
  source.replaceChildren(new Option('Sin diseño anterior', ''), ...sources.map(item => new Option(item.name, item.id)))
  if (sources.some(item => item.id === previousSource)) source.value = previousSource
  $('sales-received').replaceChildren(...received.map(sale => saleItem(sale, false)))
  $('sales-received-empty').hidden = received.length > 0
  if (received.some(sale => !sale.usedAt && !sale.revokedAt)) $('sales-orders').open = true
  $('sales-sent').replaceChildren(...sent.map(sale => saleItem(sale, true)))
}

$('seller-manage').addEventListener('click', () => {
  const sales = $('sales-seller')
  sales.open = true
  sales.querySelector('summary').focus()
})
$('sales-form').addEventListener('input', () => { saleRequestId = '' })
$('sales-form').addEventListener('submit', async event => {
  event.preventDefault()
  const session = token
  const version = selection
  const button = $('sale-submit')
  if (button.disabled) return
  button.disabled = true
  saleRequestId ||= crypto.randomUUID()
  status('sales-seller-status', 'Asignando token…')
  try {
    const sale = await request('/sales', {
      requestId: saleRequestId,
      username: $('sale-buyer').value,
      sourceId: $('sale-source').value,
      name: $('sale-name').value,
      price: Math.round(Number($('sale-price').value) * 100),
      currency: $('sale-currency').value
    })
    if (session !== token || version !== selection) return
    saleRequestId = ''
    $('sales-form').reset()
    button.disabled = false
    status('sales-seller-status', 'Entrega registrada. ' + sale.username + ' puede preparar el socket desde su tienda.')
    await refreshSales()
  } catch (error) {
    if (session === token && version === selection) {
      button.disabled = false
      status('sales-seller-status', error.message, true)
    }
  }
})

$('cancel-delivery').addEventListener('click', () => $('sales-delivery').close())
$('sales-delivery').addEventListener('cancel', event => {
  if ($('cancel-delivery').disabled) event.preventDefault()
})
$('sales-delivery-form').addEventListener('submit', async event => {
  event.preventDefault()
  const session = token
  const version = selection
  const button = $('sales-delivery-form').querySelector('[type="submit"]')
  if (!selectedDelivery || button.disabled) return
  button.disabled = true
  $('cancel-delivery').disabled = true
  try {
    const socket = await request('', {
      plan: 'premium', premiumDelivery: selectedDelivery, owner: $('delivery-owner').value
    })
    if (session !== token || version !== selection) return
    $('sales-delivery').close()
    ++selection
    showProfile(socket)
    showView('editor-view')
    status('profile-status', 'Diseño recibido. Ya puedes vincular WhatsApp o editar sus comandos.')
    refreshList().catch(error => status('profile-status', error.message, true))
  } catch (error) {
    if (session === token && version === selection) status('delivery-status', error.message, true)
  } finally {
    button.disabled = false
    $('cancel-delivery').disabled = false
  }
})

function savedAccounts() {
  try {
    const values = JSON.parse(localStorage.getItem('princess-saved-accounts') || '[]')
    return Array.isArray(values) ? values.filter(name => typeof name === 'string' && /^[a-z0-9][a-z0-9_.-]{2,31}$/i.test(name)).slice(0, 8) : []
  } catch { return [] }
}

function saveAccountNames(names) {
  try { localStorage.setItem('princess-saved-accounts', JSON.stringify(names.slice(0, 8))) }
  catch {}
}

function rememberAccount(username) {
  saveAccountNames([username, ...savedAccounts().filter(name => name !== username)])
}

function resetPasswordVisibility(show = false) {
  $('token').type = show ? 'text' : 'password'
  $('password-peek').setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña')
  $('password-peek').setAttribute('aria-pressed', String(show))
}

function setAuthScreen(screen, username) {
  const accounts = savedAccounts()
  const picker = screen === 'saved' && accounts.length > 0
  closeErrorToast()
  $('landing').hidden = true
  const registration = screen === 'register'
  $('access').hidden = picker || registration
  $('registration').hidden = !registration
  $('saved-access').hidden = !picker
  $('saved-access-back').hidden = accounts.length === 0
  document.body.setAttribute('data-auth-screen', '')
  $('token').value = ''
  resetPasswordVisibility()
  status('login-status')
  if (picker) removeCaptcha()
  else prepareAuthScreen(registration ? 'register' : 'login')
  if (registration) {
    $('register-form').reset()
    status('register-status')
    $('register-username').focus()
    return
  }
  if (!picker) {
    if (username !== undefined) $('username').value = username
    $(username ? 'token' : 'username').focus()
    return
  }
  const items = accounts.map(name => {
    const row = document.createElement('li')
    const choose = document.createElement('button')
    choose.type = 'button'
    choose.className = 'saved-account-choice'
    const avatar = document.createElement('span')
    avatar.className = 'drawer-avatar'
    avatar.setAttribute('aria-hidden', 'true')
    avatar.textContent = name[0].toUpperCase()
    const copy = document.createElement('span')
    const title = document.createElement('strong')
    title.textContent = name
    const description = document.createElement('small')
    description.textContent = 'Perfil guardado'
    copy.append(title, description)
    choose.append(avatar, copy)
    choose.addEventListener('click', () => setAuthScreen('login', name))
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'link-button'
    remove.textContent = 'Quitar'
    remove.setAttribute('aria-label', 'Quitar perfil guardado de ' + name)
    remove.addEventListener('click', () => {
      saveAccountNames(savedAccounts().filter(saved => saved !== name))
      setAuthScreen('saved', '')
    })
    row.append(choose, remove)
    return row
  })
  $('saved-account-list').replaceChildren(...items)
  $('saved-access-title').focus()
}

$('other-account').addEventListener('click', () => setAuthScreen('login', ''))
$('saved-access-back').addEventListener('click', () => setAuthScreen('saved'))
$('password-peek').addEventListener('click', () => resetPasswordVisibility($('token').type === 'password'))
for (const target of document.querySelectorAll('.terms-copy')) target.append($('terms-copy').content.cloneNode(true))
for (const button of document.querySelectorAll('[data-terms]')) {
  button.addEventListener('click', () => $('terms-dialog').showModal())
}
for (const button of document.querySelectorAll('[data-access-help]')) {
  button.addEventListener('click', () => {
    $('access-help-title').textContent = 'Recuperar acceso'
    $('access-help-message').textContent = 'Pide al administrador que restablezca tu contraseña. Si tienes una cuenta de cliente, indícale tu nombre de usuario.'
    $('access-help-dialog').showModal()
  })
}

let chatLoading = false
async function refreshChat() {
  if (chatLoading) return
  chatLoading = true
  const session = token
  try {
    const messages = await request('/chat')
    if (session !== token || $('chat-view').hidden) return
    const list = $('community-messages')
    if (list.lastElementChild?.dataset.messageId === messages.at(-1)?.id && list.children.length === messages.length && messages.length) return
    list.replaceChildren(...messages.map(message => {
      const item = document.createElement('li')
      item.dataset.messageId = message.id
      const title = document.createElement('strong')
      title.textContent = '@' + message.author
      const date = document.createElement('small')
      date.textContent = expirationFormat.format(message.at)
      const body = document.createElement('p')
      body.textContent = message.text
      item.append(title, date, body)
      if (isAdmin) {
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.className = 'link-button danger'
        remove.textContent = 'Retirar mensaje'
        remove.addEventListener('click', async () => {
          if (!confirm('¿Retirar este mensaje del chat?')) return
          remove.disabled = true
          try {
            await request('/chat', { action: 'delete', id: message.id })
            await refreshChat()
          } catch (error) { status('chat-status', error.message, true) }
          finally { remove.disabled = false }
        })
        item.append(remove)
      }
      return item
    }))
    if (messages.length) list.scrollTop = list.scrollHeight
    status('chat-status', messages.length ? '' : 'Aún no hay mensajes.')
  } finally { chatLoading = false }
}
setInterval(() => {
  if (token && !$('chat-view').hidden) refreshChat().catch(error => status('chat-status', error.message, true, true))
}, 4000)
$('community-form').addEventListener('submit', async event => {
  event.preventDefault()
  const button = event.submitter
  button.disabled = true
  try {
    await request('/chat', { text: $('community-message').value })
    $('community-form').reset()
    await refreshChat()
  } catch (error) { status('chat-status', error.message, true) }
  finally { button.disabled = false }
})

let authConfig
let authConfigRequest
let captchaScript
let captchaWidget
let captchaAction
let captchaToken = ''
let oauthStarting = false
const oauthButtons = [...document.querySelectorAll('[data-oauth]')]

function loadAuthConfig() {
  authConfigRequest ??= request('/auth/config').then(config => {
    authConfig = config
    renderOAuthButtons()
    return config
  }).catch(error => {
    authConfigRequest = undefined
    throw error
  })
  return authConfigRequest
}

function renderOAuthButtons() {
  const available = authConfig?.providers ?? []
  for (const button of oauthButtons) button.disabled = oauthStarting || !available.includes(button.dataset.oauth)
  $('auth-providers-status').hidden = available.length === oauthButtons.length
  $('auth-providers-status').textContent = available.length
    ? 'Uno de los proveedores aún no está configurado.'
    : 'El acceso con Google y GitHub aún no está habilitado.'
}

function loadCaptchaScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  captchaScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.addEventListener('load', () => resolve(window.turnstile), { once: true })
    script.addEventListener('error', () => {
      script.remove()
      reject(new Error('No se pudo cargar la verificación de seguridad.'))
    }, { once: true })
    document.head.append(script)
  }).then(api => {
    if (!api) throw new Error('La verificación de seguridad no está disponible.')
    return api
  }).catch(error => {
    captchaScript = undefined
    throw error
  })
  return captchaScript
}

function removeCaptcha() {
  if (captchaWidget !== undefined) window.turnstile?.remove(captchaWidget)
  captchaWidget = undefined
  captchaAction = undefined
  captchaToken = ''
  $('login-captcha').hidden = true
  $('register-captcha').hidden = true
}

function resetCaptcha() {
  captchaToken = ''
  if (captchaWidget !== undefined) window.turnstile?.reset(captchaWidget)
}

function authScreenShowing(action) {
  return !$(action === 'register' ? 'registration' : 'access').hidden
}

async function mountCaptcha(action, sitekey) {
  if (captchaAction === action && captchaWidget !== undefined) return
  const api = await loadCaptchaScript()
  if (!authScreenShowing(action) || (captchaAction === action && captchaWidget !== undefined)) return
  removeCaptcha()
  captchaAction = action
  const container = $(action + '-captcha')
  container.hidden = false
  captchaWidget = api.render(container, {
    sitekey, action, language: 'es', theme: document.documentElement.dataset.theme,
    size: innerWidth < 360 ? 'compact' : 'flexible',
    callback: value => { if (captchaAction === action) captchaToken = value },
    'expired-callback': () => { if (captchaAction === action) captchaToken = '' },
    'error-callback': () => { if (captchaAction === action) captchaToken = ''; return true }
  })
}

async function prepareAuthScreen(action) {
  const output = action === 'register' ? 'register-status' : 'login-status'
  try {
    const config = await loadAuthConfig()
    if (!authScreenShowing(action)) return
    if (action === 'register') {
      $('register-submit').disabled = !config.registration
      $('registration-plan').textContent = `Plan Gratis con ${config.freeSocketLimit} socket durante ${config.freeTrialDays} días.`
      if (!config.registration) status(output, 'El registro público se habilitará cuando esté configurada la verificación de seguridad.')
    }
    if (config.captchaSiteKey) await mountCaptcha(action, config.captchaSiteKey)
  } catch (error) {
    if (authScreenShowing(action)) status(output, error.message, true)
  }
}

async function captchaResponse(action) {
  const config = await loadAuthConfig()
  if (!config.captchaSiteKey) return undefined
  if (captchaAction !== action || captchaWidget === undefined) await mountCaptcha(action, config.captchaSiteKey)
  if (!captchaToken) throw new Error('Completa la verificación de seguridad para continuar.')
  return captchaToken
}

async function startPanelSession(session, password) {
  token = session.admin ? password : session.token
  try {
    await openPanel()
    sessionStorage.setItem('princess-panel-key', token)
  } catch (error) {
    token = ''
    throw error
  }
}

$('open-registration').addEventListener('click', () => setAuthScreen('register'))
$('registration-back').addEventListener('click', () => setAuthScreen('login', ''))
$('register-form').addEventListener('submit', async event => {
  event.preventDefault()
  if ($('register-password').value !== $('register-confirm').value) {
    $('register-confirm').focus()
    return status('register-status', 'Las contraseñas no coinciden.', true)
  }
  const button = $('register-submit')
  button.disabled = true
  try {
    const captcha = await captchaResponse('register')
    const session = await request('/auth/register', {
      username: $('register-username').value, password: $('register-password').value,
      acceptTerms: $('register-terms').checked, captcha
    })
    await startPanelSession(session)
    $('register-form').reset()
    status('register-status')
  } catch (error) {
    status('register-status', error.message, true)
    resetCaptcha()
  } finally { button.disabled = false }
})

const oauthStorage = 'princess-oauth-verifier'
function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
for (const button of oauthButtons) button.addEventListener('click', async () => {
  if (oauthStarting) return
  oauthStarting = true
  renderOAuthButtons()
  try {
    const captcha = await captchaResponse('login')
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    const { url } = await request('/auth/start', { provider: button.dataset.oauth, challenge: base64Url(new Uint8Array(digest)), captcha })
    sessionStorage.setItem(oauthStorage, JSON.stringify({ verifier, afterLogin }))
    window.location.assign(url)
  } catch (error) {
    status('login-status', error.message, true)
    resetCaptcha()
    oauthStarting = false
    renderOAuthButtons()
  }
})

async function resumeAccess() {
  const fragment = new URLSearchParams(location.hash.slice(1))
  if (fragment.has('oauth_exchange') || fragment.has('oauth_error')) {
    history.replaceState(null, '', location.pathname + location.search)
    const saved = sessionStorage.getItem(oauthStorage)
    sessionStorage.removeItem(oauthStorage)
    setAuthScreen('login')
    const errors = {
      cancelled: 'Cancelaste el acceso con el proveedor.',
      expired: 'El acceso venció. Vuelve a iniciarlo.',
      failed: 'El proveedor no pudo confirmar tu cuenta.',
      unavailable: 'El acceso externo no está disponible en este momento.'
    }
    try {
      if (fragment.has('oauth_error')) throw new Error(errors[fragment.get('oauth_error')] ?? 'No se pudo iniciar sesión.')
      const original = saved ? JSON.parse(saved) : null
      if (!original?.verifier) throw new Error('Vuelve a iniciar sesión desde esta pestaña.')
      afterLogin = original.afterLogin === 'shop-view' ? 'shop-view' : 'active-view'
      const session = await request('/auth/exchange', { code: fragment.get('oauth_exchange'), verifier: original.verifier })
      await startPanelSession(session)
    } catch (error) { status('login-status', error.message, true) }
  } else if (token) {
    try { await openPanel() }
    catch (error) {
      showLogin()
      status('login-status', error.message, true)
    }
  }
}
void resumeAccess()
