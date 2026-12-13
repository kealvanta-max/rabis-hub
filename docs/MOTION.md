# Motion layer

Ten motion features, in `src/components/motion/`. This file is the reference for
using them and for the three constraints that decide almost every line in them.

```
src/components/motion/
  pointer.ts            capability hooks (fine pointer, reduced motion)
  magnetic-button.tsx   MagneticButton, the pull
  interactions.tsx      MagneticPull (inside a link), HoverFeedback (card sheen)
  spotlight.tsx         PointerSpotlight, the hero glow
  tilt-card.tsx         TiltCard, 3D lean
  scroll-reveal.tsx     ScrollReveal / RevealItem / Reveal, stagger container
  animated-menu.tsx     AnimatedMenu, useDismiss, useMenu
  custom-cursor.tsx     CustomCursor, dot plus lagging ring
  back-to-top.tsx       BackToTop
  decorations.tsx       the two above, as one deferred chunk
```

## The three constraints

**1. No style attributes.** Production serves `style-src-attr 'none'`. A React
`style` prop, a framer `style={{ rotateX }}` and an `initial={{ opacity: 0 }}`
all compile to one, and in production the blocked value stays frozen at whatever
the server prerendered. Every runtime transform in this folder is therefore a CSS
custom property written with `element.style.setProperty` (CSSOM, allowed) and read
by a class in `globals.css`.

| Component | Writes | Read by |
| --- | --- | --- |
| `CustomCursor` | `--cursor-x`, `--cursor-y` | `.cursor-dot`, `.cursor-ring` |
| `PointerSpotlight` | `--spot-x`, `--spot-y`, `--spot-on` | `.spotlight-glow` |
| `MagneticButton`, `MagneticPull` | `--magnet-x`, `--magnet-y` | `.magnetic` |
| `TiltCard` | `--tilt-x`, `--tilt-y` | `.tilt` |
| `HoverFeedback` | `--sheen-x`, `--sheen-y` | `.hover-sheen::after` |

**2. Nothing is hidden at rest.** A landing section cannot start at `opacity: 0`,
because that is a prerendered style attribute the policy freezes, and because a
crawler should not meet invisible copy. `ScrollReveal`'s hidden state is `{}` and
its visible state is the position the element is already in:

```tsx
const hidden: Variants = {};                                  // nothing is displaced
const visible: Variants = { opacity: 1, y: 0, ... };           // where it already sits
```

Components that mount after an effect (the cursor, back-to-top) may use a real
hidden state: there is no prerendered markup to freeze.

**3. Touch and reduced motion are not "reduced", they are off.** `useRichPointer()`
is `(pointer: fine) and (hover: hover)` **and** `(prefers-reduced-motion: no-preference)`.
Without it, `TiltCard` returns a plain `div`, `PointerSpotlight` and `CustomCursor`
render nothing, `MagneticPull` returns a static wrapper. CSS mirrors this with
`@media (hover: hover) and (pointer: fine)` around every `:hover` transform, so a
touch screen does not leave a card lifted after a tap.

## Using them

### Magnetic pull on a primary CTA

Only the primary action, and only one per screen. Keep the anchor:

```tsx
<Link href="/auth?mode=signup" className="group relative inline-block">
  <MagneticPull>
    <ShimmerButton asChildOfLink>Join Rabi&apos;s plan</ShimmerButton>
  </MagneticPull>
</Link>
```

`MagneticPull` renders a `div` inside the `anchor`; the pull is 10px, capped, and
zero on touch. `ShimmerButton asChildOfLink` renders a `span` rather than a
`button`, because a button inside an anchor is invalid HTML and gives a screen
reader two controls for one action. The text stays inside the anchor, so the
anchor keeps its accessible name.

For a real `<button>` (a dialog action, say), use `MagneticButton` directly. It
has the same guard and the same 48px minimum.

### Tilt on a grid of cards

```tsx
<TiltCard className="h-full">
  <PlanCard ... />
</TiltCard>
```

Six degrees, rotate only, plain `div` on touch.

### Scroll reveal with a stagger

```tsx
<ScrollReveal className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" key={categoryKey}>
  {plans.map((plan) => (
    <RevealItem key={plan.id}>
      <PlanCard ... />
    </RevealItem>
  ))}
</ScrollReveal>
```

The `key` matters on a tabbed grid: changing it remounts the container, which
replays the stagger when the member switches pricing category. Without it the new
cards appear instantly while the old ones animated.

For one heading or paragraph, use `<Reveal delay={0.1}>`.

### Dropdowns

```tsx
const { open, setOpen, trigger, ... } = useMenu();
const wrap = useRef<HTMLDivElement>(null);

<button ref={trigger} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />
<AnimatedMenu open={open} label="Profile" align="right" className="mt-2 w-56 right-0 top-full">
  ...
</AnimatedMenu>
```

`AnimatedMenu` owns `AnimatePresence`, the 0.16s fade and the `scale(0.96)` from
`origin-top-right`. Use `origin="origin-bottom-left md:origin-top-right"` for a
panel that flips above its trigger on a phone, as the language picker does. Pair
it with `useDismiss(open, close, wrap, trigger)` so Escape closes it and returns
focus to the trigger.

### Hover feedback

Class-based, so it works in a server component:

```tsx
<Link className="hover-lift hover-sheen ...">   // card: lift plus border
<button className="hover-glow ...">             // button: 1.03 scale plus halo
```

For a sheen that follows the pointer, wrap in `HoverFeedback` (client) instead.

### Hero spotlight

```tsx
<section className="relative ... hero-dots">
  <PointerSpotlight />
```

Absolute, `pointer-events-none`, under the copy. Nothing renders on touch.

### Smooth scrolling and anchors

Already in `src/components/providers/smooth-scroll.tsx`, one instance for the app.
Anchor links glide because `anchors` is on; the fixed header is cleared by adding
`scroll-mt-24` to any section an anchor points at. Never mount a second
`ReactLenis`.

### Back to top

Nothing to wire: `MotionDecorations` mounts it from the root layout, in a chunk
that is not in any route's first load.

## Adding a new effect

1. Gate it on `useRichPointer()` (or `useMotionAllowed()` for non-pointer motion).
2. Never write `style`; publish a `--name` through `style.setProperty` and read it
   from `globals.css`.
3. Never start prerendered content at `opacity: 0`.
4. Coalesce pointer moves to one write per frame.
5. Add a fence to `tests/motion-layer.test.ts` for whichever of the three
   constraints the effect could break.
