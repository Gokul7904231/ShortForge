# ShortForge FactoryOS — Design System Specification (OpenDesign)

> **Single Source of Truth** for all UI/UX implementations, layouts, motion curves, and visual quality gates across ShortForge FactoryOS.

---

## 1. Core Visual Philosophy: "Industrial Precision"

ShortForge FactoryOS is a high-throughput video manufacturing control plane. Its visual language balances:
- **Utilitarian Elegance:** Dense information architecture without clutter; telemetry and job state at a glance.
- **Physical Materiality:** 3-tier dark surfaces (`--surface-0` through `--surface-3`), physical depth shadows, and crisp 1px borders.
- **High-Signal Color:** Deep slate/navy canvases accented by Signal Amber (`#f59e0b`) for active processes and Cyber Cyan (`#06b6d4`) for verified telemetry.

---

## 2. Token Architecture (`tokens.css`)

All components MUST bind directly to the CSS tokens defined in [tokens.css](file:///c:/Users/ASUS/OneDrive/Desktop/123/aishorts/tokens.css):

| Layer | Token | Value / Purpose |
| :--- | :--- | :--- |
| **Canvas** | `--surface-0` | `#0a0d14` (Deep canvas, window root) |
| **Card / Panel** | `--surface-1` | `#111726` (Primary container elevation) |
| **Modal / Popover** | `--surface-2` | `#192237` (Floating dialogs, menus, overlays) |
| **Active / Hover** | `--surface-3` | `#222e49` (Selected rows, active tabs, hover states) |
| **Accent Primary** | `--color-primary` | `#f59e0b` (Signal Amber: primary actions, progress) |
| **Accent Status** | `--color-accent` | `#06b6d4` (Cyber Cyan: telemetry, verified gates) |
| **Heading Font** | `--font-display` | Space Grotesk / Outfit (`tracking: -0.035em`) |
| **Body Font** | `--font-sans` | Plus Jakarta Sans / Geist (`tracking: -0.01em`) |
| **Code / Metrics** | `--font-mono` | JetBrains Mono / Fira Code |

---

## 3. Mandatory Anti-Slop Directives

Every UI component and page created or modified must strictly pass the following checks:

1. **NO Generic Defaults:**
   - 🚫 FORBIDDEN: Unstyled generic `Inter`, Bootstrap-like rounded buttons, or purple-to-pink gradient cards.
   - ✅ REQUIRED: Custom font stack with intentional letter-spacing:
     - Headers: `tracking-tight` (`-0.035em`).
     - Micro-labels / Badges: `tracking-wide` (`0.075em`), uppercase, semi-bold.
2. **Strict 3-Tier Surface Hierarchy:**
   - Elements must never float on arbitrary hex colors. Surface nesting must follow: `Canvas (0) -> Panel (1) -> Popover/Card (2) -> Active/Hover (3)`.
   - 1px border rule: Borders must be translucent (`rgba(255,255,255,0.07)` to `rgba(255,255,255,0.14)`), never stark gray.
3. **Mandatory 4-State Completeness:**
   Every data-driven component MUST implement all four states before shipping:
   - **Loading State:** Skeleton shimmer matching the exact layout dimensions (no generic spinners centered in blank boxes).
   - **Empty State:** Contextual icon/illustration, descriptive title, supporting copy, and an immediate primary CTA button.
   - **Error State:** High-contrast warning message with specific failure reason and a 1-click retry or recovery path.
   - **Active/Focus State:** Accessible 2px focus ring with 2px offset (`ring-2 ring-amber-500/80 ring-offset-2 ring-offset-slate-950`).

---

## 4. Four-Stage Progressive Design Pipeline

When executing design or frontend tasks, the agent MUST execute sequentially through the four stages, loading **only ONE specialized skill per stage**:

```
 ┌─────────────────┐       ┌─────────────────┐       ┌─────────────────┐       ┌─────────────────┐
 │   Stage 1:      │       │   Stage 2:      │       │   Stage 3:      │       │   Stage 4:      │
 │   1-tokens      │ ───►  │   2-layout      │ ───►  │   3-motion      │ ───►  │   4-audit       │
 │                 │       │                 │       │                 │       │                 │
 │ (Token Contract)│       │ (Component Tree)│       │(Micro-interact) │       │ (Visual Gates)  │
 └─────────────────┘       └─────────────────┘       └─────────────────┘       └─────────────────┘
```

1. **Stage 1 (`1-tokens`):** Verify or extend `tokens.css` and `DESIGN.md`. (Select: `design-system` or `figma-designer`).
2. **Stage 2 (`2-layout`):** Build responsive layout, hierarchy, and 4 states. (Select: `ui-ux-pro-max`, `ui-styling`, or `landing-page-design`).
3. **Stage 3 (`3-motion`):** Add spring curves, entry/exit transitions, and layout morphs. (Select: `emil-design-eng`, `animate`, or `apple-design`).
4. **Stage 4 (`4-audit`):** Audit contrast, responsive reflow, mobile tap targets, and visual quality. (Select: `antislop-ui`, `antislop-layoutmobile`, or `antislop-human`).

---

## 5. Visual Inspection Gate (Pre-Completion)

Before any UI task is marked complete:
- Inspect Desktop viewport (`1440x900`).
- Inspect Mobile viewport (`390x844`).
- Verify zero horizontal scrollbars, minimum 44x44px touch targets on mobile, and WCAG AA contrast on all text.
