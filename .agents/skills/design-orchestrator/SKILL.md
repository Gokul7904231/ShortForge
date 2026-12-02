---
name: design-orchestrator
description: "Master UI/UX design orchestrator. Coordinates all design, frontend, and interface tasks across a strict 4-stage pipeline (1-tokens, 2-layout, 3-motion, 4-audit), loading only ONE specialized skill per stage to conserve token context. Reads DESIGN.md and tokens.css as the single source of truth, enforces strict anti-slop rules (no generic Inter or purple gradients, 3-tier surface hierarchy, mandatory loading/empty/error states), and executes a desktop/mobile visual inspection gate."
argument-hint: "[feature-or-screen-name] [--stage 1|2|3|4]"
---

# Master Design Orchestrator

The **Design Orchestrator** is the central conductor for all UI, UX, and frontend design engineering in this codebase.

It eliminates generic "AI slop" and context bloat by enforcing:
1. **Single Source of Truth:** `DESIGN.md` and `tokens.css` (OpenDesign format) govern all styling.
2. **Context-Saving 4-Stage Pipeline:** Only **ONE** specialized skill is loaded per step instead of loading all design skills simultaneously.
3. **Mandatory 4-State UI Contract:** Every component must provide Loading, Empty, Error, and Active/Focus states.
4. **Visual Inspection Gate:** Validation across Desktop (1440x900) and Mobile (390x844) viewports before finishing.

---

## The 4-Stage Progressive Execution Pipeline

When given a UI, component, or screen task, execute the stages sequentially. **Load ONLY the single selected skill for that stage.**

```
 ┌──────────────────────┐     ┌──────────────────────┐     ┌──────────────────────┐     ┌──────────────────────┐
 │  Stage 1: 1-tokens   │ ──► │  Stage 2: 2-layout   │ ──► │  Stage 3: 3-motion   │ ──► │   Stage 4: 4-audit   │
 │                      │     │                      │     │                      │     │                      │
 │ Token Architecture   │     │ Component Structure  │     │ Fluid Physics        │     │ Anti-Slop & Visual   │
 │ Single Source Truth  │     │ 4 Mandatory States   │     │ Micro-interactions   │     │ Viewport Inspection  │
 └──────────────────────┘     └──────────────────────┘     └──────────────────────┘     └──────────────────────┘
```

---

### Stage 1: Token Architecture (`1-tokens`)
**Goal:** Verify, bind, or extend design tokens before touching markup.

1. **Read Single Source of Truth:**
   - Read [`DESIGN.md`](file:///c:/Users/ASUS/OneDrive/Desktop/123/aishorts/DESIGN.md) and [`tokens.css`](file:///c:/Users/ASUS/OneDrive/Desktop/123/aishorts/tokens.css).
2. **Select & Load Exactly ONE Skill:**
   - **`design-system`** (`.agents/skills/design/1-tokens/design-system/SKILL.md`): Use for general token architecture, CSS custom properties, and semantic mapping.
   - **`figma-designer`** (`.agents/skills/design/1-tokens/figma-designer/SKILL.md`): Use when translating components, styles, or variables from a Figma file or Figma MCP.
   - **`brand`** (`.agents/skills/design/1-tokens/brand/SKILL.md`): Use when defining brand identity, corporate identity programs, or primary color palettes.
3. **Gate 1 Passage Check:**
   - [ ] All colors map to `--surface-0`..`--surface-3`, `--color-primary`, or `--color-accent`.
   - [ ] Typography uses `--font-display`, `--font-sans`, or `--font-mono` with explicit tracking (`--tracking-tight`, `--tracking-wide`).
   - [ ] No hardcoded arbitrary hex values in components.

---

### Stage 2: Component Layout & State (`2-layout`)
**Goal:** Construct semantic markup, responsive layout, and the 4 mandatory states.

1. **Select & Load Exactly ONE Skill:**
   - **`ui-ux-pro-max`** (`.agents/skills/design/2-layout/ui-ux-pro-max/SKILL.md`): Use for comprehensive UI/UX intelligence, complex dashboards, multi-stack component patterns, and 130 UX guidelines.
   - **`ui-styling`** (`.agents/skills/design/2-layout/ui-styling/SKILL.md`): Use for Tailwind CSS utility styling + Radix/shadcn accessible components and dark mode.
   - **`landing-page-design`** (`.agents/skills/design/2-layout/landing-page-design/SKILL.md`): Use for high-converting marketing pages, heroes, and feature grids.
   - **`pick-ui-library`** or **`prototype`**: Use only when evaluating a new library or building a disposable prototype.
2. **Mandatory 4-State Completeness Rule:**
   - **Loading:** Skeleton placeholder matching exact dimensions (never a bare spinner centered in a blank frame).
   - **Empty:** Graphic/icon, concise explanation, and an actionable primary CTA button.
   - **Error:** High-contrast warning message with recovery button or fallback action.
   - **Active / Focus:** High-contrast 2px focus ring with offset (`ring-2 ring-amber-500/80 ring-offset-2 ring-offset-slate-950`).
3. **Gate 2 Passage Check:**
   - [ ] All 4 states implemented and verified in code.
   - [ ] Responsive grid/flex layout scales down to mobile viewport without clipping.

---

### Stage 3: Motion & Micro-Interactions (`3-motion`)
**Goal:** Add fluid, physics-based motion without lag or unmotivated animation.

1. **Select & Load Exactly ONE Skill:**
   - **`emil-design-eng`** (`.agents/skills/design/3-motion/emil-design-eng/SKILL.md`): Use for Emil Kowalski-style micro-interactions, layout transitions, and high-polish details.
   - **`animate`** (`.agents/skills/design/3-motion/animate/SKILL.md`): Use when building custom CSS/JS animations, timing functions, or interruptible transitions.
   - **`apple-design`** (`.agents/skills/design/3-motion/apple-design/SKILL.md`): Use for iOS/macOS-style spring curves, momentum, gestures, and drawer sheets.
   - **`find-animation-opportunities`**: Use when assessing where motion is missing.
2. **Motion Rules:**
   - Keep durations tight: 150ms for micro-feedback, 250ms for dialogs/cards, 400ms for large page transitions.
   - Use spring physics (`cubic-bezier(0.16, 1, 0.3, 1)`) over linear or generic ease-in-out.
   - Always include `@media (prefers-reduced-motion: reduce)` fallback.
3. **Gate 3 Passage Check:**
   - [ ] Transitions feel physical and interruptible.
   - [ ] Zero layout shift or frame jank during entry/exit.

---

### Stage 4: Anti-Slop Audit & Visual Inspection (`4-audit`)
**Goal:** Run automated anti-slop filters and execute the visual screenshot inspection gate.

1. **Select & Load Exactly ONE Skill:**
   - **`antislop-ui`** (`.agents/skills/design/4-audit/antislop-ui/SKILL.md`): Audits visual slop: 3-tier surfaces, shadow hierarchy, typography tracking, and strips generic AI defaults.
   - **`antislop-layoutmobile`** (`.agents/skills/design/4-audit/antislop-layoutmobile/SKILL.md`): Audits mobile layout: tap targets (min 44x44px), responsive reflow, and zero horizontal scroll.
   - **`antislop-human`** (`.agents/skills/design/4-audit/antislop-human/SKILL.md`): Audits WCAG AA contrast, keyboard accessibility, and screen reader labels.
   - **`review-animations`** (`.agents/skills/design/4-audit/review-animations/SKILL.md`): Audits motion performance, excess duration, and curve consistency.
2. **Visual Inspection Gate:**
   - Launch or inspect the UI using Antigravity browser tools.
   - Check **Desktop Viewport** (`1440x900`).
   - Check **Mobile Viewport** (`390x844`).
   - Verify that all fonts, contrast levels, and interactive states render cleanly.
3. **Gate 4 Passage Check:**
   - [ ] Passed anti-slop audit (no generic purples, unstyled Inter, or floating cards).
   - [ ] Zero horizontal overflow on mobile (`390px`).
   - [ ] Contrast meets WCAG AA standards.

---

## Quick Reference: Skill Routing Matrix

| Stage | Focus Area | Candidate Skills (Choose 1) | Canonical Path in `.agents/skills/design/` |
| :--- | :--- | :--- | :--- |
| **Stage 1** | **Tokens & Identity** | `design-system`<br>`figma-designer`<br>`brand` | `design/1-tokens/design-system/`<br>`design/1-tokens/figma-designer/`<br>`design/1-tokens/brand/` |
| **Stage 2** | **Layout & States** | `ui-ux-pro-max`<br>`ui-styling`<br>`landing-page-design` | `design/2-layout/ui-ux-pro-max/`<br>`design/2-layout/ui-styling/`<br>`design/2-layout/landing-page-design/` |
| **Stage 3** | **Motion & Polish** | `emil-design-eng`<br>`animate`<br>`apple-design` | `design/3-motion/emil-design-eng/`<br>`design/3-motion/animate/`<br>`design/3-motion/apple-design/` |
| **Stage 4** | **Anti-Slop Audit** | `antislop-ui`<br>`antislop-layoutmobile`<br>`antislop-human` | `design/4-audit/antislop-ui/`<br>`design/4-audit/antislop-layoutmobile/`<br>`design/4-audit/antislop-human/` |
