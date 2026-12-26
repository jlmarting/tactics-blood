# Arquitectura y contrato WASM

## Visión general

El estado del juego es un `World` (struct Blood en `src/world.blood`, sin `needs`) guardado
en un handle opaco de `std.hot` (`try_box_new<World>`). El host JS no contiene lógica de
juego: llama a `tactics_tick` en cada `requestAnimationFrame`, pinta la display list que
devuelve `tactics_render` y rellena el DOM con `tactics_snapshot`.

## ABI (`src/abi.blood`)

Todas las exportaciones usan el prefijo `tactics_*` (`ffi: Ffi { symbols: ["tactics_*"] }`).
Los slices `[u8]` cruzan como `(ptr, len)` y las cadenas son UTF-8 (se decodifican con
pérdida; para ejemplos/escenarios desconocidos se cae a `general`).

| Export | Firma JS (wasm) | Qué hace |
|---|---|---|
| `tactics_abi_version` | `() -> u32` | versión 2 |
| `tactics_new` | `(buildPtr, buildLen, nowMs: f64) -> u64` | crea `World` y escenario (`""`/`general`/`rectangles`); devuelve handle o 0 |
| `tactics_free` | `(handle: u64) -> u32` | libera el handle (1 ok, 0 inválido) |
| `tactics_tick` | `(handle, nowMs: f64) -> i32` | lógica cada 16 ms, render cuando toca; 1 si repintar, -1 handle inválido |
| `tactics_render` | `(handle, outPtr, outLen) -> i64` | copia la display list (devuelve bytes totales; copia `min(total, cap)`) |
| `tactics_snapshot` | `(handle, outPtr, outLen) -> i64` | copia el snapshot UI con el mismo contrato |
| `tactics_resize` | `(handle, width: f64, height: f64)` | actualiza el tamaño lógico (el host ajusta `canvas.width/height`) |
| `tactics_key_down/key_up/key_press` | `(handle, keyCode: u32)` | teclado: movimiento/disparo y editor (`n`=110, `d`=100, `s`=115) |
| `tactics_canvas_click` | `(handle, x: f64, y: f64)` | añade punto de trazado (coordenadas relativas al canvas) |
| `tactics_set_option` | `(handle, option: u32, value: u32)` | 0 rejilla, 1 colisionadores, 2 autoFPS, 3 viewport, 4 colisión del seleccionado, 5 IDs/salud, 6 debug |
| `tactics_stop_go` | `(handle)` | alterna `pause` (pausa lógica) |
| `tactics_zoom` | `(handle, delta: f64)` | suma escala y limita a `[0.1, 10]` |
| `tactics_select_token` | `(handle, ptr, len) -> u32` | selecciona token por id (cualquiera, no solo seleccionables); 1 si existe |
| `tactics_set_effect` | `(handle, effect: u32)` | 1 RND, 2 damage, 3 spin, 4 displace, 5 split, 6 brick |
| `tactics_scene_new` | `(sceneJsonPtr, sceneJsonLen, nowMs: f64) -> u64` | crea un `World` desde `SceneDoc` JSON (0 si inválido/versión incorrecta/id duplicado) |
| `tactics_scene_json` | `(handle, outPtr, outLen) -> i64` | serializa el `World` actual a JSON de escena (mismo contrato de buffer) |
| `tactics_set_edit_mode` | `(handle, on: u32)` | modo edición: sin lógica ni seguimiento de cámara, render activo |
| `tactics_edit_move_selected` | `(handle, dx: f64, dy: f64) -> u32` | traslada token seleccionado (y sus puntos en wire/rectangle) |
| `tactics_pan_camera` | `(handle, dx: f64, dy: f64)` | desplaza la cámara en coordenadas de mapa |
| `tactics_center_camera` | `(handle)` | centra la cámara en el token seleccionado |
| `tactics_part_rotate` | `(handle, idPtr, idLen, delta: f64) -> u32` | gira la pieza `control: "turret"` del token; 1 si giró, 0 si el token no existe o no tiene torreta |

Runtime: `blood_alloc(n, align)` / `blood_free(ptr, n)` para buffers del host;
`__wasm_call_ctors()` se invoca una vez si está presente. Un handle inválido devuelve
`-1` en tick/render/snapshot y 0 en `free`/`select_token`, sin trapar.

## Display list (`tactics_render`)

Poco endian, todo con `u32`/`f64` (IEEE-754 little-endian):

```
cabecera 32 B:
  u32 cmd_count
  u32 strings_len
  f64 scale
  f64 cam_x
  f64 cam_y
cmd_count registros de 80 B:
  u32 op            0 = línea, 2 = rect relleno, 3 = círculo, 4 = texto, 5 = imagen
  u32 color         RGBA empaquetado (r<<24|g<<16|b<<8|a)
  u32 color2        relleno del círculo (collider)
  u32 flags         círculo: bit 0 fill, bit 1 stroke
  f64 x, y, a, b, rad, line_width
  u32 text_off, text_len   (offset/longitud en el blob de strings)
  f64 aux
blob de strings (strings_len B)
```

El host hace `setTransform` identidad, borra y rellena de negro, aplica `ctx.scale(scale)` y
ejecuta las órdenes: líneas (`moveTo/lineTo/stroke`), rects (`fillRect`), círculos
(`arc` + `stroke` y/o `fill` en ese orden), textos (`ctx.font = size + family`, `fillText`)
e imágenes (`translate/rotate/drawImage(img, -w/2, -h/2)`). Las coordenadas ya incluyen la
cámara (`x + cam_x`), igual que el original.

## Snapshot (`tactics_snapshot`)

```
cabecera 96 B:
  u32 total_tokens, render_count, selectable_count, selected_present
  i32 selected_index
  u32 flags (bit0 rejilla, bit1 colisionadores, bit2 autoFPS, bit3 viewport,
            bit4 ids, bit5 debug, bit6 pausa, bit7 modo edición)
  u32 engine_len, message_len, selected_id_len, effect_len
  f64 fps, real_fps, avg_interval, scale
  u32 reserved0, reserved1
  f64 cam_x, cam_y
cadenas: engineInfo, message, selectedId, effectName
por cada token seleccionable: u32 id_len + id UTF-8
```

## Paridad y correcciones

Se replican las constantes y fórmulas del original (`~/Proyectos/html/tactics`, rama
`refactor-260425` en `81e563c`): `Math.round` vía `floor(x + 0.5)`, giro de 10° por paso,
normalización de radianes, `getVectors` con cierre de lazo, `Vector.intersection` con
slopes infinitos/NaN, colisión segmento-círculo, `moveWithCollision` con rollback, plan de
`AutoToken` (pop del final + unshift al frente), recarga de 90 ms, alcance 1000, efecto
`brick` (4 tokens `newbrick`), escenario `general` (213 tokens en el mismo orden), escenario
`rectangles`, editor y telemetría de auto-FPS.

Correcciones mínimas declaradas (defectos del original):

1. **Auto-colisión** — `Collider.getCollisions` incluía el propio colisionador (bloqueaba
   todo movimiento y mataba balas al salir). El port excluye el token que se mueve.
2. **`RND`** — como propiedad de función llamada desde la bala perdía `this`; ahora se
   despacha por nombre (`damage`, `spin` o `damage` uniforme).
3. **`Rectangle`** — el cuarto vértice del wire repetía el primero; ahora cierra el
   rectángulo (`x-w/2, y+h/2`).
4. **Stop/Go** — `scene.pause` no lo consultaba el motor; ahora pausa resolver/automat.
5. **Ver IDs / Salud** — `scene.config.viewIds` no llegaba a los tokens; ahora activa
   etiquetas y barras de salud.
6. **Zoom** — limitado a `[0.1, 10]` para evitar la singularidad de escala 0.
7. **Determinismo** — PRNG xorshift64* en `World` en lugar de `Math.random`; tiempo
   inyectado (`now_ms`) en lugar de `performance.now`/`setTimeout`.

## Verificación

```sh
blood check src/ && blood lint src/ && blood test src/
blood build tactics-blood --emit cdylib --target wasm32-unknown-unknown -o tactics.wasm
node tests/wasm_smoke.mjs
```

Resultado esperado: `ok: check`, `0 lint findings`, 56/56 tests, `ok wasm smoke ...`
(general=213 tokens, 243 comandos de render en el estado inicial, rectangles=3,
scenes/editor ok).

## Editor de escenarios y formato JSON

`src/scene_doc.blood` define `SceneDoc`/`SceneConfigDoc`/`ScenePtDoc` y el enum `TokenDoc`
con `@derive(std.Json)` y `@std.Json(tag: "kind", rename_all: "snake_case")`: variantes
`image`, `collider`, `shooter`, `auto`, `wire`, `rectangle`, `text`. `scene_doc_from_world`
serializa (omitiendo puntos/proyectiles/balas de runtime) y `scene_doc_to_world` valida
(`schema_version: 1`, ids no vacíos y únicos) y reconstruye el `World`; los helpers
`scene_json_from_world`/`scene_world_from_json` alimentan la ABI. Las escenas versionadas
viven en `scenes/` (`index.json` + `general.json`, `rectangles.json`, `ejemplo.json`,
`tanque.json`; ver `scenes/README.md`).

El host (`web/tactics.js`) añade un panel de editor de escritorio (`#editor-panel`):
selector de escenas, `Nueva`, `Cargar`, `Importar`, `Exportar`, `Deshacer`/`Rehacer`,
añadir los 7 tipos, lista de objetos, propiedades dinámicas por tipo y de escena,
duplicar/eliminar, y `Probar` (vuelve al juego). Los tokens `wire` muestran además una
sección **Piezas**: añadir/eliminar pieza, nombre, padre (por nombre), pivote, giro, color,
control (`none`/`turret`), boca y puntos; la pieza en edición se resalta en el canvas
(polígono ámbar) con su pivote marcado. Cada cambio estructural/de propiedades se
revalida creando un nuevo `World` con `tactics_scene_new` y liberando el handle anterior;
el arrastre usa `tactics_edit_move_selected`, el paneo `tactics_pan_camera` y la rueda
`tactics_zoom`. En el canvas, clic hace hit-test del token más cercano, arrastrar mueve, y
arrastrar en vacío o botón derecho panea; una caja discontinua marca la selección. En modo
edición el HUD táctil se oculta y la lógica no avanza. `?scene=<id>` carga una escena del
manifiesto al arrancar.

## Piezas jerárquicas de wireframe (fase 1)

Un `Token` puede llevar `parts: Vec<Part>` (`src/part.blood`): piezas poligonales en árbol
con pivote y giro propios. El token sigue siendo la raíz (chasis) y conserva `points`
absolutos y su rotación actual, así que un token sin piezas se comporta exactamente igual
que antes.

```
Part { name, parent(-1 = raíz), pivot, rot, points(locales al pivote), closed, color,
       has_muzzle, muzzle(local), control(none|turret), health, max_health(reservado) }
```

Transform compuesto, calculado por frame sin reescribir los puntos del token:

```
W_root(p) = centro + R(rad) · (p − centro)          // idéntico a wire_apply_move
W_part(p) = W_padre(pivot + R(rot) · p)             // puntos locales al pivote
```

El ángulo de mundo de una pieza es `parts_angle + Σ rot` de su cadena. Los pivotes de primer
nivel viven en **coordenadas de mundo**, igual que los `points`: `wire_apply_move` los rota y
traslada con el chasis (y `translate_token`, al arrastrar o duplicar), y `parts_angle`
acumula esa rotación. La rotación se compone sobre el **centro anterior** del token y después se traslada por el
delta del centro ya redondeado (`res.x − x`), sin redondear los vértices: rotar sobre el centro
nuevo y sumar `res.dx` desacoplaba el casco de `x,y` (~0,5 px por paso) y redondear en el sistema
que gira deformaba el polígono. Ambos efectos hacían que el centro y las piezas se despegaran
del casco; ahora la deriva es exactamente 0. Por eso la torreta va montada y no se queda atrás al mover o girar el
casco. Al exportar el JSON, `parts_angle` se hornea en el `rot` de las piezas de primer nivel,
de modo que la escena guardada describe la pose actual. `part_validate` exige `parent < índice` (orden topológico), nombres
únicos y profundidad máxima 4; un árbol inválido hace fallar la carga de la escena.

Render: `emit_wire_draw` dibuja la raíz como siempre y después cada pieza como líneas con
su color, en orden de array. El display list no cambia (mismas `OP_LINE`), y `general`
conserva sus 243 commands.

Disparo: un `wire` puede disparar si tiene una pieza con `muzzle` (gana `bullet_count`,
default 2000, con la recarga de 90 ms). El origen y el ángulo salen de
`W_part(muzzle)` y del ángulo de mundo de la pieza; sin boca se mantiene el offset clásico
de 65 px en la dirección de `rad`.

Host: `Q`/`E` giran la primera pieza `turret` del token seleccionado fuera del editor
(±0,08 rad por pulsación); dentro del editor no se roban teclas de los campos de texto.

Rollback: `wire_restore_backup` es la única fuente de verdad al rechazar un movimiento (casco,
piezas y `parts_angle` juntos); la usan `wire_move`, `wire_move_with_collision` y el render cuando
el wire queda deshabilitado por intersección. Antes el render restauraba sólo los vértices y las
piezas se iban por su lado al chocar.

Colisión: `wire_shape_vectors` compone el casco **y las aristas de todas las piezas** en
coordenadas de mundo, y es lo que usan `wire_intersections` (wire contra wire) y
`wire_is_colliding_with` (wire contra colisionador). Así el morro o el cañón no atraviesan
nada: una pieza que sobresale del casco detiene el token igual que un vértice del casco.

**Descarte rápido por círculo.** Cada wire expone un círculo con **centro en la forma**
(`bound_x`/`bound_y`, centro de la caja del casco y sus piezas) y radio `bound_r` =
**semidiagonal de esa caja** (no la distancia al vértice más lejano: el círculo de la caja
cubre igual y es más barato de calcular) (distancia máxima desde
`(x,y)` a cualquier vértice del casco o de sus piezas), cacheada en `Token.bound_r` y refrescada
en cada punto que cambia la geometría (`wire_apply_move`, `wire_restore_backup`,
`translate_token`, `part_rotate` y la carga de escena). Las tres comprobaciones salen antes del
cálculo fino si `distancia² > (r1 + r2 + BOUND_MARGIN)²` — la holgura de 0,001 evita que el
redondeo de la raíz descarte un toque exacto: el círculo es sólo un prefiltro, nunca cambia el
resultado. Se centra en la forma, no en `(x,y)`, porque hay wires autorizados con el token en el
origen y los vértices lejos: con el centro en `(x,y)` el círculo salía enorme y el prefiltro no
descartaba nada.

**Ver colisionadores.** Con la opción activa se dibuja, para cada wire sólido, sus aristas de
colisión (casco y piezas) en rojo y su círculo envolvente en magenta, ambos como trazos
**discontinuos animados** (`emit_dashed`, `emit_dashed_circle`, con desfase tomado de
`now_ms`). Los wires decorativos no se dibujan: no colisionan.

**Sin desplazar el vector.** `wire_step` mueve el token en su hueco con `std.mem.replace` sobre
`w.tokens[idx]` (dejando un dummy temporal) en vez de `try_remove` + `insert_token`, que era
O(n²) por token y tick. Con 200 bots: **1.336 ms → 2,0 ms por tick**, 1 fps → 60 fps.

Dos formas no deben **compartir área**, y eso incluye el caso sin cruce de aristas (una dentro
de otra): `wire_shapes_overlap(a, b)` suma al cruce de aristas una prueba de contención
(punto-en-polígono sobre casco y piezas, en ambos sentidos), y `wire_is_colliding_with` también
detecta un colisionador cuyo centro cae dentro del área. `resolver` evalúa el solape tras cada
paso de un wire y, si lo hay, deshace el movimiento con `wire_restore_backup` y lo reporta como
`canMove: false, collisions: <id>`; ya no se resuelve deshabilitando el wire.

Wires **decorativos**: `solid: false` los excluye de `wire_shapes_overlap`, de
`wire_is_colliding_with` y de `wire_intersections`, así que no bloquean ni son bloqueados
(aceras, anillo de la rotonda). `solid: true` (por defecto) es lo que colisiona.

Bots: un `wire` con `plan` (lista de comandos) se conduce solo en `automat` con el mismo
`wire_step` que el jugador —colisionadores, solape con otros wires y rollback incluidos—; si es
el token seleccionado no se mueve por su cuenta. El plan rota una posición por tick.

Límite que queda: las piezas no tienen vida ni daño propio (fase 3); chocan, pero no reciben
impactos como entidad. Autoapuntado y vida/daño por pieza son las fases 2 y 3 de la propuesta
(`20261226a-tokens-jerarquicos-wireframe`).

## Controles táctiles (host)

El HUD `#touch-controls` (`index.html`) aparece con `@media (pointer: coarse), (max-width:
900px)` y se oculta en escritorio ancho: cruceta `▲ ◀ ▶ ▼` y botón `FUEGO` con
`touch-action: none`, safe-area y sin selección. `bindTouchControls()` en `web/tactics.js`
usa Pointer Events por botón (`pointerdown/up/cancel/lostpointercapture`) con seguimiento de
`pointerId` (multi-touch real) y reenvía los mismos códigos que el teclado
(`37/38/39/40/32`) a `tactics_key_down/key_up`, sin ABI nueva ni cambios en Blood. El
`pointerup` táctil sobre el canvas llama a `tactics_canvas_click` con umbral de movimiento y
supresión del `click` sintético; el resize escucha `visualViewport` para la barra móvil.

## Publicación estática

`tactics.wasm` está versionado en el repo (192 KB), junto con `.nojekyll`; todas las rutas
son relativas (`css/`, `img/`, `web/tactics.js` y `../tactics.wasm` desde el módulo), por lo
que el sitio funciona en GitHub Pages publicado desde `main` en la raíz. Si se reconstruye
el wasm, hay que commitear el binario actualizado.
