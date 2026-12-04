# Console — monochrome visual system

Reference: Vercel-style technical consoles. **Professional, minimalist and intuitive.**
It completely replaces the two previous directions (the original petrol/teal one and the
“Bakehouse” one). No trace of either must remain: no tickets, stamps, knobs, viewfinders,
tiles, teal, pills or upper-case mono labels.

## 1. Principles

1. **Monochrome.** White, black and greys. Colour appears only to communicate status:
   green = correct/resolved, amber = needs a person/waiting, red = error, block or escalation.
   No decorative colour, no brand accent.
2. **Patterns anyone already knows.** Header with tabs, tables, list + detail panel, segmented
   control, primary and secondary button. Nothing that has to be learnt.
3. **Little text.** One title per page and at most one line of description. Long explanations
   disappear; if something needs clarifying, use `title` or a grey line under the data.
4. **Hierarchy through typography, space and 1px borders.** No shadows, except on floating layers.
5. **Light and dark following the system**, with equal care for both (including
   `data-theme="light"` / `data-theme="dark"` if forced).
6. **Figures with `tabular-nums`.** IDs, technical names (`devices_restart_device`), branches, code
   and JSON in mono. Amounts in en-GB format (`US$0.20`, `€39.60`).

## 2. Tokens (`console/src/styles.css`)

Components use only `var(--…)`. Never literal colours.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | #ffffff | #0a0a0a | page and card background |
| `--bg-subtle` | #fafafa | #111111 | table headers, secondary areas |
| `--bg-muted` | #f2f2f2 | #1a1a1a | segmented control track, code |
| `--bg-hover` | #f5f5f5 | #1f1f1f | hover on rows and secondary buttons |
| `--border` | #ebebeb | #262626 | 1px borders |
| `--border-strong` | #d4d4d4 | #3a3a3a | input borders, strong separators |
| `--fg` | #0a0a0a | #ededed | main text |
| `--fg-muted` | #5c5c5c | #a1a1a1 | secondary text |
| `--fg-subtle` | #737373 | #8a8a8a | metadata, timestamps |
| `--primary` / `--primary-fg` | #0a0a0a / #ffffff | #ededed / #0a0a0a | primary button, inverted badge |
| `--success` / `--success-bg` | #15803d / #f0fdf4 | #4ade80 / rgb(34 197 94 / .12) | correct status |
| `--warning` / `--warning-bg` | #b45309 / #fffbeb | #fbbf24 / rgb(245 158 11 / .12) | needs a person |
| `--danger` / `--danger-bg` | #b91c1c / #fef2f2 | #f87171 / rgb(239 68 68 / .12) | error, block |
| `--focus` | #0a0a0a | #ededed | focus ring |

Typography: `--font-sans` **Geist**, `--font-mono` **Geist Mono**, served locally.
Scale: `--text-xs` 12 · `--text-sm` 13 · `--text-base` 14 · `--text-md` 16 · `--text-lg` 20 ·
`--text-xl` 24 · `--text-2xl` 32. Titles at 600 with `letter-spacing: -0.02em` from 20px up.
Shape: `--radius-sm` 4px (badges) · `--radius` 6px (buttons, inputs) · `--radius-lg` 8px
(cards, tables). `--shadow-overlay` only for floating panels.

## 3. States: fixed mapping

| Concept | Presentation |
|---|---|
| Case `resolved` | `StatusDot` success · "Resolved" |
| Case `open` / `running` | `StatusDot` neutral · "Open" / `pending` (pulse) · "In progress" |
| Case `waiting_approval` | `StatusDot` warning · "Pending approval" |
| Case `escalated` / `failed` | `StatusDot` danger · "Escalated" / "Failed" |
| Device `ok` · `restarting` · `paper_out` · `locked` · `offline` | success · pending · warning · danger · danger |
| Decision `deny` / `escalate` | `Badge` danger |
| Decision `approve` | `Badge` warning |
| Decision `auto` / `notify` / `shadow` | `Badge` neutral |
| Actor `rule` · `agent` · `human` | `Badge` neutral "Rule" · `Badge` inverted "AI" · `Badge` outline "Person" |
| Risk | `--fg-muted` text; `financial`, `physical`, `code` as `Badge` outline |
| Dial level | colourless `SegmentedControl`: *Observe only · Asks first · Acts and notifies · Acts on its own* |

## 4. Base components (`console/src/ui/`)

All with `<script setup lang="ts">`, typed props, `<style scoped>` with tokens, exported from
`console/src/ui/index.ts`.

- **`Button`** — `variant: 'primary' | 'secondary' | 'ghost' | 'danger'` (secondary by default),
  `size: 'sm' | 'md'`, `loading`, `disabled`, `as: 'button' | 'a'`, `href`. Height 32px (md) / 28px (sm).
  Primary: `--primary` background. Secondary: `--bg` with border. Danger: `--danger` text, border.
- **`Badge`** — `variant: 'neutral' | 'inverted' | 'outline' | 'success' | 'warning' | 'danger'`.
  12px, 500, `--radius-sm`, 20px high, no dot.
- **`StatusDot`** — `status: 'success' | 'warning' | 'danger' | 'neutral' | 'pending'`, `label?`.
  8px dot + text; `pending` with a soft pulse (no pulse with reduced motion).
- **`Card`** — `title?`, `description?`, `actions` slot, default slot, `padded` (true).
  1px `--border`, `--radius-lg`, `--bg` background. Header with a 14px 600 title.
- **`StatGrid` + `Stat`** — grid of cells separated by 1px borders within a single frame (like
  Vercel's usage metrics). `Stat`: `label`, `value`, `hint?`, `tone?: 'default' |
  'success' | 'warning' | 'danger'` (colours only the value when there is an alert).
- **`PageHeader`** — `title`, `description?`, `actions` slot. Title 24px 600.
- **`Tabs`** — `items: { id; label; count? }[]`, `modelValue`, `hrefFor?`. 2px `--fg` underline on
  the active one; inactive ones `--fg-muted`; `count` as a small grey number.
- **`SegmentedControl`** — `options: { value; label }[]`, `modelValue`, `size`, `disabled`,
  `ariaLabel`. `--bg-muted` track, active option `--bg` with border. `role="radiogroup"` and arrows.
- **`CodeBlock`** — `code`, `wrap?`, `maxHeight?`; discreet "Copy" button.
- **`EmptyState`** — `title`, `description?`, `action` slot. Centred, no icons.
- **`Timeline` + `TimelineItem`** — vertical list with a 1px line; `TimelineItem`: `status`
  (marker colour), `title`, `time?`, `meta` slot and default slot (detail).
- **`KeyValue`** — `items: { label; value }[]` or slots; rows with a `--fg-muted` label.
- **`RelativeTime`** — "12 s ago", with the full date in `title`.
- **`ThemeSwitcher`** — System · Light · Dark with hand-drawn 16px icons (monitor, sun, moon;
  `currentColor` stroke). By default, an icon segmented control with the look of `SegmentedControl`
  sm (`role="radiogroup"`, arrows, Home and End); `labels` adds the text; `compact` is a single 28px
  button that moves to the next theme. The state lives in `ui/theme.ts` (`useTheme()`, key
  `console.theme` in `localStorage`; `system` removes `data-theme`). `index.html` applies the saved
  theme before first paint.
- Global classes in `styles.css`: `table.table` (`--bg-subtle` header, rows with border, hover),
  `.mono`, `.num`, `.muted`, `.subtle`, consistently styled native inputs/selects,
  `pre.diff` with `.diff-add` / `.diff-del` / `.diff-hunk` (`--success-bg` / `--danger-bg`
  backgrounds).

## 5. Structure (`App.vue`)

- **Fixed 56px header**, bottom border:
  - Left: sober brand — an 18px square filled with `--fg` and the text **Agent console** at 14px
    600; then a grey `/` and **Demo** in `--fg-muted`.
  - Right: `StatusDot` "Live" / "Disconnected"; AI mode `Badge` ("Simulated" neutral, real provider
    outline with the model); `ThemeSwitcher` with icons only (`compact` below 768px, where "Live" is
    left as just the dot; hidden at 370px or less); `Button` secondary **Demo director**; `Button`
    secondary **Reset demo** which, when pressed, turns into danger **Confirm reset** for 4 s.
- **Tabs** below the header, also fixed: Overview · Devices · Code · Invoices · Support · Cases ·
  Approvals (with counter) · The dial · Agents. Hash navigation as now (including `#cases/<id>` and
  the global `open-case` event).
- **Content**: `max-width: 1200px`, centred, 32px padding (16px on mobile), generous vertical space
  between blocks (24–32px).
- **Demo director**: 360px panel docked on the right, below the header, left border, with its own
  scroll. "Demo director" header + ghost button **Collapse**. Scenarios grouped by project (12px
  `--fg-muted` label); each one: number in grey mono, 14px 500 title, description in `--fg-muted`
  clamped to 2 lines (full text in `title`), `Button` sm secondary **Launch** (loading while it
  runs). The result appears below the scenario on one line with a `StatusDot` and **View case**
  links. Below 1200px it is a floating panel over the content with `--shadow-overlay`. Open by
  default from 1280px up.
- Hidden route `#showcase` with all the `ui/` components in their variants, for review.

## 6. Views

All of them keep their functionality, data, links and the texts quoted in `DEMO.md`: tab names,
scenario titles, **Launch**, **View case**, **Approve**, **Reject**, **Collapse**,
**Demo director**, **Reset demo**, **Confirm reset**, **Back to configuration** and the four levels.

- **Overview** — `PageHeader` without a long description. `StatGrid` of 6: Cases · Without human
  intervention · Pending approvals · AI cost · Rule actions / AI calls · Policy blocks. Below, two
  columns: **Activity** (card with a live list: time in mono, actor `Badge`, text, case in
  `--fg-muted`, amount on the right if it is AI; filters with `SegmentedControl`: All · Rules · AI ·
  People · Blocks) and a sidebar with **Running** (agents running, "N of 3") and **By project**
  (compact table: project, cases, resolved, cost).
- **Cases** — list on the left (320px) with search, status filter (`SegmentedControl` or select) and
  rows: title, scope in grey, `StatusDot`, amount. Detail on the right: title, status `StatusDot`,
  metadata row (project, agent, scope, created); small `StatGrid` Rules · AI · Total; **Trace** as a
  `Timeline` (llm: model, tokens, cost, latency in `meta`; policy: decision `Badge` and reason; tool:
  excerpt); the case's approvals.
- **Approvals** — small `StatGrid`: Approved · Rejected · Rate. **Pending** as clean cards: summary
  at 14px 600, `KeyValue` (Action in mono, Scope, Proposed by with `Badge`, Risk), reason in
  `--fg-muted`, collapsible JSON input with `CodeBlock`, optional comment, `Button` primary
  **Approve** and secondary **Reject**; after deciding, status with `StatusDot`
  ("Approved and executed" / "Rejected" / "Failed"). **History** as `table.table`.
- **The dial** — one line of description: the level is a ceiling; conditions only lower it or block.
  Per project, a `Card` with `table.table`: Action (readable name + grey mono id), Risk, **Level**
  (`SegmentedControl` with the four levels), Conditions (lines "If … → Blocks" in `--fg-muted` with a
  decision `Badge`) and Exceptions (`Badge` outline "Pan de Pueblo · Asks first"). Toggle to show
  read-only actions too. **Per-customer exceptions** card with a table and a form to add (selects)
  and remove. `Button` secondary **Back to configuration**. Discreet "Applied" confirmation next to
  the control.
- **Agents** — `Card` grid: name, short description, `KeyValue` (Project, Model, Effort, Max. turns,
  Budget), tools as a mono list with their level in a `Badge`, and the collapsible YAML manifest in a
  `CodeBlock`. One line at the top: "Each agent is one YAML file."
- **Devices** — `StatGrid`: Shops · With a fault · Restarting · Payments in progress · Payment
  terminals on 2.14.2 · on 2.14.3. Per customer, a `Card` with `table.table`: Shop (name + city),
  Opening hours, Payment terminal / Printer / Router (each cell: `StatusDot` + version in mono),
  Restarts (last hour), link to the open case. At the side or below: **Shop notices** and
  **Technician visits** as simple lists. The "devices operational" notice only when it is true
  (current `allQuiet` logic).
- **Code** — header with the component and version `Badge` (mono). List of PRs (table or rows) and
  detail: title, `StatusDot` (Pending approval / Merged), branch in mono, case, description,
  **Tests** as two figures "Before 5 ✓ 1 ✗ → After 6 ✓ 0 ✗", and **Diff** in `pre.diff` with
  optional line numbers. Next to the version, `Badge` "Local repository" or, with GitHub connected,
  linked `Badge` outline "GitHub · owner/name"; if GitHub is configured but cannot be used, the
  warning on one line with `StatusDot` warning. With GitHub, each PR links **View on GitHub ↗**. The
  demo does not add CI to the repository: without it (`ci: 'none'`) no CI row is shown and nothing in
  red for that, and the visible tests are the agent's. If the repository had CI, it is shown with a
  `StatusDot`: In progress · Tests passing · Tests failing. A PR closed without merging stays as
  "Closed" (neutral).
- **Invoices** — `StatGrid`: Invoices reviewed · Findings by rules (cost US$0.00) · Findings by AI
  (cost US$x) · Impact detected. **Findings** in `table.table`: Invoice (mono), Layer (`Badge` "Rule"
  neutral / "AI" inverted), Finding, Impact (right), Status, Case. **Invoices** in `table.table` with
  Draft/Issued status as a `Badge`.
- **Support** — if there is an injection, a discreet notice in `--danger-bg` with a `--danger` border
  and a "View ticket" button. Inbox as an e-mail-style list (sender, subject, shop,
  category/priority in a `Badge`, status with `StatusDot`, time) and a detail panel with the body,
  draft or sent reply and, on the suspicious ticket, `Badge` danger "Injection detected" and the
  blocked action.

## 7. Forbidden

- Non-status colour; gradients; shadows on cards; emoji; illustrations; icon libraries; visual
  metaphors (tickets, stamps, knobs, viewfinders, tiles).
- Eyebrows in spaced upper-case mono; coloured pills for everything; teal/petrol; cream/terracotta.
- Explanatory paragraphs in the interface.
- Third-party logos, names or brands in the interface.
- Touching `api.ts`, `live.ts` or the backend; renaming the script's texts (§ 6).
