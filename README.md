# tactics-blood

Port de [tactics](https://github.com/jlmarting/tactics) —motor táctico 2D— a
[Blood](https://github.com/anomalyco/blood) con salida WebAssembly, para dotarlo de mayores
capacidades que el original.

## Estado

Incubación (2026-12-25): repositorio recién creado, solo esqueleto documental. Sin código ni
build todavía; la arquitectura y el alcance de las capacidades nuevas están en diseño.

## Stack previsto

| Capa | Tecnología |
|---|---|
| Lenguaje | Blood (`package.blood` + `.blood`) |
| Compilación | Nativa y WebAssembly (`wasm32-unknown` / `wasm32-wasi`; requiere `wasm-ld`) |
| Dominio | Motor táctico 2D (port de tactics) |

## Documentación

- [CHANGELOG](CHANGELOG.md) — historial de cambios
- [AGENTS.md](AGENTS.md) — guía breve para agentes en este repositorio
