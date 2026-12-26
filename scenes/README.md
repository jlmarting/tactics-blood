# Escenas JSON

Cada fichero `scenes/*.json` describe una escena completa con `schema_version: 1`:

```json
{
  "schema_version": 1,
  "name": "mi-escena",
  "effect": "damage",
  "selected": "hero",
  "config": {
    "view_grid": true, "view_colliders": false, "view_ids": false,
    "debug_mode": false, "auto_fps": true, "viewport_enabled": true,
    "grid_granularity": 50
  },
  "tokens": [
    { "kind": "shooter", "id": "hero", "x": 50, "y": 50, "rad": 0.3, "displ": 5,
      "src": "img/token.png", "w": 141, "h": 50, "health": 1000, "radius": 70.5,
      "sub": true, "collider_enabled": true, "selectable": true,
      "view_name": false, "bullet_count": 2000 }
  ]
}
```

Tipos (`kind`) soportados por el editor y el cargador: `image`, `collider`, `shooter`,
`auto`, `wire`, `rectangle`, `text`. Los campos con defaults se pueden omitir; `id` es
obligatorio, no vacío y único. `color` (wire/text) acepta nombres (`white`, `red`, `green`,
`cyan`, `orange`, `magenta`, `yellow`, `black`) o hex `#rrggbb`. En `wire`, `points` es una
lista de `{x, y}`; en `auto`, `plan` es una lista de comandos (`up`, `down`, `left`,
`right`).

Piezas jerárquicas (`wire`): un wire puede llevar `parts`, cada una con `name`, `parent`
(nombre de otra pieza o `null` para colgar del chasis), `pivot` (en coordenadas del padre),
`rot`, `points` (locales al pivote), `closed`, `color`, `control` (`none` o `turret`) y
`muzzle` opcional. `turn_deg` (grados por tick de lógica, 10 por defecto) fija el ritmo de giro
del chasis: un tanque con 1–2 grados gira pesado y realista (≈60–120 °/s).
`solid: false` convierte el wire en decorativo (aceras, anillos): no bloquea ni es bloqueado.
`plan` (lista de comandos) convierte el wire en **bot**: se conduce solo, con las mismas reglas
de colisión que el jugador. El orden del array debe ser topológico (el padre antes que el hijo). Un
wire con `muzzle` dispara desde la boca de esa pieza y acepta `bullet_count`. Ejemplo:
`tanque.json` (chasis + torreta + cañón).

Escenas incluidas: `general` (213 tokens del original), `rectangles`, `ejemplo` (los 7 tipos),
`tanque` (piezas jerárquicas) y `aldea` (pueblo para probar la conducción: Calle Mayor con
aceras, cinco casas con tejado, árboles, rotonda con isleta y anillo, y el tanque).

## Cargar una escena nueva

1. Créala en el **Editor de escenas** (`Controles → Editor de escenas`) o importa un JSON.
2. Pulsa **Exportar** para descargar el `.json`.
3. Guárdalo en `scenes/` y añádelo a `scenes/index.json`:

```json
{ "id": "mi-escena", "name": "Mi escena", "file": "scenes/mi-escena.json" }
```

4. En el juego se puede abrir desde el selector del editor o con
   `index.html?scene=mi-escena`.

Escenas incluidas: `general.json` (213 tokens, exportada del escenario integrado),
`rectangles.json`, y `ejemplo.json` (una instancia de cada uno de los 7 tipos).
