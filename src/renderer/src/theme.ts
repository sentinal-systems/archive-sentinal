/**
 * Theme system — portable across estate apps (ops console, atlas,
 * workstation). Contract: every colour/font in styles.css resolves
 * through the CSS vars below; applyTheme() writes them onto :root.
 * Persist per-user in localStorage. No build step, no dependencies.
 */

export interface ThemeVars {
  bg: string
  panel: string
  border: string
  text: string
  dim: string
  accent: string
  font: string
}

export interface ThemePreset {
  id: string
  name: string
  vars: ThemeVars
}

export const FONTS: { id: string; label: string; stack: string }[] = [
  { id: 'system', label: 'System UI', stack: "'Segoe UI', system-ui, sans-serif" },
  { id: 'inter', label: 'Inter-ish', stack: "Inter, 'Segoe UI', system-ui, sans-serif" },
  { id: 'mono', label: 'Mono (data)', stack: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace" },
  { id: 'serif', label: 'Serif', stack: "Georgia, 'Times New Roman', serif" },
]

export const PRESETS: ThemePreset[] = [
  {
    id: 'sentinel-dark',
    name: 'Sentinal Dark',
    vars: {
      bg: '#0b0e14', panel: '#12161f', border: '#232a38',
      text: '#d7dde8', dim: '#8b95a7', accent: '#4fc3f7',
      font: FONTS[0].stack,
    },
  },
  {
    id: 'ops-console',
    name: 'Ops Console',
    vars: {
      bg: '#0d1117', panel: '#161b22', border: '#30363d',
      text: '#e6edf3', dim: '#8b949e', accent: '#58a6ff',
      font: FONTS[0].stack,
    },
  },
  {
    id: 'paper-light',
    name: 'Paper Light',
    vars: {
      bg: '#f5f2ea', panel: '#fffdf7', border: '#d8d2c4',
      text: '#2b2620', dim: '#7a7264', accent: '#b3541e',
      font: FONTS[3].stack,
    },
  },
  {
    id: 'high-vis',
    name: 'High Vis',
    vars: {
      bg: '#000000', panel: '#0a0a0a', border: '#ffff00',
      text: '#ffffff', dim: '#bbbbbb', accent: '#ffff00',
      font: FONTS[1].stack,
    },
  },
]

const STORAGE_KEY = 'archive-sentinel-theme'

export interface ThemeState {
  presetId: string
  fontId: string
  accent?: string // user override, wins over preset
}

export function loadThemeState(): ThemeState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return { presetId: 'sentinel-dark', fontId: 'system', ...JSON.parse(raw) }
  } catch { /* corrupt state → defaults */ }
  return { presetId: 'sentinel-dark', fontId: 'system' }
}

export function saveThemeState(s: ThemeState): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)) } catch { /* private mode */ }
}

export function resolveVars(s: ThemeState): ThemeVars {
  const preset = PRESETS.find((p) => p.id === s.presetId) ?? PRESETS[0]
  const font = FONTS.find((f) => f.id === s.fontId)?.stack ?? FONTS[0].stack
  return { ...preset.vars, font, accent: s.accent ?? preset.vars.accent }
}

const VAR_MAP: Record<keyof ThemeVars, string> = {
  bg: '--bg', panel: '--panel', border: '--border',
  text: '--text', dim: '--dim', accent: '--accent', font: '--font',
}

export function applyTheme(s: ThemeState): void {
  const vars = resolveVars(s)
  const root = document.documentElement
  for (const [k, cssVar] of Object.entries(VAR_MAP) as [keyof ThemeVars, string][]) {
    root.style.setProperty(cssVar, vars[k])
  }
}
