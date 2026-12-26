# Changelog

Todos los cambios notables de este proyecto se documentan en este fichero.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el versionado
[SemVer](https://semver.org/lang/es/).

## [Unreleased]

### Added

- Rendimiento de colisiones: **círculo envolvente por wire** (`wire_bound_radius`, cacheado en
  `Token.bound_r`) como prefiltro de las tres comprobaciones, y `wire_step` sin desplazar el
  vector (`std.mem.replace` sobre el índice en vez de `try_remove` + `insert_token`, que era
  O(n²)). Banco con 200 bots: **1.336 → 2,0 ms por tick**; la escena `aldea-200` (216 tokens)
  pasa de 1 a **60 fps**.
- El prefiltro por círculo lleva holgura `BOUND_MARGIN` (0,001) para no descartar una tangencia
  exacta, y los `Rectangle` cachean su círculo al crearse y al cargarse. El render usa el mismo
  `bound_circle` para centro y radio (antes podía mezclar caché y medida).
- «Ver Colisionadores» dibuja la forma real de colisión de los wires (aristas del casco y de las
  piezas) y su círculo envolvente, como trazos **discontinuos animados**. El círculo se centra
  en la forma (`bound_x`/`bound_y`), no en `(x,y)`, que en escenas autorizadas a mano dejaba
  círculos enormes y un prefiltro inútil.

- Wires **decorativos** (`solid: false`): no bloquean ni son bloqueados, para aceras y anillos.
- **Bots**: un `wire` con `plan` (lista de comandos) se conduce solo con las mismas reglas de
  colisión que el jugador; la escena `aldea` incluye dos tanques bot en circuito.
- La escena `aldea` marca aceras y anillo como decorativos: solo casas, isleta y tanques
  colisionan.

- Tokens compuestos por wireframes jerárquicos (fase 1 de la propuesta
  `20261226a-tokens-jerarquicos-wireframe`): `Token.parts` con `Part` (`name`, `parent`,
  `pivot`, `rot`, `points` locales, `color`, `control`, `muzzle`, `health` reservado),
  transform compuesto `W_part(p) = W_padre(pivot + R(rot)·p)`, validación de árbol (orden
  topológico, nombres únicos, profundidad 4) y `src/part.blood`. Los pivotes de primer nivel
  viven en coordenadas de mundo y acompañan al chasis al moverse y girar (`wire_apply_move`,
  `translate_token`, `parts_angle`), y al exportar el JSON la rotación acumulada se hornea en
  el `rot` de esas piezas.
- Render de piezas en la display list (mismas `OP_LINE`, sin cambiar el formato) y
  `parts` + `bullet_count` en el JSON de escena (`src/scene_doc.blood`).
- Disparo desde la boca de una pieza: un `wire` con `muzzle` dispara desde ahí y hereda el
  ángulo de la pieza; sin boca se mantiene el offset de 65 px.
- ABI `tactics_part_rotate(handle, id, delta)` y `TACTICS_ABI_VERSION` a 2.
- Controles: **WASD** mueve/gira (mismos comandos que las flechas) y **Q/E** giran la
  torreta de forma continua (teclas mantenidas en el motor, `TURRET_TURN_STEP` por tick),
  de modo que chasis y torreta se mueven a la vez. Se retiran los atajos `d` (borrar
  trazado) y `s` (línea demo), que chocaban con WASD.
- **Ratón para apuntar**: `tactics_aim` guarda el objetivo en el `World` y `resolver` gira la
  torreta hacia el puntero por el camino corto, con tope de un paso por tick; clic o clic
  mantenido siguen el punto y al soltar se detiene. Cursor de mira sobre el canvas.
- Opción **«Crear wires»** (opción 7, bit 8 del snapshot): el editor in-game de vértices
  (clic + `n`) queda detrás de ella. Apagada, el clic del ratón apunta.
- Host: sección **Piezas** en el editor con alta/baja, padre, pivote, giro, color, control,
  boca y puntos, y resaltado de la pieza en el canvas.
- Escena `scenes/aldea.json`: pueblo en wires para probar la conducción — Calle Mayor con
  aceras (líneas abiertas que bloquean el cruce), cinco casas con tejado, árboles, rotonda con
  isleta cerrada y anillo con hueco de entrada, y el tanque como jugador.
- Escena `scenes/tanque.json` (casco + morro + torreta + cañón) y 24 tests Blood nuevos (83 en
  total) con smoke WASM ampliado.
- `turn_deg` en el JSON de wire (grados de giro por tick, 10 por defecto): el tanque usa 1,2
  (≈68 °/s) para un giro pesado, y su silueta pasa a casco rectangular con **morro** en el
  frente y torreta centrada, de modo que se distingue el frente de la popa.

- Núcleo Blood completo del motor táctico: puntos, cursor, vectores, intersecciones,
  colisiones con sub-colisionador y rollback, wires, rectángulos, shooter con recarga de
  90 ms, autos con plan, proyectiles, efectos (`RND`, `damage`, `spin`, `displace`, `split`,
  `brick`), escenarios `general` (213 tokens) y `rectangles`, editor (`n`/`d`/`s` y clic),
  controles de teclado y opciones de UI.
- Bucle `tick(now_ms)` con lógica a 16 ms, recarga temporizada, render limitado por FPS,
  auto-FPS y telemetría (`fps`, `realFPS`, `averageInterval`, `engineInfo`, `message`).
- ABI WASM `tactics_*` sobre handle opaco `std.hot` para crear/liberar mundo, tick, resize,
  entrada de teclado/ratón, opciones, zoom, stop/go, selección de token, efecto, display list
  binaria (`tactics_render`) y snapshot para el DOM (`tactics_snapshot`).
- Host web `web/tactics.js` con Canvas 2D, carga diferida de imágenes, paneles plegables,
  indicadores, selectores de token/efecto, zoom y reenvío de eventos; conserva `index.html`,
  `css/main.css` e `img/` del original.
- Documentación (`README.md`, `docs/arquitectura.md`) y 50 tests nativos Blood más smoke
  WASM en Node (`tests/wasm_smoke.mjs`) y verificación en navegador con Firefox headless.
- Preparado para GitHub Pages: `tactics.wasm` versionado en el repo (192 KB) y `.nojekyll`;
  rutas relativas verificadas para publicar desde `main` en la raíz.
- Control táctil para móvil: HUD con cruceta (`▲ ◀ ▶ ▼`) y botón `FUEGO` con Pointer Events
  multi-touch, `touch-action: none`, safe-area, paneles adaptados a pantallas estrechas,
  tap táctil en canvas para el editor y resize con `visualViewport`; sin cambios en el
  núcleo Blood ni en la ABI.
- Editor completo de escenarios en escritorio: JSON versionado (`schema_version: 1`) con
  `@derive(std.Json)` (`SceneDoc`/`TokenDoc` para `image`, `collider`, `shooter`, `auto`,
  `wire`, `rectangle`, `text`), ABI `tactics_scene_new`/`tactics_scene_json`,
  `tactics_set_edit_mode`, `tactics_edit_move_selected`, `tactics_pan_camera`,
  `tactics_center_camera`; snapshot de 96 B con cámara y flag de edición.
- Host del editor: panel con selector de escenas (`scenes/index.json`), nueva/cargar/
  importar/exportar JSON, deshacer/rehacer, añadir los 7 tipos, lista de objetos,
  propiedades dinámicas y de escena, duplicar/eliminar, arrastre/pan/zoom/hit-test y botón
  Probar; `?scene=` para abrir escenas del manifiesto.
- Escenas JSON `scenes/{general,rectangles,ejemplo}.json` + manifiesto y guía
  `scenes/README.md`; 56 tests Blood y smoke WASM ampliado con roundtrip y edición.

### Fixed

- El centro del token (`x,y`, el punto verde) se desacoplaba del casco al moverse: la rotación
  se componía sobre el centro **nuevo** y se volvía a sumar el desplazamiento, con `res.dx`
  sin redondear frente al centro redondeado. Deriva medida: 3,3 px en 40 pasos de mover+girar;
  ahora 0. Afecta también a los pivotes de las piezas, que siguen el mismo camino.
- Los wires ya no comparten área al chocar: `wire_shapes_overlap` detecta también la
  contención (una forma dentro de otra, sin cruce de aristas) y `resolver` deshace el paso con
  `wire_restore_backup` en vez de limitarse a deshabilitar el wire; el choque se reporta como
  `canMove: false, collisions: <id>`. Un colisionador cuyo centro cae dentro del casco también
  cuenta.
- Las piezas no colisionaban: sólo los vértices del casco. `wire_shape_vectors` añade las
  aristas de todas las piezas a la geometría de colisión (`wire_intersections` y
  `wire_is_colliding_with`), de modo que el morro y el cañón ya no atraviesan otros wires ni
  colisionadores, y son ellos los que detienen el token cuando sobresalen del casco.
- Al rechazar un movimiento por colisión, el render restauraba el casco pero no las piezas (ni
  `parts_angle`), así que el morro y la torreta seguían su camino. Ahora `wire_restore_backup`
  es la única vía de rollback (usada por `wire_move`, `wire_move_with_collision` y el render) y
  devuelve casco, piezas y giro acumulado juntos.
- Las piezas ya no se despegan del casco al girar: `wire_apply_move` rotaba los vértices de un
  wire redondeándolos a entero en el sistema que gira, lo que deformaba el polígono y lo
  alejaba de su centro (hasta 35 px en 480 pasos); el pivote del morro quedaba fuera mientras
  el casco encogía. Ahora la rotación es exacta y el pivote acompaña al casco (0 px).
- El editor de escenas recreaba el `World` en cada cambio (`tactics_scene_new`) y la cámara
  volvía al centro por defecto (500, 500), sacando de vista el token editado. El host ahora
  conserva el encuadre tras cada edición, importación y deshacer/rehacer.

### Fixed (respecto al original)

- Excluido el propio colisionador de `getCollisions` para permitir movimiento y disparos.
- `RND` despachado por nombre (antes perdía `this`).
- Cuarto vértice del wire de `Rectangle` corregido para cerrar el rectángulo.
- `Stop/Go` ahora pausa la lógica; `Ver IDs / Salud` aplica a los tokens; zoom limitado a
  `[0.1, 10]`.
