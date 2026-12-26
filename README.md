# tactics-blood

Port de [tactics](https://github.com/jlmarting/tactics) —motor táctico 2D en canvas— a
[Blood](https://github.com/anomalyco/blood) compilado a **WebAssembly**, con un host web
mínimo que conserva el DOM, CSS, assets y el canvas del original.

## Estado

Funcional (2026-12-25): paridad funcional completa con `tactics` (`refactor-260425` en
`81e563c`). **Demo publicada:** https://jlmarting.github.io/tactics-blood/ ·
**Repo:** https://github.com/jlmarting/tactics-blood . El núcleo (puntos, cursor, vectores, colisiones, wires, rectángulos, shooter,
autos, proyectiles, efectos, escenarios, editor, controles, cámara, rejilla, auto-FPS y
telemetría) está en Blood, sin `needs` ni `unsafe`, y compila a `wasm32-unknown-unknown`.
El host JS solo dibuja la display list que emite Blood, reenvía eventos del DOM y actualiza
indicadores.

## Uso

El módulo `tactics.wasm` (192 KB) ya está versionado en el repo. Para regenerarlo
(Blood `0.0.22` + `wasm-ld`):

```sh
blood load .
blood test                      # 70 tests nativos
blood build tactics-blood --emit cdylib --target wasm32-unknown-unknown -o tactics.wasm
node tests/wasm_smoke.mjs       # smoke del módulo WASM en Node
```

Servir el repo por HTTP y abrir `index.html` (el fetch del `.wasm` no funciona con `file://`):

```sh
python3 -m http.server 8000
# abrir http://127.0.0.1:8000/index.html
```

Controles de escritorio: **WASD** (o flechas) para mover/girar el token seleccionado,
**Q/E** para girar su torreta mientras se mueve, ESPACIO para disparar y **el ratón** para
apuntar: el puntero es una mira y, con el botón pulsado (o mantenido), la torreta gira hasta
alinearse con el punto. La antigua edición in-game de vértices (clic + `N`) sigue existiendo
pero detrás de la opción **«Crear wires»** del panel de controles; apagada, el clic apunta.
(`D` y `S` ya no son atajos: son movimiento.) En **móvil/táctil** aparece un HUD superpuesto: cruceta (`▲ ◀ ▶ ▼`)
abajo a la izquierda y botón `FUEGO` abajo a la derecha, con multi-touch (se puede avanzar y
disparar a la vez), sin zoom ni scroll de página; el toque en el canvas añade vértices al
editor. El panel lateral permite Stop/Go, Auto FPS, rejilla, colisionadores, viewport,
detección de colisión del token seleccionado, IDs/salud, modo debug (pico), zoom, efecto de
bala y selección de token. Con un token de piezas seleccionado, `Q`/`E` y el ratón giran su
torreta de forma continua (por tick de lógica) y a la vez que el chasis se mueve con WASD.

## Editor de escenarios

Desde el panel **Controles → «Editor de escenas»** (pensado para escritorio) se abre el editor:

- **Piezas:** los tokens `wire` tienen una sección **Piezas** para crear wireframes
  jerárquicos (chasis + torreta): nombre, padre, pivote, giro, color, control
  (`turret` responde a `Q`/`E`), boca de disparo y puntos. La escena `tanque` es el ejemplo.
- **Escenas:** selector (`scenes/index.json`), `Nueva`, `Cargar`, `Importar JSON` (archivo
  local), `Exportar JSON` (descarga) y `?scene=<id>` en la URL para abrir una escena del
  manifiesto al arrancar.
- **Tokens:** añadir `Colisionador`, `Shooter`, `Auto`, `Imagen`, `Wire`, `Rectángulo` y
  `Texto`; lista de objetos; seleccionar, `Duplicar` y `Eliminar`; `Deshacer`/`Rehacer`.
- **Propiedades:** panel dinámico por tipo (id, x/y/rad, displ, src, w/h, health, radius,
  sub, collider_enabled, bullet_count, plan, points `x,y` por línea, closed, radial, color,
  message, msg) y de escena (name, effect, selected, flags y grid_granularity).
- **Canvas en edición:** clic selecciona el token bajo el puntero, arrastrar mueve el
  seleccionado, arrastrar en vacío o con botón derecho panea, rueda hace zoom. `Probar`
  cierra el editor y reanuda la lógica con la escena editada.
- **Persistencia:** las escenas son JSON versionado (`schema_version: 1`) en `scenes/`
  (`general.json`, `rectangles.json`, `ejemplo.json`); para añadir una escena nueva se
  exporta, se guarda en `scenes/` y se registra en `scenes/index.json`. `Importar`/`Exportar`
  trabajan con archivos locales; no se usa `localStorage`. El formato está documentado en
  [`docs/arquitectura.md`](docs/arquitectura.md#editor-de-escenarios-y-formato-json) y
  [`scenes/README.md`](scenes/README.md).

## Publicación en GitHub Pages

Listo para Pages como sitio estático: publicar la rama `main` desde la raíz (`/`). El repo
incluye `tactics.wasm`, `.nojekyll` y rutas relativas (funciona en
`https://usuario.github.io/tactics-blood/`). No hay backend ni peticiones externas. Si se
regenera `tactics.wasm`, hay que commitearlo para que Pages sirva la versión nueva.

## Arquitectura

```
src/
  math.blood       js_round, PRNG determinista, formato numérico
  color.blood      constantes RGBA empaquetadas
  point.blood      Pt, MoveResult, códigos de comando, cursor_move
  vector.blood     Vector, intersección, colisión segmento-círculo
  collider.blood   Collider lógico (radio, sub-colisionador, enabled)
  token.blood      Token único con campos de todos los tipos + constructores + TText
  wire.blood       WireToken: vectores, centro, intersecciones, moveWithCollision
  world.blood      World, Game/escenarios `general` y `rectangles`, selección
  engine.blood     resolver, automat, editor, teclado, opciones, tick y auto-FPS
  render.blood     display list binaria y snapshot para el DOM
  abi.blood        exports `tactics_*` sobre handle `std.hot`
web/tactics.js     host: carga wasm, Canvas 2D, DOM, input
index.html, css/, img/  conservados del original (solo cambia el script del host)
tests/wasm_smoke.mjs    smoke Node del módulo WASM
```

Detalle de la ABI, formato binario y decisiones de paridad: [docs/arquitectura.md](docs/arquitectura.md).

## Paridad con el original

Se portan literalmente constantes, fórmulas de movimiento, orden de tokens, textos de UI,
escenarios (`general` con 4 autos, muros de ladrillo y 213 tokens; `rectangles`), efectos
(`RND`, `damage`, `spin`, `displace`, `split`, `brick`), editor y telemetría. Correcciones
mínimas declaradas (defectos del original que impedían el funcionamiento):

- **Auto-colisión**: `getCollisions` incluía el propio colisionador del token; se excluye el
  token que se mueve.
- **`RND`**: perdía `this` al llamarse como método de la bala; ahora se despacha por nombre.
- **`Rectangle`**: el cuarto vértice repetía el primero; ahora cierra el rectángulo.
- **Stop/Go**: `scene.pause` no lo consultaba el motor; ahora pausa la lógica (el render sigue).
- **Ver IDs/Salud**: `scene.config.viewIds` no se aplicaba a los tokens; ahora muestra IDs y
  barras de salud.
- **Zoom**: se limita a `[0.1, 10]` para evitar la singularidad de escala 0.
- **PRNG determinista** y tiempo inyectado por `tick(now_ms)` en lugar de `Math.random`,
  `performance.now`/`setTimeout`, para tests reproducibles.

## Stack

| Capa | Tecnología |
|---|---|
| Lenguaje | Blood `0.0.22` (`package.blood`, `src/*.blood`) |
| Compilación | `wasm32-unknown-unknown` cdylib (`wasm-ld`, Clang 18) |
| Host web | HTML + CSS del original, JS mínimo con Canvas 2D |
| Tests | 50 tests nativos Blood + smoke WASM en Node + navegador |

## Documentación

- [CHANGELOG](CHANGELOG.md) — historial de cambios
- [docs/arquitectura.md](docs/arquitectura.md) — ABI, display list, snapshot, paridad y verificación
- [AGENTS.md](AGENTS.md) — guía breve para agentes en este repositorio
