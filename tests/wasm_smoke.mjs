// Node smoke test for tactics.wasm: ABI, tick, display list, snapshot and input.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bytes = readFileSync(join(root, 'tactics.wasm'))
const { instance } = await WebAssembly.instantiate(bytes, {})
const e = instance.exports
if (typeof e.__wasm_call_ctors === 'function') e.__wasm_call_ctors()

const dec = new TextDecoder()
const enc = new TextEncoder()

function assert(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg)
}

function alloc(n) {
  const p = e.blood_alloc(Math.max(n, 1), 16) >>> 0
  assert(p !== 0, 'blood_alloc')
  return p
}

function withBytes(text, fn) {
  const b = enc.encode(text)
  const p = alloc(b.length || 1)
  new Uint8Array(e.memory.buffer, p, b.length).set(b)
  try { return fn(p, b.length) } finally { e.blood_free(p, b.length || 1) }
}

let scratch = alloc(65536)
let scratchCap = 65536
function ensureCap(n) {
  if (scratchCap >= n) return
  e.blood_free(scratch, scratchCap)
  let next = 65536
  while (next < n) next *= 2
  scratch = alloc(next)
  scratchCap = next
}

function snapshot(h) {
  let n = Number(e.tactics_snapshot(h, scratch, scratchCap))
  assert(n >= 80, 'snapshot size')
  if (n > scratchCap) { ensureCap(n); n = Number(e.tactics_snapshot(h, scratch, scratchCap)) }
  const b = new Uint8Array(e.memory.buffer, scratch, n)
  const dv = new DataView(e.memory.buffer, scratch, n)
  const u32 = (o) => dv.getUint32(o, true)
  const f64 = (o) => dv.getFloat64(o, true)
  let off = 96
  const str = (len) => { const s = dec.decode(b.subarray(off, off + len)); off += len; return s }
  const out = {
    totalTokens: u32(0), renderCount: u32(4), selectableCount: u32(8),
    selectedPresent: u32(12) !== 0, selectedIndex: dv.getInt32(16, true), flags: u32(20),
    fps: f64(40), realFps: f64(48), avgInterval: f64(56), scale: f64(64),
    camX: f64(80), camY: f64(88),
  }
  out.engineInfo = str(u32(24))
  out.message = str(u32(28))
  out.selectedId = str(u32(32))
  out.effect = str(u32(36))
  out.tokens = []
  for (let i = 0; i < out.selectableCount; i++) {
    const len = u32(off); off += 4
    out.tokens.push(str(len))
  }
  return out
}

function render(h) {
  let n = Number(e.tactics_render(h, scratch, scratchCap))
  assert(n >= 32, 'render size')
  if (n > scratchCap) { ensureCap(n); n = Number(e.tactics_render(h, scratch, scratchCap)) }
  const b = new Uint8Array(e.memory.buffer, scratch, n)
  const dv = new DataView(e.memory.buffer, scratch, n)
  const cmdCount = dv.getUint32(0, true)
  const stringsLen = dv.getUint32(4, true)
  const scale = dv.getFloat64(8, true)
  const strBase = 32 + cmdCount * 80
  assert(32 + cmdCount * 80 + stringsLen === n, 'render layout size')
  const opCounts = {}
  const images = []
  const texts = []
  for (let i = 0; i < cmdCount; i++) {
    const o = 32 + i * 80
    const op = dv.getUint32(o, true)
    opCounts[op] = (opCounts[op] || 0) + 1
    const off = dv.getUint32(o + 64, true)
    const len = dv.getUint32(o + 68, true)
    if (op === 5) images.push(dec.decode(b.subarray(strBase + off, strBase + off + len)))
    if (op === 4) texts.push(dec.decode(b.subarray(strBase + off, strBase + off + len)))
  }
  return { n, cmdCount, scale, opCounts, images, texts }
}

assert(e.tactics_abi_version() === 2, 'abi version')
assert(e.tactics_tick(123n, 0) === -1, 'invalid handle tick')
assert(Number(e.tactics_snapshot(123n, scratch, scratchCap)) === -1, 'invalid handle snapshot')

const h = e.tactics_new(0, 0, 0)
assert(h !== 0n, 'new handle')
e.tactics_resize(h, 800, 600)
assert(e.tactics_tick(h, 20) === 1, 'first tick renders')
const r0 = render(h)
assert(r0.cmdCount > 100, 'render has many commands')
assert(r0.opCounts[5] > 0, 'images drawn')
for (const asset of ['img/token.png', 'img/token_winter.png', 'img/grass.png', 'img/concrete_block.png', 'img/brick001_32x20.png']) {
  assert(r0.images.includes(asset), 'image asset ' + asset)
}
const s0 = snapshot(h)
assert(s0.totalTokens === 213, 'general token count 213, got ' + s0.totalTokens)
assert(s0.selectableCount === 7, 'selectable count 7, got ' + s0.selectableCount)
assert(s0.selectedPresent && s0.selectedId === 'one', 'player selected')
assert(s0.effect === 'damage', 'default effect damage')
assert(s0.tokens.includes('one') && s0.tokens.includes('auto1') && s0.tokens.includes('block1'), 'selectable ids')
assert(s0.renderCount === 213, 'render count 213')
assert((s0.flags & 1) !== 0 && (s0.flags & 8) !== 0 && (s0.flags & 4) !== 0, 'initial flags')
assert(e.tactics_tick(h, 30) === 0, 'throttled tick before 16.67ms')
assert(e.tactics_tick(h, 40) === 1, 'second render after 16.67ms')

// Movement command updates engine info and moves without self-collision.
e.tactics_key_down(h, 38)
assert(e.tactics_tick(h, 60) === 1, 'tick with move')
const sMove = snapshot(h)
assert(sMove.engineInfo.includes('scene.move -> up'), 'engine info move: ' + sMove.engineInfo)
e.tactics_key_up(h, 38)

// Toggle view colliders and ids; render picks up circles and labels.
e.tactics_set_option(h, 1, 1)
e.tactics_set_option(h, 5, 1)
assert(e.tactics_tick(h, 80) === 1, 'tick with options')
const r1 = render(h)
assert((r1.opCounts[3] || 0) > 0, 'collider circles rendered')
assert(r1.texts.length > 0, 'id/health labels rendered')
const sOpt = snapshot(h)
assert((sOpt.flags & 2) !== 0 && (sOpt.flags & 16) !== 0, 'option flags')

// Select another token, fire, and see a projectile enter the world.
const selected = withBytes('auto1', (p, len) => e.tactics_select_token(h, p, len))
assert(selected === 1, 'select auto1')
assert(snapshot(h).selectedId === 'auto1', 'auto1 selected')
assert(withBytes('one', (p, len) => e.tactics_select_token(h, p, len)) === 1, 'select one again')
e.tactics_key_down(h, 32)
assert(e.tactics_tick(h, 100) === 1, 'tick firing')
assert(e.tactics_tick(h, 120) === 1, 'tick after firing')
const sFire = snapshot(h)
assert(sFire.totalTokens === 214, 'bullet added, got ' + sFire.totalTokens)
e.tactics_key_up(h, 32)

// Effects, zoom, stop/go.
e.tactics_set_effect(h, 5)
assert(snapshot(h).effect === 'split', 'effect split')
e.tactics_zoom(h, -0.1)
assert(Math.abs(snapshot(h).scale - 0.9) < 1e-9, 'zoom scale 0.9')
e.tactics_stop_go(h)
assert((snapshot(h).flags & 64) !== 0, 'paused flag')

// Editor de wires (opción «Crear wires»): click dos puntos y pulsar 'n'.
e.tactics_set_option(h, 7, 1)
e.tactics_canvas_click(h, 100, 100)
e.tactics_canvas_click(h, 200, 100)
e.tactics_key_press(h, 110)
e.tactics_set_option(h, 7, 0)
const sEdit = snapshot(h)
assert(sEdit.totalTokens === 215, 'wire added by editor, got ' + sEdit.totalTokens)
assert(sEdit.selectedId.startsWith('wiretoken'), 'editor selects new wire: ' + sEdit.selectedId)

// Rectangles scenario through the bytes slice parameter.
const h2 = withBytes('rectangles', (p, len) => e.tactics_new(p, len, 0))
assert(h2 !== 0n, 'rectangles handle')
e.tactics_resize(h2, 640, 480)
assert(e.tactics_tick(h2, 20) === 1, 'rect tick')
const sRect = snapshot(h2)
assert(sRect.totalTokens === 3, 'rectangles tokens 3')
assert(sRect.selectedId === 'one', 'rectangles selected one')
const rRect = render(h2)
assert(rRect.images.includes('img/token.png'), 'rectangles player image')
assert(e.tactics_free(h2) === 1, 'free h2')


function sceneJson(h) {
  let n = Number(e.tactics_scene_json(h, scratch, scratchCap))
  assert(n > 0, 'scene json size')
  if (n > scratchCap) { ensureCap(n); n = Number(e.tactics_scene_json(h, scratch, scratchCap)) }
  return dec.decode(new Uint8Array(e.memory.buffer, scratch, n))
}

assert(e.tactics_scene_new(0, 0, 0) === 0n, 'invalid scene json returns 0')

// Scene JSON files and editor ABI.
const ejemploText = readFileSync(join(root, 'scenes/ejemplo.json'), 'utf8')
const hEj = withBytes(ejemploText, (p, len) => e.tactics_scene_new(p, len, 0))
assert(hEj !== 0n, 'ejemplo scene handle')
e.tactics_resize(hEj, 800, 600)
assert(e.tactics_tick(hEj, 20) === 1, 'ejemplo tick')
const sEj = snapshot(hEj)
assert(sEj.totalTokens === 7, 'ejemplo tokens 7, got ' + sEj.totalTokens)
assert(sEj.selectedId === 'hero', 'ejemplo selected hero')
const ejScene = JSON.parse(sceneJson(hEj))
assert(ejScene.schema_version === 1 && ejScene.name === 'ejemplo', 'ejemplo json header')
assert(ejScene.tokens.length === 7, 'ejemplo json tokens 7')
const kinds = new Set(ejScene.tokens.map((t) => t.kind))
for (const k of ['shooter', 'collider', 'auto', 'image', 'wire', 'rectangle', 'text']) {
  assert(kinds.has(k), 'ejemplo kind ' + k)
}
// Edit mode: move selected token, pan camera, center camera.
e.tactics_set_edit_mode(hEj, 1)
const sEd = snapshot(hEj)
assert((sEd.flags & 128) !== 0, 'edit mode flag')
const beforeHero = JSON.parse(sceneJson(hEj)).tokens.find((t) => t.id === 'hero')
assert(e.tactics_edit_move_selected(hEj, 10, -5) === 1, 'edit move selected')
const afterHero = JSON.parse(sceneJson(hEj)).tokens.find((t) => t.id === 'hero')
assert(afterHero.x === beforeHero.x + 10 && afterHero.y === beforeHero.y - 5, 'edit move coordinates')
const camBefore = snapshot(hEj)
e.tactics_pan_camera(hEj, 25, -15)
const camAfter = snapshot(hEj)
assert(camAfter.camX === camBefore.camX + 25 && camAfter.camY === camBefore.camY - 15, 'pan camera')
e.tactics_center_camera(hEj)
const camCentered = snapshot(hEj)
assert(Math.abs(camCentered.camX - (800 / (2 * camCentered.scale) - afterHero.x)) < 1e-6, 'center camera x')
e.tactics_set_edit_mode(hEj, 0)
assert((snapshot(hEj).flags & 128) === 0, 'edit mode off')
assert(e.tactics_free(hEj) === 1, 'free ejemplo')


const generalText = readFileSync(join(root, 'scenes/general.json'), 'utf8')
const hGen = withBytes(generalText, (p, len) => e.tactics_scene_new(p, len, 0))
assert(hGen !== 0n, 'general json handle')
e.tactics_resize(hGen, 800, 600)
e.tactics_tick(hGen, 20)
const sGen = snapshot(hGen)
assert(sGen.totalTokens === 213 && sGen.selectedId === 'one', 'general json loads 213 tokens')
assert(e.tactics_free(hGen) === 1, 'free general json')


// Escena del tanque: piezas jerárquicas, giro por ABI y disparo desde la boca.
const tankText = readFileSync(join(root, 'scenes/tanque.json'), 'utf8')
const hTank = withBytes(tankText, (p, len) => e.tactics_scene_new(p, len, 0))
assert(hTank !== 0n, 'tanque handle')
e.tactics_resize(hTank, 800, 600)
assert(e.tactics_tick(hTank, 20) === 1, 'tanque tick')
const tankScene = JSON.parse(sceneJson(hTank))
const tankDoc = tankScene.tokens.find((t) => t.id === 'tank')
const partByName = (parts, name) => parts.find((p) => p.name === name)
const turretOf = (parts) => partByName(parts, 'turret')
assert(tankDoc.parts.length === 3, 'tanque parts 3, got ' + tankDoc.parts.length)
assert(partByName(tankDoc.parts, 'barrel').parent === 'turret', 'barrel parent turret')
assert(turretOf(tankDoc.parts).control === 'turret', 'turret control')
assert(partByName(tankDoc.parts, 'morro').parent === null, 'nose hangs from the hull')
assert(partByName(tankDoc.parts, 'barrel').muzzle.x === 70, 'barrel muzzle')
const rootBefore = JSON.stringify(tankDoc.points)
assert(withBytes('tank', (p, len) => e.tactics_part_rotate(hTank, p, len, 0.5)) === 1, 'part rotate')
const rotated = JSON.parse(sceneJson(hTank)).tokens.find((t) => t.id === 'tank')
assert(Math.abs(turretOf(rotated.parts).rot - 0.5) < 1e-9, 'turret rot 0.5, got ' + turretOf(rotated.parts).rot)
assert(JSON.stringify(rotated.points) === rootBefore, 'chassis points unchanged by turret rotation')
assert(withBytes('ghost', (p, len) => e.tactics_part_rotate(hTank, p, len, 0.1)) === 0, 'part rotate unknown token')
const tankBeforeFire = snapshot(hTank).totalTokens
e.tactics_key_down(hTank, 32)
assert(e.tactics_tick(hTank, 40) === 1, 'tanque fire tick')
assert(e.tactics_tick(hTank, 60) === 1, 'tanque tick after fire')
const tankAfterFire = snapshot(hTank).totalTokens
assert(tankAfterFire === tankBeforeFire + 1, 'tanque fires a bullet, got ' + tankAfterFire)
e.tactics_key_up(hTank, 32)
assert(e.tactics_free(hTank) === 1, 'free tanque')

// Ratón: apuntar la torreta y puerta del editor de vértices.
const hAim = withBytes(tankText, (p, len) => e.tactics_scene_new(p, len, 0))
assert(hAim !== 0n, 'aim handle')
e.tactics_resize(hAim, 800, 600)
e.tactics_tick(hAim, 20)
const camAim = snapshot(hAim)
const turretTarget = 200 - camAim.camX
e.tactics_aim(hAim, turretTarget, 300 - camAim.camY + 200, 1)
e.tactics_tick(hAim, 40)
e.tactics_tick(hAim, 60)
const aimedOnce = turretOf(JSON.parse(sceneJson(hAim)).tokens.find((t) => t.id === 'tank').parts).rot
assert(Math.abs(aimedOnce) > 0, 'aim turns the turret, got ' + aimedOnce)
for (let i = 0; i < 60; i++) e.tactics_tick(hAim, 60 + i)
const aimed = turretOf(JSON.parse(sceneJson(hAim)).tokens.find((t) => t.id === 'tank').parts).rot
e.tactics_aim(hAim, 0, 0, 0)
const beforeStop = turretOf(JSON.parse(sceneJson(hAim)).tokens.find((t) => t.id === 'tank').parts).rot
e.tactics_tick(hAim, 200)
const afterStop = turretOf(JSON.parse(sceneJson(hAim)).tokens.find((t) => t.id === 'tank').parts).rot
assert(Math.abs(afterStop - beforeStop) < 1e-9, 'aim stops on release')
assert(aimed >= aimedOnce, 'aim keeps turning the same way')
// Puerta de «Crear wires»: apagada, el clic no añade vértices.
const tokensBeforeClick = snapshot(hAim).totalTokens
e.tactics_canvas_click(hAim, 100, 100)
e.tactics_key_press(hAim, 110)
assert(snapshot(hAim).totalTokens === tokensBeforeClick, 'clicks do not create wires when disabled')
e.tactics_set_option(hAim, 7, 1)
assert((snapshot(hAim).flags & 256) !== 0, 'wire creation flag')
e.tactics_canvas_click(hAim, 100, 100)
e.tactics_key_press(hAim, 110)
assert(snapshot(hAim).totalTokens === tokensBeforeClick + 1, 'wire created when enabled')
e.tactics_set_option(hAim, 7, 0)
assert((snapshot(hAim).flags & 256) === 0, 'wire creation flag off')
assert(e.tactics_free(hAim) === 1, 'free aim')


assert(e.tactics_free(h) === 1, 'free h')
assert(e.tactics_free(h) === 0, 'double free returns 0')
e.blood_free(scratch, scratchCap)

console.log('ok wasm smoke: general=213 tokens, render commands=' + r0.cmdCount + ', rect=3, tanque=piezas, scenes/editor ok')
