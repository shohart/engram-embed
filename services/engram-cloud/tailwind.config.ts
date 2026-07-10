import type { Config } from 'tailwindcss'

/*
 * Colors are sourced from CSS variables defined in app/globals.css. The
 * variables flip between dark and light values based on the `.dark` class
 * on <html>, set server-side from the `engram_theme` cookie in
 * app/layout.tsx. Class names like `bg-background`, `text-cream-bright`,
 * and `border-mint/40` keep working — Tailwind wraps the channel value in
 * rgb(... / <alpha-value>) for the opacity modifier.
 */
const config: Config = {
  darkMode: 'class',
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        background: 'rgb(var(--c-bg) / <alpha-value>)',
        'background-deep': 'rgb(var(--c-bg-deep) / <alpha-value>)',
        surface: 'rgb(var(--c-card) / <alpha-value>)',
        'surface-2': 'rgb(var(--c-card-hover) / <alpha-value>)',
        'surface-3': 'rgb(var(--c-surface-3) / <alpha-value>)',
        border: 'rgb(var(--c-border) / <alpha-value>)',
        'border-2': 'rgb(var(--c-border-bright) / <alpha-value>)',
        muted: 'rgb(var(--c-cream-gray) / <alpha-value>)',
        subtle: 'rgb(var(--c-cream-dim) / <alpha-value>)',
        foreground: 'rgb(var(--c-cream) / <alpha-value>)',
        'foreground-2': 'rgb(var(--c-cream-bright) / <alpha-value>)',
        cream: {
          DEFAULT: 'rgb(var(--c-cream) / <alpha-value>)',
          bright: 'rgb(var(--c-cream-bright) / <alpha-value>)',
          dim: 'rgb(var(--c-cream-dim) / <alpha-value>)',
          gray: 'rgb(var(--c-cream-gray) / <alpha-value>)',
        },
        mint: {
          DEFAULT: 'rgb(var(--c-mint) / <alpha-value>)',
          bright: 'rgb(var(--c-mint-bright) / <alpha-value>)',
        },
        'c-red': 'rgb(var(--c-red) / <alpha-value>)',
        accent: {
          DEFAULT: 'rgb(var(--c-mint) / <alpha-value>)',
          hover: 'rgb(var(--c-mint-bright) / <alpha-value>)',
          muted: 'rgb(var(--c-mint) / 0.25)',
          subtle: 'rgb(var(--c-mint) / 0.15)',
        },
        warning: {
          DEFAULT: 'rgb(var(--c-warning) / <alpha-value>)',
          muted: 'rgb(var(--c-warning) / 0.15)',
        },
        danger: {
          DEFAULT: 'rgb(var(--c-danger) / <alpha-value>)',
          muted: 'rgb(var(--c-danger) / 0.18)',
        },
        // Mode-aware overlays. Prefer `bg-overlay-1` over `bg-white/[0.03]`
        // so the tint inverts in light mode (it becomes dark-on-light there).
        'overlay-1': 'rgb(var(--c-overlay-1) / <alpha-value>)',
        'overlay-2': 'rgb(var(--c-overlay-2) / <alpha-value>)',
        'overlay-3': 'rgb(var(--c-overlay-3) / <alpha-value>)',
        'overlay-modal': 'rgb(var(--c-overlay-modal) / <alpha-value>)',
        // Data-viz node colors. Use these for canvas node/edge backgrounds
        // and badges that encode graph semantics.
        'node-evidence': 'rgb(var(--c-node-evidence) / <alpha-value>)',
        'node-truth': 'rgb(var(--c-node-truth) / <alpha-value>)',
        'node-annotation': 'rgb(var(--c-node-annotation) / <alpha-value>)',
        'node-evidence-fg': 'rgb(var(--c-node-evidence-text) / <alpha-value>)',
        'node-truth-fg': 'rgb(var(--c-node-truth-text) / <alpha-value>)',
        'node-annotation-fg': 'rgb(var(--c-node-annotation-text) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['Azeret Mono', 'JetBrains Mono', 'monospace'],
        display: ['Agdasima', 'sans-serif'],
      },
      animation: {
        'fade-in': 'fadeIn 0.3s ease-in-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [],
}

export default config
