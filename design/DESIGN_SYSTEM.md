# CYRKIL Visual Design System

> Extracted directly from `https://cyrkil.fr/en` and `https://cyrkil.fr/en/platform` at `1440x900` desktop viewport.  
> Machine-readable source of truth: [`tokens.json`](./tokens.json)

---

## 1. Color Tokens (Dark Default & Light Theme)

CYRKIL defaults to **dark mode** (`data-theme="dark"`, `color-scheme: dark`) and switches via `[data-theme="light"]` (`color-scheme: light`).

### Semantic Surface, Text & Accent Tokens

| Token | Dark (`[data-theme="dark"]` / `:root`) | Light (`[data-theme="light"]`) |
| --- | --- | --- |
| `--bg-canvas` | `#080c14` (`#080C14`) | `#f3f5fa` |
| `--bg-surface` | `#0e131f` (`#0E131F`) | `#ffffff` |
| `--bg-surface-raised` | `#151c2c` (`#151C2C`) | `#ffffff` |
| `--text-primary` | `#f8fafc` (`#F8FAFC`) | `#0a0e1c` |
| `--text-secondary` | `#94a3b8` (`#94A3B8`) | `#333f5c` |
| `--text-muted` | `#64748b` (`#64748B`) | `#5b6785` |
| `--accent-primary` | `#2f6bff` | `#1f52d6` |
| `--accent-highlight` | `#00f2fe` (`#00F2FE`) | `#0090ad` |
| `--accent-premium` | `#c9a04a` | `#9c7a2f` |
| `--border-default` | `rgba(255,255,255,0.08)` (`#ffffff14`) | `#d8deeb` |

### Glassmorphism & Scrollbar Tokens

| Token | Dark | Light |
| --- | --- | --- |
| `--glass-bg` | `rgba(255,255,255,0.035)` | `rgba(255,255,255,0.75)` |
| `--glass-bg-subtle` | `rgba(255,255,255,0.02)` | `rgba(255,255,255,0.5)` |
| `--glass-border` | `1px solid rgba(255,255,255,0.08)` | `1px solid rgba(0,0,0,0.08)` |
| `--glass-hover-border` | `rgba(0,212,255,0.45)` | `rgba(0,144,173,0.45)` |
| `--glass-glow` | `0 0 24px rgba(0,212,255,0.18)` | `0 4px 20px rgba(0,144,173,0.15)` |
| `--glass-blur` | `blur(16px)` | `blur(16px)` |
| `--scrollbar-track` | `#080c14` | `#f3f5fa` |
| `--scrollbar-thumb` | `rgba(255,255,255,0.18)` | `rgba(15,23,42,0.22)` |
| `--scrollbar-thumb-hover` | `#4f8bff` | `#1f52d6` |
| `--scrollbar-thumb-active` | `#00f2fe` | `#0090ad` |

### Brand Palette & Status Scales (Theme-Invariant)

| Token | Hex | Role |
| --- | --- | --- |
| `--cyrkil-navy-950` | `#05070f` | Deepest navy |
| `--cyrkil-navy-900` | `#0a0e1c` | Deep navy |
| `--cyrkil-navy-800` | `#10162b` | Navy surface |
| `--cyrkil-navy-700` | `#182140` | Navy elevated |
| `--cyrkil-navy-600` | `#22305c` | Navy border/accent |
| `--cyrkil-blue-500` | `#2f6bff` | Primary brand blue |
| `--cyrkil-blue-400` | `#4f8bff` | Hover/interactive blue |
| `--cyrkil-blue-300` | `#7fb0ff` | Soft blue |
| `--cyrkil-electric-500` | `#00d4ff` | Electric cyan |
| `--cyrkil-electric-400` | `#4fe0ff` | Soft electric cyan |
| `--cyrkil-gold-500` | `#c9a04a` | Premium gold |
| `--cyrkil-gold-300` | `#e3c887` | Soft gold |
| `--cyrkil-silver-500` | `#93a1bd` | Muted silver |
| `--cyrkil-silver-300` | `#c7d0e0` | Light silver |
| `--cyrkil-white` | `#f6f8fc` | Off-white |
| `--cyrkil-green-500` | `#2fbf71` | Brand green |
| `--cyrkil-amber-500` | `#d9973a` | Brand amber |
| `--cyrkil-red-500` | `#e5484d` | Brand red |
| `--cyrkil-violet-500` | `#9d7bff` | Brand violet |
| `--status-success` | `#10b981` | Operational / success |
| `--status-caution` | `#f59e0b` | Caution / warning |
| `--status-critical` | `#ef4444` | Critical / error |
| `--status-lab` | `#8b5cf6` | Lab / experimental |

### Gradients

- `--gradient-cta`: `linear-gradient(135deg,#00d4ff,#2f6bff 55%,#6366f1)`
- `--gradient-tech`: `linear-gradient(135deg,#00f2fe,#4facfe 50%,#6366f1)`
- `--gradient-gold`: `linear-gradient(135deg,#c9a04a,#e3c887 50%,#fff)`

---

## 2. Typography & Font Loading

### Font Families

- `--font-display`: `"Plus Jakarta Sans","Space Grotesk","Inter",system-ui,sans-serif`
- `--font-body`: `"Inter",system-ui,-apple-system,sans-serif`
- `--font-data`: `"JetBrains Mono",monospace`

### Computed Desktop Type Scale (`1440x900`)

| Element | Font Family | Size | Weight | Line Height | Letter Spacing |
| --- | --- | --- | --- | --- | --- |
| `h1` | `Plus Jakarta Sans, Space Grotesk, Inter, system-ui, sans-serif` | `72px` | `800` | `75.6px` | `-1.8px` |
| `h2` | `Plus Jakarta Sans, Space Grotesk, Inter, system-ui, sans-serif` | `24px` | `600` | `31.2px` | `-0.24px` |
| `h3` | `Plus Jakarta Sans, Space Grotesk, Inter, system-ui, sans-serif` | `18px` | `600` | `25.2px` | `-0.18px` |
| `body` | `Inter, system-ui, -apple-system, sans-serif` | `16px` | `400` | `25.6px` | `normal` |
| `nav` | `Inter, system-ui, -apple-system, sans-serif` | `16px` | `400` | `25.6px` | `normal` |
| `button` | `Inter, system-ui, -apple-system, sans-serif` | `12.96px` | `500` | `20.736px` | `normal` |

### Next.js Font Loading Setup

Load `Plus_Jakarta_Sans`, `Inter`, and `JetBrains_Mono` (plus optional `Space_Grotesk`) via `next/font/google` in `app/layout.tsx`, exposing CSS variables `--font-display`, `--font-body`, and `--font-data` on `<html>`.

---

## 3. Radii, Shadows, Spacing & Layout

- **Container Max Width:** `--container: 1320px`
- **Easing:** `--ease: cubic-bezier(.16,.84,.44,1)`
- **Border Radii:**
  - `--radius-sm`: `6px`
  - `--radius-md`: `10px`
  - `--radius-lg`: `16px`
  - `--radius-xl`: `24px`
  - Observed pill / circle radii: `999px` (pills/buttons), `50%` (avatars/status dots)
- **Shadows:**
  - `--shadow-card` (dark): `0 12px 36px -12px rgba(0,0,0,.65)`
  - `--shadow-card` (light): `0 8px 30px -14px rgba(10,14,28,.25)`
  - `--shadow-glow`: `0 0 0 1px rgba(0,242,254,.35),0 0 24px rgba(0,242,254,.25)`
  - Observed CTA / interactive shadows: `rgba(47, 107, 255, 0.35) 0px 4px 14px 0px`, `rgba(0, 212, 255, 0.2) 0px 0px 14px 0px`
- **Spacing Scale:**
  - `--space-1`: `4px`, `--space-2`: `8px`, `--space-3`: `12px`, `--space-4`: `16px`, `--space-6`: `24px`, `--space-8`: `32px`, `--space-12`: `48px`, `--space-16`: `64px`, `--space-20`: `80px`, `--space-24`: `96px`, `--space-32`: `128px`

---

## 4. Tailwind CSS v4 (`globals.css`) Mapping

```css
@import "tailwindcss";

:root,
[data-theme="dark"] {
  color-scheme: dark;
  --bg-canvas: #080c14;
  --bg-surface: #0e131f;
  --bg-surface-raised: #151c2c;
  --text-primary: #f8fafc;
  --text-secondary: #94a3b8;
  --text-muted: #64748b;
  --accent-primary: #2f6bff;
  --accent-highlight: #00f2fe;
  --accent-premium: #c9a04a;
  --border-default: rgba(255, 255, 255, 0.08);
  --glass-bg: rgba(255, 255, 255, 0.035);
  --glass-bg-subtle: rgba(255, 255, 255, 0.02);
  --glass-border: 1px solid rgba(255, 255, 255, 0.08);
  --glass-hover-border: rgba(0, 212, 255, 0.45);
  --glass-glow: 0 0 24px rgba(0, 212, 255, 0.18);
  --glass-blur: blur(16px);
  --shadow-card: 0 12px 36px -12px rgba(0, 0, 0, 0.65);
  --shadow-glow: 0 0 0 1px rgba(0, 242, 254, 0.35), 0 0 24px rgba(0, 242, 254, 0.25);
  --scrollbar-track: #080c14;
  --scrollbar-thumb: rgba(255, 255, 255, 0.18);
  --scrollbar-thumb-hover: #4f8bff;
  --scrollbar-thumb-active: #00f2fe;
}

[data-theme="light"] {
  color-scheme: light;
  --bg-canvas: #f3f5fa;
  --bg-surface: #ffffff;
  --bg-surface-raised: #ffffff;
  --text-primary: #0a0e1c;
  --text-secondary: #333f5c;
  --text-muted: #5b6785;
  --accent-primary: #1f52d6;
  --accent-highlight: #0090ad;
  --accent-premium: #9c7a2f;
  --border-default: #d8deeb;
  --glass-bg: rgba(255, 255, 255, 0.75);
  --glass-bg-subtle: rgba(255, 255, 255, 0.5);
  --glass-border: 1px solid rgba(0, 0, 0, 0.08);
  --glass-hover-border: rgba(0, 144, 173, 0.45);
  --glass-glow: 0 4px 20px rgba(0, 144, 173, 0.15);
  --shadow-card: 0 8px 30px -14px rgba(10, 14, 28, 0.25);
  --scrollbar-track: #f3f5fa;
  --scrollbar-thumb: rgba(15, 23, 42, 0.22);
  --scrollbar-thumb-hover: #1f52d6;
  --scrollbar-thumb-active: #0090ad;
}

@theme inline {
  --color-canvas: var(--bg-canvas);
  --color-surface: var(--bg-surface);
  --color-surface-raised: var(--bg-surface-raised);
  --color-foreground: var(--text-primary);
  --color-secondary: var(--text-secondary);
  --color-muted: var(--text-muted);
  --color-primary: var(--accent-primary);
  --color-highlight: var(--accent-highlight);
  --color-premium: var(--accent-premium);
  --color-border: var(--border-default);

  --color-success: #10b981;
  --color-caution: #f59e0b;
  --color-critical: #ef4444;
  --color-lab: #8b5cf6;

  --font-display: "Plus Jakarta Sans", "Space Grotesk", "Inter", system-ui, sans-serif;
  --font-sans: "Inter", system-ui, -apple-system, sans-serif;
  --font-mono: "JetBrains Mono", monospace;

  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 16px;
  --radius-xl: 24px;
}
```

---

## 5. Logo & Visual Assets

- **Brand Mark:** `cyrkil.fr` uses an `<img>` mark (`https://cyrkil.fr/assets/img/cyrkil-mark.png`, `alt="CYRKIL"`) in both the header and footer rather than an inline `<svg>`. Download/mirror this mark locally into `public/images/cyrkil-mark.png` when scaffolding the app.
- **Captured Desktop Screenshots (`1440x900`):**
  - [`home-hero.png`](./screenshots/home-hero.png) — Home hero (initial dark theme)
  - [`home-hero-toggled.png`](./screenshots/home-hero-toggled.png) — Home hero (toggled light theme)
  - [`home-nav.png`](./screenshots/home-nav.png) — Header / navigation bar
  - [`home-cards.png`](./screenshots/home-cards.png) — Home features / cards section
  - [`platform-hero.png`](./screenshots/platform-hero.png) — `/en/platform` hero
  - [`platform-cards.png`](./screenshots/platform-cards.png) — `/en/platform` modules section

---

## 6. CYRKIL Brand & UX Patterns

- **Header Controls:**
  - `EN` / `FR` bilingual locale switcher (`/en`, `/fr`).
  - `◐` light/dark theme toggle (`aria-label="Toggle light/dark theme"`).
  - `⇥` Client / Partner Portal link (`/en/portal-login`).
  - Product & ecosystem links (`Platform`, `AI Lab`, `National Transformation`, `CYRKIL Shield`, `Digital Transformation`).
- **Governance & Pipeline Microcopy:**
  - `CONNECT` (`Your systems · Data stays in the EU`) → `REASON` (`Governed agents · Grounded in your data`) → `AUDIT` (`Every step · Logged & explainable`).
  - `Human in the loop · Commitments need human approval`
  - `Governance by design · EU AI Act · GDPR`
- **Explicit AI Transparency:**
  - Always label AI-assisted features and assistants explicitly (e.g., `LISA is an AI assistant` / `AI SYSTEM — NOT A HUMAN`), never disguising automated outputs as human decisions.
- **CYRKIL Intelligence Platform Module Naming (`/en/platform`):**
  - **10-Layer Platform Architecture:** `Experience`, `Commercial`, `Assessment`, `Intelligence`, `Agentic AI`, `Opportunity Intelligence`, `Delivery`, `Governance`, `Operations`, `Ecosystem`.
  - **Platform Core & Operating Engine:** `Enterprise AI Operating System`, `Enterprise Memory Layer & Knowledge Management`, `Agent Framework & Orchestration`, `Model Gateway & Cost Management`, `Governance, Security, Permissions & Audit Layer`.
  - **Command, Control & Performance Monitoring:** `AI Control Tower`, `Board Dashboard`, `Transformation Command Center`.
  - **Trust, Compliance & Security Governance:** `Trust Center`, `Evidence Vault`, `AI System Registry`, `Vendor Risk Assessment`, `Incident Management`.
  - **Autonomous Operations & Workflow Automation:** `AI Evaluation Platform`.
