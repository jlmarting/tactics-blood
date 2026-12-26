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
  let off = 96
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
  const camX = dv.getFloat64(80, true)
  const camY = dv.getFloat64(88, true)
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
    fps, realFps, avgInterval, scale, camX, camY, engineInfo, message, selectedId, effect, tokens,
    grid: (flags & 1) !== 0, colliders: (flags & 2) !== 0, autoFps: (flags & 4) !== 0,
    viewport: (flags & 8) !== 0, ids: (flags & 16) !== 0, debug: (flags & 32) !== 0,
    paused: (flags & 64) !== 0, editMode: (flags & 128) !== 0,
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
  lastSnapshot = s
  return s
}

function formatNum(v) {
  if (!Number.isFinite(v)) return String(v)
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)
}

// ── Editor de escenarios (escritorio) ───────────────────────────────────
let lastSnapshot = null
const editor = {
  open: false,
  model: null,
  selectedId: '',
  partIndex: 0,
  scenes: [],
  undo: [],
  redo: [],
  drag: null,
}

const EDITOR_EFFECTS = ['RND', 'damage', 'spin', 'displace', 'split', 'brick']
const EDITOR_SCENE_DEFAULTS = {
  view_grid: true, view_colliders: false, view_ids: false, debug_mode: false,
  auto_fps: true, viewport_enabled: true, grid_granularity: 50,
}

function setEditorStatus(msg, isError = false) {
  const el = document.getElementById('editor-status')
  if (!el) return
  el.textContent = msg || ''
  el.classList.toggle('error', !!isError)
}

function sceneJsonFromBlood() {
  ensureCap(65536)
  let total = Number(wasm.tactics_scene_json(handle, scratchPtr, scratchCap))
  if (total < 0) throw new Error('tactics_scene_json failed')
  if (total > scratchCap) {
    ensureCap(total)
    total = Number(wasm.tactics_scene_json(handle, scratchPtr, scratchCap))
  }
  return decoder.decode(memBytes(scratchPtr, total))
}

function syncAfterWorldChange() {
  const s = updateUI()
  syncInitialUI(s)
  lastSnapshot = s
}

function refreshEditor() {
  if (!editor.open) return
  try {
    const model = JSON.parse(sceneJsonFromBlood())
    editor.model = model
    const ids = (model.tokens || []).map((t) => t.id)
    if (!editor.selectedId || !ids.includes(editor.selectedId)) {
      editor.selectedId = model.selected && ids.includes(model.selected) ? model.selected : (ids[0] || '')
    }
    renderEditor()
  } catch (err) {
    setEditorStatus('Error leyendo la escena: ' + err.message, true)
  }
}

function applySceneText(text, pushUndo = true) {
  const cam = currentCamera()
  const before = editor.model ? JSON.stringify(editor.model) : null
  const nh = withUtf8(text, (ptr, len) => wasm.tactics_scene_new(ptr, len, performance.now()))
  if (!nh) {
    setEditorStatus('JSON de escena inválido (revisa schema_version y tokens)', true)
    return false
  }
  if (handle) wasm.tactics_free(handle)
  handle = nh
  if (editor.open) wasm.tactics_set_edit_mode(handle, 1)
  applyResize()
  restoreCamera(cam)
  if (pushUndo && before) {
    editor.undo.push(before)
    if (editor.undo.length > 60) editor.undo.shift()
    editor.redo = []
  }
  syncAfterWorldChange()
  if (editor.open) refreshEditor()
  return true
}

function currentCamera() {
  const s = lastSnapshot || readSnapshot()
  return s ? { x: s.camX, y: s.camY } : null
}

// tactics_scene_new crea un World nuevo: la cámara vuelve al centro por defecto.
// Se restaura para no perder el encuadre en cada edición.
function restoreCamera(cam) {
  if (!cam || !wasm || !handle) return
  const s = updateUI()
  const dx = cam.x - s.camX
  const dy = cam.y - s.camY
  if (dx !== 0 || dy !== 0) wasm.tactics_pan_camera(handle, dx, dy)
}

function commitEditor(mutator, okMessage = '') {
  if (!editor.model) return false
  const cam = currentCamera()
  const before = JSON.stringify(editor.model)
  try { mutator(editor.model) } catch (err) {
    setEditorStatus('Cambio inválido: ' + err.message, true)
    return false
  }
  if (editor.selectedId) editor.model.selected = editor.selectedId
  const text = JSON.stringify(editor.model)
  const nh = withUtf8(text, (ptr, len) => wasm.tactics_scene_new(ptr, len, performance.now()))
  if (!nh) {
    setEditorStatus('La escena resultante no es válida (id duplicado/vacío, tipo o valor incorrecto)', true)
    refreshEditor()
    return false
  }
  if (handle) wasm.tactics_free(handle)
  handle = nh
  if (editor.open) wasm.tactics_set_edit_mode(handle, 1)
  applyResize()
  restoreCamera(cam)
  editor.undo.push(before)
  if (editor.undo.length > 60) editor.undo.shift()
  editor.redo = []
  syncAfterWorldChange()
  refreshEditor()
  if (okMessage) setEditorStatus(okMessage)
  return true
}

function selectedEditorToken() {
  if (!editor.model) return null
  return (editor.model.tokens || []).find((t) => t.id === editor.selectedId) || null
}

function selectEditorToken(id, center = true) {
  if (!editor.model || !id) return
  const ok = withUtf8(id, (ptr, len) => wasm.tactics_select_token(handle, ptr, len))
  if (!ok) return
  editor.selectedId = id
  editor.model.selected = id
  editor.partIndex = 0
  if (center) wasm.tactics_center_camera(handle)
  refreshEditor()
}

function undoEditor() {
  if (!editor.undo.length || !editor.model) return
  const cur = JSON.stringify(editor.model)
  const prev = editor.undo.pop()
  editor.redo.push(cur)
  if (applySceneText(prev, false)) setEditorStatus('Deshecho')
}

function redoEditor() {
  if (!editor.redo.length || !editor.model) return
  const cur = JSON.stringify(editor.model)
  const next = editor.redo.pop()
  editor.undo.push(cur)
  if (applySceneText(next, false)) setEditorStatus('Rehecho')
}

function uniqueEditorId(base) {
  const ids = new Set((editor.model && editor.model.tokens ? editor.model.tokens : []).map((t) => t.id))
  if (!ids.has(base)) return base
  let n = 2
  while (ids.has(base + '_' + n)) n++
  return base + '_' + n
}

function viewCenterMap() {
  const s = lastSnapshot || readSnapshot()
  const scale = s.scale || 1
  return {
    x: Math.round((canvas.width / 2) / scale - s.camX),
    y: Math.round((canvas.height / 2) / scale - s.camY),
  }
}

function makeEditorToken(kind, x, y) {
  if (kind === 'collider') {
    return { kind: 'collider', id: uniqueEditorId('block'), x, y, rad: 0, displ: 1,
      src: 'img/concrete_block.png', w: 237, h: 150, health: 1000, radius: 118.5,
      sub: false, collider_enabled: true, selectable: true, view_name: false }
  }
  if (kind === 'shooter') {
    return { kind: 'shooter', id: uniqueEditorId('shooter'), x, y, rad: 0, displ: 5,
      src: 'img/token.png', w: 141, h: 50, health: 1000, radius: 70.5,
      sub: true, collider_enabled: true, selectable: true, view_name: false, bullet_count: 2000 }
  }
  if (kind === 'auto') {
    return { kind: 'auto', id: uniqueEditorId('auto'), x, y, rad: 0, displ: 1,
      src: 'img/token_winter.png', w: 141, h: 50, health: 1000, radius: 70.5,
      sub: false, collider_enabled: true, selectable: true, view_name: false,
      plan: ['up', 'up', 'left', 'up'] }
  }
  if (kind === 'image') {
    return { kind: 'image', id: uniqueEditorId('image'), x, y, rad: 0, displ: 1,
      src: 'img/grass.png', w: 150, h: 100, selectable: false, view_name: false }
  }
  if (kind === 'wire') {
    return { kind: 'wire', id: uniqueEditorId('wire'), x, y, rad: 0, displ: 1,
      points: [{ x: x - 60, y: y - 40 }, { x: x + 60, y: y - 40 }, { x: x + 60, y: y + 40 }, { x: x - 60, y: y + 40 }],
      closed: true, radial: false, color: 'white', message: '', selectable: true, view_name: false }
  }
  if (kind === 'rectangle') {
    return { kind: 'rectangle', id: uniqueEditorId('rect'), x, y, rad: 0, displ: 1,
      w: 120, h: 80, selectable: true, view_name: false }
  }
  return { kind: 'text', id: uniqueEditorId('text'), x, y, msg: 'Texto', color: 'green', view_name: false }
}

function addEditorToken(kind) {
  if (!editor.model) return
  const c = viewCenterMap()
  const t = makeEditorToken(kind, c.x, c.y)
  editor.selectedId = t.id
  commitEditor((m) => { m.tokens.push(t); m.selected = t.id }, 'Añadido ' + t.id + ' (' + kind + ')')
}

function duplicateEditorToken() {
  const t = selectedEditorToken()
  if (!t) return
  const copy = JSON.parse(JSON.stringify(t))
  copy.id = uniqueEditorId(t.id + '_copy')
  copy.x = (copy.x || 0) + 30
  copy.y = (copy.y || 0) + 30
  if (Array.isArray(copy.points)) copy.points = copy.points.map((p) => ({ x: p.x + 30, y: p.y + 30 }))
  // Los pivotes de primer nivel están en coordenadas de mundo: se desplazan con el token.
  if (Array.isArray(copy.parts)) {
    copy.parts = copy.parts.map((p) => (p.parent
      ? p
      : { ...p, pivot: { x: (p.pivot?.x || 0) + 30, y: (p.pivot?.y || 0) + 30 } }))
  }
  editor.selectedId = copy.id
  commitEditor((m) => { m.tokens.push(copy); m.selected = copy.id }, 'Duplicado ' + t.id + ' → ' + copy.id)
}

function deleteEditorToken() {
  const t = selectedEditorToken()
  if (!t) return
  const idx = editor.model.tokens.findIndex((x) => x.id === t.id)
  if (idx < 0) return
  const next = editor.model.tokens[idx + 1] || editor.model.tokens[idx - 1] || null
  editor.selectedId = next ? next.id : ''
  commitEditor((m) => { m.tokens.splice(idx, 1); m.selected = editor.selectedId }, 'Eliminado ' + t.id)
}

function fieldRow(container, label, input) {
  const row = document.createElement('div')
  row.className = 'ed-field'
  const lab = document.createElement('label')
  lab.textContent = label
  row.append(lab, input)
  container.appendChild(row)
}

function textInput(container, label, value, onCommit) {
  const inp = document.createElement('input')
  inp.type = 'text'
  inp.value = value === undefined || value === null ? '' : String(value)
  inp.addEventListener('change', () => onCommit(inp.value))
  fieldRow(container, label, inp)
}

function numberInput(container, label, value, onCommit, step = 'any') {
  const inp = document.createElement('input')
  inp.type = 'number'
  inp.step = step
  inp.value = value === undefined || value === null ? '' : String(value)
  inp.addEventListener('change', () => {
    const v = Number(inp.value)
    if (inp.value.trim() === '' || !Number.isFinite(v)) {
      setEditorStatus(label + ': número inválido', true)
      refreshEditor()
      return
    }
    onCommit(v)
  })
  fieldRow(container, label, inp)
}

function checkInput(container, label, checked, onCommit) {
  const lab = document.createElement('label')
  lab.className = 'ed-check'
  const inp = document.createElement('input')
  inp.type = 'checkbox'
  inp.checked = !!checked
  inp.addEventListener('change', () => onCommit(inp.checked))
  lab.append(inp, document.createTextNode(label))
  container.appendChild(lab)
}

function textAreaInput(container, label, value, onCommit) {
  const wrap = document.createElement('div')
  wrap.className = 'ed-field'
  const lab = document.createElement('label')
  lab.textContent = label
  const ta = document.createElement('textarea')
  ta.value = value === undefined || value === null ? '' : String(value)
  ta.addEventListener('change', () => onCommit(ta.value))
  wrap.append(lab, ta)
  container.appendChild(wrap)
}

function selectInput(container, label, value, options, onCommit) {
  const sel = document.createElement('select')
  for (const opt of options) {
    const o = document.createElement('option')
    o.value = opt.value
    o.text = opt.label
    if (opt.value === value) o.selected = true
    sel.appendChild(o)
  }
  sel.addEventListener('change', () => onCommit(sel.value))
  fieldRow(container, label, sel)
}

function mutateTokenField(key, value) {
  const id = editor.selectedId
  commitEditor((m) => {
    const tok = m.tokens.find((t) => t.id === id)
    if (tok) tok[key] = value
  }, key + ' actualizado')
}

function parsePoints(text) {
  const pts = []
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    const parts = s.split(/[,\s]+/).filter((x) => x.length > 0)
    if (parts.length !== 2) { setEditorStatus('Punto inválido: ' + line, true); refreshEditor(); return null }
    const px = Number(parts[0])
    const py = Number(parts[1])
    if (!Number.isFinite(px) || !Number.isFinite(py)) { setEditorStatus('Punto inválido: ' + line, true); refreshEditor(); return null }
    pts.push({ x: px, y: py })
  }
  return pts
}

// Espejo de W_part en Blood: sirve para resaltar la pieza en el canvas del editor.
function rotateLocal(p, angle) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y }
}

function partWorldFrame(tok, index) {
  const parts = (tok && Array.isArray(tok.parts)) ? tok.parts : []
  const p = parts[index]
  if (!p) return null
  const parentIndex = p.parent ? parts.findIndex((q) => q.name === p.parent) : -1
  const pivot = p.pivot || { x: 0, y: 0 }
  let origin
  let angle
  if (parentIndex < 0) {
    const c = { x: tok.x || 0, y: tok.y || 0 }
    const r = rotateLocal({ x: pivot.x - c.x, y: pivot.y - c.y }, tok.rad || 0)
    origin = { x: c.x + r.x, y: c.y + r.y }
    angle = tok.rad || 0
  } else {
    const pf = partWorldFrame(tok, parentIndex)
    if (!pf) return null
    const r = rotateLocal(pivot, pf.angle)
    origin = { x: pf.x + r.x, y: pf.y + r.y }
    angle = pf.angle
  }
  return { x: origin.x, y: origin.y, angle: angle + (p.rot || 0) }
}

function partWorldPoints(tok, index) {
  const parts = (tok && Array.isArray(tok.parts)) ? tok.parts : []
  const p = parts[index]
  const f = partWorldFrame(tok, index)
  if (!p || !f) return []
  return (p.points || []).map((q) => {
    const r = rotateLocal(q, f.angle)
    return { x: f.x + r.x, y: f.y + r.y }
  })
}

function uniquePartName(parts) {
  let n = parts.length + 1
  const names = new Set(parts.map((p) => p.name))
  while (names.has('part_' + n)) n += 1
  return 'part_' + n
}

function mutatePart(index, patch) {
  const id = editor.selectedId
  commitEditor((m) => {
    const tok = m.tokens.find((x) => x.id === id)
    if (!tok || !Array.isArray(tok.parts)) return
    tok.parts = tok.parts.map((p, i) => (i === index ? { ...p, ...patch } : p))
  }, 'pieza actualizada')
}

function removePart(index) {
  const id = editor.selectedId
  commitEditor((m) => {
    const tok = m.tokens.find((x) => x.id === id)
    if (!tok || !Array.isArray(tok.parts)) return
    tok.parts = tok.parts.filter((_, i) => i !== index)
  }, 'pieza eliminada')
}

function renderPartsProps(root, t) {
  const parts = Array.isArray(t.parts) ? t.parts : []
  const head = document.createElement('div')
  head.className = 'ed-parts-head'
  const title = document.createElement('span')
  title.textContent = 'Piezas (' + parts.length + ')'
  const add = document.createElement('button')
  add.type = 'button'
  add.textContent = '+ pieza'
  add.onclick = () => {
    editor.partIndex = parts.length
    mutateTokenField('parts', [...parts, {
      name: uniquePartName(parts),
      parent: null,
      pivot: { x: t.x || 0, y: t.y || 0 },
      rot: 0,
      points: [],
      closed: true,
      control: 'none',
    }])
  }
  head.append(title, add)
  root.appendChild(head)
  parts.forEach((p, i) => renderPartProps(root, t, parts, p, i))
}

function renderPartProps(root, t, parts, p, i) {
  const box = document.createElement('div')
  box.className = 'ed-part' + (i === editor.partIndex ? ' selected' : '')
  const head = document.createElement('button')
  head.type = 'button'
  head.className = 'ed-part-head'
  head.textContent = (p.name || '(sin nombre)') + (p.parent ? ' · hijo de ' + p.parent : ' · raíz')
  head.onclick = () => { editor.partIndex = i; refreshEditor() }
  box.appendChild(head)
  if (i !== editor.partIndex) { root.appendChild(box); return }
  textInput(box, 'nombre', p.name, (v) => mutatePart(i, { name: v.trim() }))
  const parentOptions = [{ value: '', label: '— raíz (chasis)' }]
  for (const q of parts) {
    if (q.name !== p.name) parentOptions.push({ value: q.name, label: q.name })
  }
  selectInput(box, 'padre', p.parent || '', parentOptions, (v) => mutatePart(i, { parent: v || null }))
  const pivot = p.pivot || { x: 0, y: 0 }
  numberInput(box, 'pivote x', pivot.x, (v) => mutatePart(i, { pivot: { x: v, y: pivot.y } }))
  numberInput(box, 'pivote y', pivot.y, (v) => mutatePart(i, { pivot: { x: pivot.x, y: v } }))
  numberInput(box, 'giro', p.rot || 0, (v) => mutatePart(i, { rot: v }))
  textInput(box, 'color', p.color || 'white', (v) => mutatePart(i, { color: v.trim() || 'white' }))
  selectInput(box, 'control', p.control || 'none', [
    { value: 'none', label: 'ninguno' },
    { value: 'turret', label: 'torreta (Q/E)' },
  ], (v) => mutatePart(i, { control: v }))
  const muzzle = p.muzzle || null
  checkInput(box, 'boca', !!muzzle, (v) => mutatePart(i, v ? { muzzle: { x: 20, y: 0 } } : { muzzle: null }))
  if (muzzle) {
    numberInput(box, 'boca x', muzzle.x, (v) => mutatePart(i, { muzzle: { x: v, y: muzzle.y } }))
    numberInput(box, 'boca y', muzzle.y, (v) => mutatePart(i, { muzzle: { x: muzzle.x, y: v } }))
  }
  textAreaInput(box, 'points (x,y por línea)', (p.points || []).map((q) => `${q.x},${q.y}`).join('\n'), (v) => {
    const pts = parsePoints(v)
    if (pts) mutatePart(i, { points: pts })
  })
  const del = document.createElement('button')
  del.type = 'button'
  del.textContent = 'Eliminar pieza'
  del.onclick = () => removePart(i)
  box.appendChild(del)
  root.appendChild(box)
}

function renderTokenProps() {
  const root = document.getElementById('editor-props')
  if (!root) return
  root.innerHTML = ''
  const t = selectedEditorToken()
  if (!t) {
    const p = document.createElement('p')
    p.textContent = 'Ningún token seleccionado.'
    root.appendChild(p)
    return
  }
  textInput(root, 'id', t.id, (v) => {
    const id = v.trim()
    const old = t.id
    if (!id) { setEditorStatus('El id no puede estar vacío', true); refreshEditor(); return }
    if (id !== old && editor.model.tokens.some((x) => x.id === id)) {
      setEditorStatus('Id duplicado: ' + id, true)
      refreshEditor()
      return
    }
    editor.selectedId = id
    commitEditor((m) => {
      const tok = m.tokens.find((x) => x.id === old)
      if (tok) tok.id = id
      if (m.selected === old) m.selected = id
    }, 'id actualizado')
  })
  if ('x' in t) numberInput(root, 'x', t.x, (v) => mutateTokenField('x', v))
  if ('y' in t) numberInput(root, 'y', t.y, (v) => mutateTokenField('y', v))
  if ('rad' in t) numberInput(root, 'rad', t.rad, (v) => mutateTokenField('rad', v))
  if ('displ' in t) numberInput(root, 'displ', t.displ, (v) => mutateTokenField('displ', v))
  if ('src' in t) textInput(root, 'src', t.src, (v) => mutateTokenField('src', v))
  if ('w' in t) numberInput(root, 'w', t.w, (v) => mutateTokenField('w', v))
  if ('h' in t) numberInput(root, 'h', t.h, (v) => mutateTokenField('h', v))
  if ('health' in t) numberInput(root, 'health', t.health, (v) => mutateTokenField('health', v))
  if ('radius' in t) numberInput(root, 'radius', t.radius, (v) => mutateTokenField('radius', v))
  if ('bullet_count' in t) numberInput(root, 'bullet_count', t.bullet_count, (v) => mutateTokenField('bullet_count', Math.trunc(v)), '1')
  if ('plan' in t) {
    textAreaInput(root, 'plan (comandos)', (t.plan || []).join(' '), (v) => {
      const plan = v.split(/[\s,]+/).map((s) => s.trim()).filter((s) => s.length > 0)
      mutateTokenField('plan', plan)
    })
  }
  if ('points' in t) {
    textAreaInput(root, 'points (x,y por línea)', (t.points || []).map((p) => `${p.x},${p.y}`).join('\n'), (v) => {
      const pts = []
      const lines = v.split(/\r?\n/)
      for (const line of lines) {
        const s = line.trim()
        if (!s) continue
        const parts = s.split(/[,\s]+/).filter((x) => x.length > 0)
        if (parts.length !== 2) { setEditorStatus('Punto inválido: ' + line, true); refreshEditor(); return }
        const px = Number(parts[0])
        const py = Number(parts[1])
        if (!Number.isFinite(px) || !Number.isFinite(py)) { setEditorStatus('Punto inválido: ' + line, true); refreshEditor(); return }
        pts.push({ x: px, y: py })
      }
      mutateTokenField('points', pts)
    })
  }
  if ('message' in t) textInput(root, 'message', t.message, (v) => mutateTokenField('message', v))
  if ('msg' in t) textAreaInput(root, 'msg (;; salto)', t.msg, (v) => mutateTokenField('msg', v))
  if ('color' in t) textInput(root, 'color', t.color || '', (v) => mutateTokenField('color', v.trim() || 'white'))
  for (const key of ['selectable', 'view_name', 'sub', 'collider_enabled', 'closed', 'radial', 'solid']) {
    if (key in t) checkInput(root, key, t[key], (v) => mutateTokenField(key, v))
  }
  if (t.kind === 'wire') renderPartsProps(root, t)
}

function renderSceneProps() {
  const root = document.getElementById('editor-scene-props')
  if (!root || !editor.model) return
  root.innerHTML = ''
  const m = editor.model
  textInput(root, 'name', m.name || '', (v) => commitEditor((x) => { x.name = v }, 'Escena renombrada'))
  selectInput(root, 'effect', m.effect || 'damage', EDITOR_EFFECTS.map((e) => ({ value: e, label: e })),
    (v) => commitEditor((x) => { x.effect = v }, 'Efecto actualizado'))
  const ids = (m.tokens || []).map((t) => t.id)
  const selOpts = [{ value: '', label: '(ninguno)' }].concat(ids.map((id) => ({ value: id, label: id })))
  selectInput(root, 'selected', editor.selectedId || '', selOpts, (v) => {
    if (v) selectEditorToken(v, true)
    else { editor.selectedId = ''; commitEditor((x) => { x.selected = '' }, 'Selección vacía') }
  })
  const cfg = m.config || {}
  numberInput(root, 'grid_granularity', cfg.grid_granularity ?? 50, (v) => commitEditor((x) => {
    x.config = x.config || Object.assign({}, EDITOR_SCENE_DEFAULTS)
    x.config.grid_granularity = v
  }, 'grid_granularity actualizado'))
  for (const key of ['view_grid', 'view_colliders', 'view_ids', 'debug_mode', 'auto_fps', 'viewport_enabled']) {
    checkInput(root, key, cfg[key] !== undefined ? cfg[key] : EDITOR_SCENE_DEFAULTS[key], (v) => commitEditor((x) => {
      x.config = x.config || Object.assign({}, EDITOR_SCENE_DEFAULTS)
      x.config[key] = v
    }, key + ' actualizado'))
  }
}

function renderEditor() {
  if (!editor.open || !editor.model) return
  const m = editor.model
  const count = document.getElementById('editor-count')
  if (count) count.textContent = String((m.tokens || []).length)
  const sel = document.getElementById('editor-scene-list')
  if (sel && m.name) {
    const match = editor.scenes.find((s) => s.id === m.name || s.name === m.name)
    if (match) sel.value = match.id
  }
  const root = document.getElementById('editor-objects')
  if (root) {
    root.innerHTML = ''
    for (const t of m.tokens || []) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'ed-obj' + (t.id === editor.selectedId ? ' selected' : '')
      const left = document.createElement('span')
      left.textContent = t.id
      const right = document.createElement('span')
      right.className = 'kind'
      right.textContent = t.kind
      btn.append(left, right)
      btn.addEventListener('click', () => selectEditorToken(t.id, true))
      root.appendChild(btn)
    }
  }
  renderTokenProps()
  renderSceneProps()
  const undo = document.getElementById('editor-undo')
  const redo = document.getElementById('editor-redo')
  if (undo) undo.disabled = editor.undo.length === 0
  if (redo) redo.disabled = editor.redo.length === 0
}

function openEditor() {
  if (!wasm) return
  editor.open = true
  const panel = document.getElementById('editor-panel')
  if (panel) panel.classList.add('open')
  document.body.classList.add('editor-open')
  wasm.tactics_set_edit_mode(handle, 1)
  editor.selectedId = ''
  editor.partIndex = 0
  refreshEditor()
  setEditorStatus('Editor activo: clic selecciona, arrastrar mueve, arrastrar en vacío o botón derecho panea, rueda zoom.')
}

function closeEditor() {
  if (!editor.open) return
  editor.open = false
  editor.drag = null
  const panel = document.getElementById('editor-panel')
  if (panel) panel.classList.remove('open')
  document.body.classList.remove('editor-open')
  if (wasm) wasm.tactics_set_edit_mode(handle, 0)
  setEditorStatus('')
}

function newEditorScene() {
  const blank = {
    schema_version: 1,
    name: 'nueva',
    effect: 'damage',
    selected: 'one',
    config: Object.assign({}, EDITOR_SCENE_DEFAULTS),
    tokens: [makeEditorToken('shooter', 50, 50)],
  }
  blank.tokens[0].id = 'one'
  blank.selected = 'one'
  if (applySceneText(JSON.stringify(blank), true)) {
    editor.selectedId = 'one'
    refreshEditor()
    setEditorStatus('Escena nueva creada')
  }
}

async function loadManifest() {
  try {
    const resp = await fetch(new URL('../scenes/index.json', import.meta.url), { cache: 'no-cache' })
    if (!resp.ok) throw new Error('HTTP ' + resp.status)
    const data = await resp.json()
    editor.scenes = Array.isArray(data.scenes) ? data.scenes : []
  } catch (err) {
    editor.scenes = []
  }
  const sel = document.getElementById('editor-scene-list')
  if (sel) {
    sel.innerHTML = ''
    for (const sc of editor.scenes) {
      const opt = document.createElement('option')
      opt.value = sc.id
      opt.text = sc.name || sc.id
      sel.appendChild(opt)
    }
  }
}

async function loadManifestScene(id, pushUndo = true, announce = true) {
  const sc = editor.scenes.find((s) => s.id === id) || editor.scenes.find((s) => s.name === id)
  if (!sc) {
    if (announce) setEditorStatus('Escena no encontrada: ' + id, true)
    return false
  }
  try {
    const resp = await fetch(new URL('../' + sc.file, import.meta.url), { cache: 'no-cache' })
    if (!resp.ok) throw new Error('HTTP ' + resp.status)
    const text = await resp.text()
    const ok = applySceneText(text, pushUndo)
    if (ok && announce) setEditorStatus('Escena cargada: ' + (sc.name || sc.id))
    return ok
  } catch (err) {
    if (announce) setEditorStatus('No se pudo cargar ' + id + ': ' + err.message, true)
    return false
  }
}

function exportEditorScene() {
  if (!editor.model) return
  const json = sceneJsonFromBlood()
  const model = JSON.parse(json)
  const name = String(model.name || 'escena').trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'escena'
  const blob = new Blob([JSON.stringify(model, null, 2) + '\n'], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  setEditorStatus('Exportado ' + name + '.json')
}

function bindEditor() {
  const get = (id) => document.getElementById(id)
  const open = get('open-editor')
  if (open) open.onclick = () => { openEditor(); open.blur() }
  const close = get('editor-close')
  if (close) close.onclick = () => closeEditor()
  const play = get('editor-play')
  if (play) play.onclick = () => closeEditor()
  const neu = get('editor-new')
  if (neu) neu.onclick = () => newEditorScene()
  const load = get('editor-load')
  if (load) load.onclick = () => {
    const sel = get('editor-scene-list')
    if (sel && sel.value) loadManifestScene(sel.value, true)
  }
  const exp = get('editor-export')
  if (exp) exp.onclick = () => exportEditorScene()
  const imp = get('editor-import')
  const file = get('editor-file')
  if (imp && file) {
    imp.onclick = () => file.click()
    file.onchange = async (e) => {
      const f = e.target.files && e.target.files[0]
      if (!f) return
      try {
        const text = await f.text()
        if (applySceneText(text, true)) setEditorStatus('Importado: ' + f.name)
      } catch (err) {
        setEditorStatus('Error importando: ' + err.message, true)
      }
      e.target.value = ''
    }
  }
  const undo = get('editor-undo')
  if (undo) undo.onclick = () => undoEditor()
  const redo = get('editor-redo')
  if (redo) redo.onclick = () => redoEditor()
  const dup = get('editor-duplicate')
  if (dup) dup.onclick = () => duplicateEditorToken()
  const del = get('editor-delete')
  if (del) del.onclick = () => deleteEditorToken()
  for (const btn of document.querySelectorAll('#editor-add button[data-add]')) {
    btn.onclick = () => addEditorToken(btn.dataset.add)
  }
}

function editorMapPoint(clientX, clientY, s) {
  const rect = canvas.getBoundingClientRect()
  const snap = s || lastSnapshot || readSnapshot()
  const scale = snap.scale || 1
  return {
    x: (clientX - rect.left) / scale - snap.camX,
    y: (clientY - rect.top) / scale - snap.camY,
  }
}

function distPointSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax
  const aby = by - ay
  const den = abx * abx + aby * aby
  if (den === 0) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * abx + (py - ay) * aby) / den
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby))
}

function hitTestToken(t, x, y) {
  if (!t) return false
  if (t.kind === 'wire') {
    const pts = t.points || []
    if (pts.length === 0) return Math.hypot(x - (t.x || 0), y - (t.y || 0)) <= 16
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      if (t.closed === false && i === pts.length - 1) break
      if (distPointSegment(x, y, a.x, a.y, b.x, b.y) <= 12) return true
    }
    return Math.hypot(x - (t.x || 0), y - (t.y || 0)) <= 16
  }
  if (t.kind === 'rectangle') {
    const dx = x - (t.x || 0)
    const dy = y - (t.y || 0)
    const rad = -(t.rad || 0)
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad)
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad)
    return Math.abs(lx) <= (t.w || 0) / 2 && Math.abs(ly) <= (t.h || 0) / 2
  }
  if (t.kind === 'text') {
    const lines = String(t.msg || '').split(';;')
    const maxLen = Math.max(1, ...lines.map((l) => l.length))
    const width = maxLen * 8
    const height = Math.max(1, lines.length) * 15
    return x >= (t.x || 0) && x <= (t.x || 0) + width && y >= (t.y || 0) - 12 && y <= (t.y || 0) - 12 + height
  }
  const r = Math.max(t.radius || 0, (t.w || 0) / 2, (t.h || 0) / 2, 16)
  return Math.hypot(x - (t.x || 0), y - (t.y || 0)) <= r
}

function hitTestEditor(x, y) {
  if (!editor.model) return null
  const toks = editor.model.tokens || []
  for (let i = toks.length - 1; i >= 0; i--) {
    if (hitTestToken(toks[i], x, y)) return toks[i]
  }
  return null
}

function bindEditorCanvas() {
  canvas.addEventListener('pointerdown', (e) => {
    if (!editor.open || e.pointerType === 'touch') return
    if (e.button === 1 || e.button === 2) {
      editor.drag = { mode: 'pan', lastX: e.clientX, lastY: e.clientY, pointerId: e.pointerId }
      try { canvas.setPointerCapture(e.pointerId) } catch (_) {}
      e.preventDefault()
      return
    }
    if (e.button !== 0) return
    const pt = editorMapPoint(e.clientX, e.clientY)
    const hit = hitTestEditor(pt.x, pt.y)
    if (hit) {
      selectEditorToken(hit.id, false)
      editor.drag = { mode: 'move', lastX: e.clientX, lastY: e.clientY, pointerId: e.pointerId, before: JSON.stringify(editor.model) }
    } else {
      editor.drag = { mode: 'pan', lastX: e.clientX, lastY: e.clientY, pointerId: e.pointerId }
    }
    try { canvas.setPointerCapture(e.pointerId) } catch (_) {}
    e.preventDefault()
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!editor.open || !editor.drag || editor.drag.pointerId !== e.pointerId) return
    const dx = e.clientX - editor.drag.lastX
    const dy = e.clientY - editor.drag.lastY
    if (dx === 0 && dy === 0) return
    editor.drag.lastX = e.clientX
    editor.drag.lastY = e.clientY
    const s = lastSnapshot || readSnapshot()
    const scale = s.scale || 1
    if (editor.drag.mode === 'move') {
      wasm.tactics_edit_move_selected(handle, dx / scale, dy / scale)
    } else {
      wasm.tactics_pan_camera(handle, dx / scale, dy / scale)
    }
  })
  const endDrag = (e) => {
    if (!editor.open || !editor.drag || (e.pointerId !== undefined && editor.drag.pointerId !== e.pointerId)) return
    const d = editor.drag
    editor.drag = null
    try { canvas.releasePointerCapture(d.pointerId) } catch (_) {}
    if (d.mode === 'move') {
      refreshEditor()
      if (d.before && editor.model) {
        const after = JSON.stringify(editor.model)
        if (after !== d.before) {
          editor.undo.push(d.before)
          if (editor.undo.length > 60) editor.undo.shift()
          editor.redo = []
          renderEditor()
        }
      }
    }
  }
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)
  canvas.addEventListener('contextmenu', (e) => { if (editor.open) e.preventDefault() })
  canvas.addEventListener('wheel', (e) => {
    if (!editor.open) return
    e.preventDefault()
    wasm.tactics_zoom(handle, e.deltaY < 0 ? 0.1 : -0.1)
    applyResize()
  }, { passive: false })
}

function editorSelectionBounds(t) {
  if (!t) return null
  if (t.kind === 'wire' && Array.isArray(t.points) && t.points.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const p of t.points) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    }
    return { minX: minX - 8, minY: minY - 8, maxX: maxX + 8, maxY: maxY + 8 }
  }
  if (t.kind === 'text') {
    const lines = String(t.msg || '').split(';;')
    const maxLen = Math.max(1, ...lines.map((l) => l.length))
    return { minX: (t.x || 0) - 4, minY: (t.y || 0) - 16, maxX: (t.x || 0) + maxLen * 8 + 4, maxY: (t.y || 0) - 12 + Math.max(1, lines.length) * 15 }
  }
  const r = Math.max(t.radius || 0, (t.w || 0) / 2, (t.h || 0) / 2, 16)
  return { minX: (t.x || 0) - r, minY: (t.y || 0) - r, maxX: (t.x || 0) + r, maxY: (t.y || 0) + r }
}

function drawEditorOverlay() {
  if (!editor.open || !editor.model || !lastSnapshot || !ctx) return
  const t = selectedEditorToken()
  const b = editorSelectionBounds(t)
  if (!b) return
  const s = lastSnapshot
  const scale = s.scale || 1
  const x = (b.minX + s.camX) * scale
  const y = (b.minY + s.camY) * scale
  const w = (b.maxX - b.minX) * scale
  const h = (b.maxY - b.minY) * scale
  ctx.save()
  ctx.setLineDash([6, 4])
  ctx.lineWidth = 2
  ctx.strokeStyle = '#7df9ff'
  ctx.strokeRect(x, y, w, h)
  const part = (t.kind === 'wire' && Array.isArray(t.parts)) ? t.parts[editor.partIndex] : null
  if (part) {
    const pts = partWorldPoints(t, editor.partIndex)
    if (pts.length) {
      ctx.setLineDash([])
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffd166'
      ctx.beginPath()
      ctx.moveTo((pts[0].x + s.camX) * scale, (pts[0].y + s.camY) * scale)
      for (let i = 1; i < pts.length; i++) ctx.lineTo((pts[i].x + s.camX) * scale, (pts[i].y + s.camY) * scale)
      if (part.closed !== false) ctx.closePath()
      ctx.stroke()
      const f = partWorldFrame(t, editor.partIndex)
      if (f) {
        ctx.strokeStyle = '#ff6b6b'
        ctx.beginPath()
        ctx.arc((f.x + s.camX) * scale, (f.y + s.camY) * scale, 5, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
  }
  ctx.restore()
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
  bindFlag('wireCreate', 7)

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

function isTypingTarget(el) {
  if (!el) return false
  const tag = (el.tagName || '').toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true
}

function wireCreationOn() {
  const s = lastSnapshot || readSnapshot()
  return !!(s && (s.flags & 256))
}

function canvasPointFromEvent(e) {
  const rect = canvas.getBoundingClientRect()
  const s = lastSnapshot || readSnapshot()
  const scale = (s && s.scale) || 1
  return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale }
}

// Clic sobre el campo de batalla: con «Crear wires» añade un vértice; si no, la torreta
// apunta al puntero mientras se mantiene pulsado (el motor gira por tick).
function bindPointerAim() {
  let aimPointer = null
  canvas.addEventListener('pointerdown', (e) => {
    if (editor.open || (e.button !== undefined && e.button !== 0)) return
    if (wireCreationOn()) {
      canvasClickAt(e.clientX, e.clientY)
      return
    }
    aimPointer = e.pointerId
    const p = canvasPointFromEvent(e)
    wasm.tactics_aim(handle, p.x, p.y, 1)
    try { canvas.setPointerCapture(e.pointerId) } catch (_) {}
  })
  canvas.addEventListener('pointermove', (e) => {
    if (editor.open || aimPointer !== e.pointerId || !wasm) return
    const p = canvasPointFromEvent(e)
    wasm.tactics_aim(handle, p.x, p.y, 1)
  })
  const stopAim = (e) => {
    if (aimPointer === null || (e && e.pointerId !== undefined && e.pointerId !== aimPointer)) return
    aimPointer = null
    if (wasm) wasm.tactics_aim(handle, 0, 0, 0)
  }
  canvas.addEventListener('pointerup', stopAim)
  canvas.addEventListener('pointercancel', stopAim)
  canvas.addEventListener('pointerleave', stopAim)
}

function bindInput() {
  // WASD/flechas mueven, Q/E giran la torreta: todo lo resuelve el motor cada tick.
  document.onkeydown = (e) => {
    if (isTypingTarget(e.target)) return
    wasm.tactics_key_down(handle, downCode(e))
  }
  document.onkeyup = (e) => wasm.tactics_key_up(handle, downCode(e))
  document.addEventListener('keypress', (e) => wasm.tactics_key_press(handle, pressCode(e)))
  bindPointerAim()
  window.onresize = () => applyResize()
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => applyResize())
}

function frame() {
  try {
    const now = performance.now()
    const drew = wasm.tactics_tick(handle, now)
    if (drew > 0) {
      drawFrame()
      drawEditorOverlay()
    }
    updateUI()
  } catch (err) {
    fail(err)
  }
  requestAnimationFrame(frame)
}

async function main() {
  const resp = await fetch(new URL('../tactics.wasm', import.meta.url), { cache: 'no-cache' })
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
  bindEditor()
  bindEditorCanvas()
  for (const src of IMAGE_ASSETS) ensureImage(src)
  await loadManifest()
  const params = new URLSearchParams(window.location.search)
  const wantScene = params.get('scene')
  if (wantScene) {
    const ok = await loadManifestScene(wantScene, false, false)
    if (!ok) setEditorStatus('No se pudo cargar ?scene=' + wantScene + '; se usa general', true)
  }
  // First logic/render tick happens on the next animation frame; populate DOM first.
  const first = updateUI()
  syncInitialUI(first)
  lastSnapshot = first
  window.__tactics = {
    exports: wasm,
    get handle() { return handle },
    snapshot: () => readSnapshot(),
    sceneJson: () => sceneJsonFromBlood(),
    editor: () => editor,
  }
  requestAnimationFrame(frame)
  // Let one rendered frame land before the load event (helps screenshot/smoke harnesses).
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

try {
  await main()
} catch (err) {
  fail(err)
}
