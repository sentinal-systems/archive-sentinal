# Theme Contract — Sentinal Design Runtime (candidate)

Portable theming mechanism proven in Archive Sentinal. Designed to lift
into ops console, atlas, and workstation with minimal modification.

## The rule

**Vars are the API. Presets are content.**

An app adopts the mechanism without adopting any product's palette.

## Contract

1. All colours/fonts resolve through CSS custom properties on `:root`.
   No hardcoded colour literals in component styles.
2. `applyTheme(state)` writes vars onto `documentElement` — ~15 lines.
3. State persists per-user (localStorage key is per-app namespaced).
4. Presets and fonts are data arrays — add/remove without logic changes.

## Variables

```
--bg --panel --border --text --dim --accent --font
```

Map to semantic names when adopting (`--bg-primary`, `--text-primary`)
— the mechanism doesn't care, only the var names do.

## Reference implementation

`src/renderer/src/theme.ts` — `PRESETS`, `FONTS`, `loadThemeState()`,
`saveThemeState()`, `resolveVars()`, `applyTheme()`. Zero dependencies.

## Operator preferences direction (later)

Current state is per-app (`archive-sentinel-theme`). The estate version
is **operator preferences**, not application preferences:

```json
{ "theme": "ops-console", "font": "inter", "accent": "#e0d42f", "density": "compact" }
```

One preference blob → every Sentinal app renders the same visual
identity. Requires a shared storage seam (ops console already has a
console-state pattern; Electron apps would need a small IPC or synced
file). Do not build until a second consumer exists.

## Observed (Archive Sentinal, first pass)

Themes change cognitive mode, not just colour:

- Dark presets → search / investigate / operate
- Paper Light → read / review / research (serif, warm panel)

Presets should be chosen for *mode*, not taste alone.
