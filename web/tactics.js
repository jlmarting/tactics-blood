// Web host for the Blood + WASM tactics port.
// Keeps the original DOM/CSS/canvas and forwards events to the `tactics_*` wasm ABI.

const FONTS = ['sans-serif', 'serif', 'Arial']
const EFFECTS = ['RND', 'damage', 'spin', 'displace', 'split', 'brick']
const EFFECT_CODE = { RND: 1, damage: 2, spin: 3, displace: 4, split: 5, brick: 6 }
const IMAGE_ASSETS = [
  'img/token.png',
  'img/token_winter.png',
  'img/grass.png',
  'img/concrete_block.png',
  'img/brick001_32x20.png',
]

let wasm = null
let handle = 0n
let canvas = null
let ctx = null
let scratchPtr = 0
let scratchCap = 0
let lastTokenSig = ''
const images = new Map()
const decoder = new TextDecoder()

function fail(err) {
  console.error(err)
  const el = document.getElementById('scene-message')
  if (el) el.innerText = 'ERROR: ' + (err && err.message ? err.message : String(err))
}

function rgba(c) {
  const r = (c >>> 24) & 255
  const g = (c >>> 16) & 255
  const b = (c >>> 8) & 255
  const a = (c & 255) / 255
  return `rgba(${r},${g},${b},${a})`
}

function ensureCap(bytes) {
  if (scratchCap >= bytes && scratchPtr) return
  if (scratchPtr) wasm.blood_free(scratchPtr, scratchCap)
  let next = 4096
  while (next < bytes) next *= 2
  scratchPtr = wasm.blood_alloc(next, 16) >>> 0
  if (!scratchPtr) throw new Error('wasm allocation failed')
  scratchCap = next
}

function memBytes(ptr, len) {
  return new Uint8Array(wasm.memory.buffer, ptr, len)
}

function memView(ptr, len) {
  return new DataView(wasm.memory.buffer, ptr, len)
}

function withUtf8(text, fn) {
  const bytes = new TextEncoder().encode(text)
  const ptr = wasm.blood_alloc(bytes.length || 1, 1) >>> 0
  if (!ptr) throw new Error('wasm allocation failed')
  memBytes(ptr, bytes.length).set(bytes)
  try {
    return fn(ptr, bytes.length)
  } finally {
    wasm.blood_free(ptr, bytes.length || 1)
  }
}

function ensureImage(src) {
  let img = images.get(src)
  if (!img) {
    img = new Image()
    img.src = src
    images.set(src, img)
  }
  return img
}

function applyResize() {
  if (!canvas || !wasm) return
  const vv = window.visualViewport
  const w = vv ? vv.width : window.innerWidth
  const h = vv ? vv.height : window.innerHeight
  canvas.width = Math.max(1, Math.floor(w))
  canvas.height = Math.max(1, Math.floor(h * 0.95))
  wasm.tactics_resize(handle, canvas.width, canvas.height)
}

function canvasClickAt(clientX, clientY) {
  const rect = canvas.getBoundingClientRect()
  wasm.tactics_canvas_click(handle, clientX - rect.left, clientY - rect.top)
}

function bindTouchControls() {
  const root = document.getElementById('touch-controls')
  if (!root || !wasm) return
  for (const btn of root.querySelectorAll('.touch-btn[data-key]')) {
    const key = Number(btn.dataset.key)
    const active = new Set()
    const press = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      e.preventDefault()
      if (!active.has(e.pointerId)) {
        active.add(e.pointerId)
        wasm.tactics_key_down(handle, key)
      }
      try { btn.setPointerCapture(e.pointerId) } catch (_) {}
      btn.classList.add('pressed')
    }
    const release = (e) => {
      if (!active.has(e.pointerId)) return
      active.delete(e.pointerId)
      if (active.size === 0) {
        wasm.tactics_key_up(handle, key)
        btn.classList.remove('pressed')
      }
    }
    btn.addEventListener('pointerdown', press)
    btn.addEventListener('pointerup', release)
    btn.addEventListener('pointercancel', release)
    btn.addEventListener('lostpointercapture', release)
    btn.addEventListener('contextmenu', (e) => e.preventDefault())
    btn.addEventListener('dragstart', (e) => e.preventDefault())
  }
}

let lastTouchTap = 0
let canvasTouchStart = null

function readSnapshot() {
  ensureCap(4096)
  let total = Number(wasm.tactics_snapshot(handle, scratchPtr, scratchCap))
  if (total < 0) throw new Error('tactics_snapshot failed')
  if (total > scratchCap) {
    ensureCap(total)
    total = Number(wasm.tactics_snapshot(handle, scratchPtr, scratchCap))
  }
  const b = memBytes(scratchPtr, total)
  const dv = memView(scratchPtr, total)
  let off = 80
  const readStr = (len) => {
    const s = decoder.decode(b.subarray(off, off + len))
    off += len
    return s
  }
  const totalTokens = dv.getUint32(0, true)
  const renderCount = dv.getUint32(4, true)
  const selectableCount = dv.getUint32(8, true)
  const selectedPresent = dv.getUint32(12, true) !== 0
  const selectedIndex = dv.getInt32(16, true)
  const flags = dv.getUint32(20, true)
  const engineLen = dv.getUint32(24, true)
  const messageLen = dv.getUint32(28, true)
  const selectedIdLen = dv.getUint32(32, true)
  const effectLen = dv.getUint32(36, true)
  const fps = dv.getFloat64(40, true)
  const realFps = dv.getFloat64(48, true)
  const avgInterval = dv.getFloat64(56, true)
  const scale = dv.getFloat64(64, true)
  const engineInfo = readStr(engineLen)
  const message = readStr(messageLen)
  const selectedId = readStr(selectedIdLen)
  const effect = readStr(effectLen)
  const tokens = []
  for (let i = 0; i < selectableCount; i++) {
    const len = dv.getUint32(off, true)
    off += 4
    tokens.push(readStr(len))
  }
  return {
    totalTokens, renderCount, selectableCount, selectedPresent, selectedIndex, flags,
    fps, realFps, avgInterval, scale, engineInfo, message, selectedId, effect, tokens,
    grid: (flags & 1) !== 0, colliders: (flags & 2) !== 0, autoFps: (flags & 4) !== 0,
    viewport: (flags & 8) !== 0, ids: (flags & 16) !== 0, debug: (flags & 32) !== 0,
    paused: (flags & 64) !== 0,
  }
}

function drawFrame() {
  let total = Number(wasm.tactics_render(handle, scratchPtr, scratchCap))
  if (total < 0) return
  if (total > scratchCap) {
    ensureCap(total)
    total = Number(wasm.tactics_render(handle, scratchPtr, scratchCap))
  }
  const b = memBytes(scratchPtr, total)
  const dv = memView(scratchPtr, total)
  const cmdCount = dv.getUint32(0, true)
  const stringsLen = dv.getUint32(4, true)
  const scale = dv.getFloat64(8, true)
  const strBase = 32 + cmdCount * 80
  const text = (off, len) => decoder.decode(b.subarray(strBase + off, strBase + off + len))

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.scale(scale, scale)

  for (let i = 0; i < cmdCount; i++) {
    const o = 32 + i * 80
    const op = dv.getUint32(o, true)
    const color = dv.getUint32(o + 4, true)
    const color2 = dv.getUint32(o + 8, true)
    const flags = dv.getUint32(o + 12, true)
    const x = dv.getFloat64(o + 16, true)
    const y = dv.getFloat64(o + 24, true)
    const a = dv.getFloat64(o + 32, true)
    const bb = dv.getFloat64(o + 40, true)
    const rad = dv.getFloat64(o + 48, true)
    const lw = dv.getFloat64(o + 56, true)
    const textOff = dv.getUint32(o + 64, true)
    const textLen = dv.getUint32(o + 68, true)
    if (op === 1) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(a, bb)
      ctx.strokeStyle = rgba(color)
      ctx.lineWidth = lw
      ctx.stroke()
    } else if (op === 2) {
      ctx.fillStyle = rgba(color)
      ctx.fillRect(x, y, a, bb)
    } else if (op === 3) {
      ctx.beginPath()
      ctx.arc(x, y, a, 0, Math.PI * 2, false)
      ctx.strokeStyle = rgba(color)
      ctx.fillStyle = rgba(color2)
      ctx.lineWidth = lw
      if (flags & 2) ctx.stroke()
      if (flags & 1) ctx.fill()
    } else if (op === 4) {
      ctx.font = `${a}px ${FONTS[Math.trunc(bb)] || 'sans-serif'}`
      ctx.fillStyle = rgba(color)
      ctx.fillText(text(textOff, textLen), x, y)
    } else if (op === 5) {
      const src = text(textOff, textLen)
      const img = ensureImage(src)
      if (img.complete && img.naturalWidth > 0) {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(rad)
        ctx.drawImage(img, -a / 2, -bb / 2)
        ctx.restore()
      }
    }
  }
  ctx.restore()
  void stringsLen
}

function reloadTokenSelector(s) {
  const sel = document.getElementById('tokens')
  if (!sel) return
  sel.innerHTML = ''
  for (const id of s.tokens) {
    const opt = document.createElement('option')
    opt.value = id
    opt.text = id
    if (id === s.selectedId) opt.selected = true
    sel.appendChild(opt)
  }
}

function updateUI() {
  const s = readSnapshot()
  const infoTokens = document.getElementById('info-tokens')
  if (infoTokens) infoTokens.innerText = `TOKENS: [${s.totalTokens} total / ${s.renderCount} render]`
  const infoFps = document.getElementById('info-fps')
  if (infoFps) infoFps.innerText = `FPS: [${formatNum(s.fps)} cfg / ${formatNum(s.realFps)} real]`
  const infoCycle = document.getElementById('info-cycle')
  if (infoCycle) infoCycle.innerText = `Ciclo: [${Math.round(1000 / s.fps)}ms cfg / ${Math.round(s.avgInterval)}ms real]`
  const infoEngine = document.getElementById('info-engine')
  if (infoEngine) infoEngine.innerText = `Log: ${s.engineInfo}`
  const sceneMsg = document.getElementById('scene-message')
  if (sceneMsg) sceneMsg.innerText = s.message
  const sig = s.selectedId + '\u0001' + s.tokens.join('\u0001')
  if (sig !== lastTokenSig) {
    lastTokenSig = sig
    reloadTokenSelector(s)
  }
  return s
}

function formatNum(v) {
  if (!Number.isFinite(v)) return String(v)
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)
}

function bindUI() {
  const get = (id) => document.getElementById(id)
  const bindFlag = (id, opt) => {
    const el = get(id)
    if (!el) return
    el.onchange = () => { wasm.tactics_set_option(handle, opt, el.checked ? 1 : 0); el.blur() }
  }
  bindFlag('lines', 0)
  bindFlag('colliders', 1)
  bindFlag('autoFPS', 2)
  bindFlag('viewport', 3)
  bindFlag('collision', 4)
  bindFlag('ids', 5)
  bindFlag('debug', 6)

  const stop = get('stopAutomat')
  if (stop) stop.onclick = () => { wasm.tactics_stop_go(handle); stop.blur() }
  const zoomin = get('zoomin')
  if (zoomin) zoomin.onclick = () => { wasm.tactics_zoom(handle, 0.1); applyResize(); zoomin.blur() }
  const zoomout = get('zoomout')
  if (zoomout) zoomout.onclick = () => { wasm.tactics_zoom(handle, -0.1); applyResize(); zoomout.blur() }

  const tokens = get('tokens')
  if (tokens) {
    tokens.onmousedown = () => { reloadTokenSelector(readSnapshot()) }
    tokens.onchange = () => {
      const val = tokens.value
      const ok = withUtf8(val, (ptr, len) => wasm.tactics_select_token(handle, ptr, len))
      if (ok) tokens.blur()
    }
  }
  const lastTokens = (s) => {
    lastTokenSig = s.selectedId + '\u0001' + s.tokens.join('\u0001')
  }

  const effects = get('effects')
  if (effects) {
    effects.innerHTML = ''
    for (const name of EFFECTS) {
      const opt = document.createElement('option')
      opt.value = name
      opt.text = name
      effects.appendChild(opt)
    }
    effects.onchange = () => {
      const code = EFFECT_CODE[effects.value] || 2
      wasm.tactics_set_effect(handle, code)
      effects.blur()
    }
  }

  const toggleInfo = get('toggle-info')
  const infoPanel = get('info-panel')
  if (toggleInfo && infoPanel) {
    toggleInfo.onclick = () => {
      infoPanel.classList.toggle('folded')
      toggleInfo.innerText = infoPanel.classList.contains('folded') ? '▲' : '▼'
    }
  }
  const toggleSide = get('toggle-side')
  const sidePanel = get('side-panel')
  if (toggleSide && sidePanel) {
    toggleSide.onclick = () => {
      sidePanel.classList.toggle('folded')
      toggleSide.innerText = sidePanel.classList.contains('folded') ? '◀' : '▶'
    }
  }
}

function syncInitialUI(s) {
  const get = (id) => document.getElementById(id)
  const set = (id, v) => { const el = get(id); if (el) el.checked = v }
  set('lines', s.grid)
  set('colliders', s.colliders)
  set('autoFPS', s.autoFps)
  set('viewport', s.viewport)
  set('ids', s.ids)
  set('debug', s.debug)
  const effects = get('effects')
  if (effects) effects.value = s.effect || 'damage'
  reloadTokenSelector(s)
  lastTokenSig = s.selectedId + '\u0001' + s.tokens.join('\u0001')
}

function downCode(e) {
  if (e.keyCode) return e.keyCode
  if (e.key === 'ArrowLeft') return 37
  if (e.key === 'ArrowUp') return 38
  if (e.key === 'ArrowRight') return 39
  if (e.key === 'ArrowDown') return 40
  if (e.key === ' ') return 32
  return 0
}

function pressCode(e) {
  let code = e.keyCode || e.charCode || e.which
  if (!code && e.key && e.key.length === 1) code = e.key.charCodeAt(0)
  return code || 0
}

function bindInput() {
  document.onkeydown = (e) => wasm.tactics_key_down(handle, downCode(e))
  document.onkeyup = (e) => wasm.tactics_key_up(handle, downCode(e))
  document.addEventListener('keypress', (e) => wasm.tactics_key_press(handle, pressCode(e)))
  canvas.addEventListener('click', (e) => {
    if (Date.now() - lastTouchTap < 600) return
    canvasClickAt(e.clientX, e.clientY)
  })
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return
    canvasTouchStart = { id: e.pointerId, x: e.clientX, y: e.clientY }
  })
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch' || !canvasTouchStart || canvasTouchStart.id !== e.pointerId) return
    const dx = e.clientX - canvasTouchStart.x
    const dy = e.clientY - canvasTouchStart.y
    canvasTouchStart = null
    if (dx * dx + dy * dy > 144) return
    lastTouchTap = Date.now()
    canvasClickAt(e.clientX, e.clientY)
  })
  canvas.addEventListener('pointercancel', (e) => {
    if (canvasTouchStart && canvasTouchStart.id === e.pointerId) canvasTouchStart = null
  })
  window.onresize = () => applyResize()
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => applyResize())
}

function frame() {
  try {
    const now = performance.now()
    const drew = wasm.tactics_tick(handle, now)
    if (drew > 0) drawFrame()
    updateUI()
  } catch (err) {
    fail(err)
  }
  requestAnimationFrame(frame)
}

async function main() {
  const resp = await fetch(new URL('../tactics.wasm', import.meta.url))
  const bytes = await resp.arrayBuffer()
  const { instance } = await WebAssembly.instantiate(bytes, {})
  wasm = instance.exports
  if (typeof wasm.__wasm_call_ctors === 'function') wasm.__wasm_call_ctors()
  canvas = document.getElementById('tactics')
  ctx = canvas.getContext('2d')
  handle = wasm.tactics_new(0, 0, performance.now())
  if (!handle) throw new Error('tactics_new failed')
  applyResize()
  bindUI()
  bindInput()
  bindTouchControls()
  for (const src of IMAGE_ASSETS) ensureImage(src)
  // First logic/render tick happens on the next animation frame; populate DOM first.
  const first = updateUI()
  syncInitialUI(first)
  window.__tactics = { exports: wasm, handle, snapshot: () => readSnapshot() }
  requestAnimationFrame(frame)
  // Let one rendered frame land before the load event (helps screenshot/smoke harnesses).
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

try {
  await main()
} catch (err) {
  fail(err)
}
