# CYRKIL Design System

How the web app (`apps/web`) looks and behaves. Token source of truth: [`globals.css`](../apps/web/src/app/globals.css). Live examples of every primitive: `/ui` (signed in; not in the navigation). [`tokens.json`](./tokens.json) and [`screenshots/`](./screenshots) are the original extraction from `cyrkil.fr`, kept as brand reference only.

## 1. Primitives (`components/ui`)

Import from `@/components/ui`. Build screens from these; do not restyle a button, badge, card or field by hand.

| Primitive | API | Rules |
| --- | --- | --- |
| `Button` | `variant` primary · secondary (default) · ghost · danger; `size` sm · md (default); `iconOnly`; `loading`; native button props | One primary per view. `type="button"` unless set. `iconOnly` needs `aria-label`. Links: `buttonClass(variant, size)`. |
| `Panel` | `title?`, `description?`, `actions?`, `flush?` | The only container. Never nest: separate inside it with `divide-y` or space. `flush` for tables. |
| `PageHeader` | `title`, `description?`, `actions?`, `meta?` | Exactly one per page; it holds the `h1`. No eyebrow above it. |
| `StatusBadge` | `code`, `showCode?`, `tone?`, `label?`, `data-testid?` | Every backend status goes through it. See below. |
| `DataTable` | `caption`, `columns: {key, header, cell, numeric?, className?}[]`, `rows`, `rowKey`, `onRowClick?`, `rowTestId?`, `empty?`, `maxHeight?` | Inside `<Panel flush>`. `numeric` for money, quantities, scores. With `onRowClick` the first cell holds inline content only. Stacks under 640px. |
| `EmptyState` | `title`, `description?`, `action?`, `tone` neutral (default) · error | Say what happened and the next step. Errors offer Retry. |
| `Field` + `Input` · `Select` · `Textarea` | `Field`: `label`, `hint?`, `error?`, `id?`; controls take native props | Set `id` on the `Field`. Never `focus:outline-none`. |
| `Dialog` | `open`, `onClose`, `title`, `description?`, `footer?`, `size?` sm · md · lg, `data-testid?` | Confirmations and short forms. Full screen under 640px. |
| `Drawer` | as `Dialog`, plus `side` right (default) · left | Secondary work beside the page: menu, help, calculator. |
| `Skeleton` | `lines?`, `className?` (size) | Every loading state. No "Loading…" paragraphs. |
| `Tabs` | `label`, `items: {id, label, testId?}[]`, `value`, `onChange`, `children` | Controlled. Arrows, Home and End move between tabs. |

Money and quantities: `formatMoney(decimalString, currency, locale, {exact})` and `formatQty(decimalString, locale, unit?)` from `@/lib/format`. Never `Number()` a money string. Dates: `formatReadableDate`.

### StatusBadge and tests

It renders an icon, the plain label from `codeLabel` (`lib/labels.ts`, EN and FR) and the raw code in its own `data-code` element. The code is visually hidden unless `showCode`, and is also the `title`. So `getByText("IN_REVIEW", { exact: true })` keeps passing while people read "In review". Assert codes with `exact: true` or `[data-code="…"]`; `toContainText` on a badge sees label and code together. A code with no label renders as itself: add it to `lib/labels.ts`.

Pass `label` when the code alone would mislead (nothing screened is "Not screened yet", never "Clear"). Colour never stands alone: icon and words carry the state.

## 2. Tokens

Light is the default. Dark is a saved choice (`localStorage.cyrkil_theme`), applied by an inline script before first paint.

| Token (utility suffix) | Light | Dark | Use |
| --- | --- | --- | --- |
| `canvas` | `#f3f5fa` | `#080c14` | Page |
| `surface` | `#ffffff` | `#0e131f` | Panels, header, sidebar |
| `surface-raised` | `#eef1f7` | `#151c2c` | Hover, selected |
| `foreground` | `#0a0e1c` | `#f8fafc` | Text |
| `secondary` | `#333f5c` | `#b4bfd3` | Supporting text |
| `muted` | `#55607c` | `#8c99b3` | Captions, hints |
| `primary` | `#1f52d6` | `#2c68fb` | Accent **fill**, with white text |
| `primary-hover` | `#1a45b4` | `#2558d9` | Hover of that fill |
| `accent-text` | `#1f52d6` | `#7fb0ff` | Accent as **text**, icon or focus ring |
| `success` | `#046c4e` | `#34d399` | Status |
| `caution` | `#8f4a06` | `#fbbf24` | Status |
| `critical` | `#b4103a` | `#fb7185` | Status, errors |
| `premium` | `#7a5a14` | `#e3c887` | Simulated-seed badge only |
| `border` | `#d8deeb` | white 8% | Dividers, panels |
| `border-strong` | `#b9c2d6` | white 16% | Secondary buttons |
| `border-control` | `#7f89a1` | white 36% | Inputs, selects |

Brand scales behind these: navy `#05070f` `#0a0e1c` `#10162b` `#182140` `#22305c`; blue `#2f6bff` `#4f8bff` `#7fb0ff`; gold `#c9a04a` `#e3c887`. The dark accent fill is `#2c68fb`, not `#2f6bff`, because white on the latter is 4.499:1.

### Contrast (WCAG 2.2, computed)

Worst case over `surface`, `canvas`, `surface-raised` and a 10% tint of the colour itself on each of them. AA needs 4.5 for text, 3.0 for control borders and focus rings.

| Text | Light worst | Dark worst |
| --- | --- | --- |
| `foreground` | 13.77 | 12.23 |
| `secondary` | 7.85 | 7.51 |
| `muted` | 4.85 | 5.10 |
| `accent-text` | 4.96 | 6.46 |
| `success` | 4.93 | 7.33 |
| `caution` | 5.10 | 8.35 |
| `critical` | 5.08 | 5.51 |
| `premium` | 4.91 | 8.43 |
| white on `primary` | 6.49 | 4.69 |
| white on `primary-hover` | 8.22 | 6.04 |
| `border-control` on backgrounds (3.0) | 3.10 | 3.27 |
| focus ring on backgrounds (3.0) | 5.74 | 7.74 |

### Type

One family, Inter (`next/font`). JetBrains Mono (`font-mono`) for hashes and reference numbers only.

| Role | Classes |
| --- | --- |
| Caption, badge, table header | `text-xs` (12/16) |
| Body, table, button, label | `text-sm` (14/20) |
| Panel and section title | `text-base font-semibold` (16/24) |
| Page title | `text-2xl font-semibold tracking-[-0.02em]` (24/32) |

**12px is the floor. `text-[10px]` and `text-[11px]` are banned.** Weights 400, 500, 600. Figures that line up use `tabular-nums`. Sentence case; no tracked uppercase.

### Space, radius, depth

- 4px grid: steps `1 2 3 4 6 8 12` (4–48px). No new `*-0.5`, `*-1.5`, `*-2.5`, `*-3.5` for layout (badge padding is the one exception).
- Radius: `rounded-sm` 6px for badges, `rounded-md` / `rounded-lg` 8px for everything else.
- Depth: `shadow-panel` on panels, `shadow-overlay` on dialogs, drawers and menus. Nothing else.
- Controls: at least 36px high from 640px up, 44px below. Inputs use 16px text below 640px.

### Deprecated aliases (removed once screens migrate)

`glass-panel` → `Panel`; `btn-cta` / `btn-secondary` → `Button`; `skeleton` → `Skeleton`; `text-highlight` and `var(--accent-highlight)` → `accent-text`; `text-primary` (renders as `accent-text`) → `text-accent-text`; `font-display` → remove.

## 3. Layout

- From 1024px: left sidebar (section names, Help), 56px header (tender switcher, source badge, EN·FR, theme, alerts, user menu with role, Users and Sign out).
- Below 1024px: one header row (menu, tender, alerts, account); navigation, EN·FR and theme live in the menu drawer.
- Content column is at most 1280px. Sticky headers use `top: var(--sticky-top)`.
- Do not hide horizontal overflow; fix its cause (`min-w-0`, `grid-cols-1`, wrapping).

## 4. Motion

Tokens: `--ease-out: cubic-bezier(0.23,1,0.32,1)` (utility `ease-out`), `--ease-drawer: cubic-bezier(.32,.72,0,1)`, `--duration-press` 120ms, `--duration-ui` 180ms, `--duration-overlay` 220ms.

| What | How |
| --- | --- |
| Press | `scale(.97)`, 120ms ease-out (built into `Button`) |
| Hover, selection | colour only |
| Dialog, user menu | opacity + `scale(.97)`, in 180ms, out 120ms |
| Drawer | `translateX`, in 220ms ease-drawer, out 160ms |

Entrances use `@starting-style`. Animate only transform, scale, translate and opacity. No page, tab, list or stagger animation: this is a daily tool. Loops (spinner, pulse) are `motion-safe:` only. Under `prefers-reduced-motion` there is no movement; colour and opacity changes remain. Never `transition-all` or `ease-in`.

## 5. Copy

Plain and task-led, in EN and FR (`lib/i18n.tsx`, `lib/labels.ts`).

- Name the user's task: "Sign-offs", "Export", "Check history", "Preview draft", "Sanctions check", "Landed cost", "Users", "Role".
- Buttons say what happens ("Import tender", not "Select & open").
- Errors say what failed and what to do. Disabled actions say why.
- No raw codes, protocol or table names as primary text (no RLS, SSE, BFF, outbox, API versions, state machine).
- No boasts ("zero hallucination", "immutable", "deterministic") and no "AI" unless AI acted.

## 6. CYRKIL brand and schema (kept)

- Dark `#080c14` and light `#f3f5fa` themes; the `EN`/`FR` switcher; the theme toggle (sun/moon, `aria-label="Toggle light/dark theme"`).
- Tender pipeline stepper: `INGEST → RETRIEVE → ACT → AUDIT`. A step is only shown done when the data says so.
- `Connect → Reason → Audit` ("Your systems, data stays in the EU" → "Governed agents, grounded in your data" → "Every step logged and explainable"): login page only, once.
- **Evidence Vault** keeps its name.
- Governance lines: "Human in the loop · Commitments need human approval", "Governance by design · EU AI Act · GDPR".
- **`AI SYSTEM — NOT A HUMAN`** badge (`AiDisclosureBadge`) on real AI output only: ask mode, AI Lab, drafts. Never on deterministic results or portal search.
- **`SIMULATED TRIAL SEED`** badge on all trial seed data.
- Brand mark: `cyrkil.fr/assets/img/cyrkil-mark.png`; the app currently draws `CyrkilLogo` (SVG).

## 7. Banned

Sparkle icons · icons in tinted squares · gradient text, buttons or borders · glows, glass and backdrop blur · photos and illustrations · cards inside cards · icon-heading-text card grids · 01/02/03 decoration · uppercase eyebrow labels · mono as a "technical" costume · status shown by colour alone · decorative green · arbitrary `*-[var(--…)]` classes where a theme utility exists · text under 12px.
