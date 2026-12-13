import { Check, Home, MessageCircle, ShoppingBag, Wifi } from "lucide-react";

import { planFacts } from "@/lib/plan-facts";
import { cedis } from "@/lib/plan-math";

/**
 * The right half of the hero.
 *
 * What was here before was a Lottie scene, and `public/animations/savings-hero.json`
 * is a 104 byte placeholder with zero layers: it rendered an empty 500 pixel box.
 * Underneath it sat a 320 pixel globe of Ghana shown only below `md`, which meant
 * a desktop visitor got the empty box, no globe, and a third of the viewport as
 * flat gradient. That is the void in the screenshot.
 *
 * So the visual is real markup. A phone, running the round that is actually
 * running: the figures come from `planFacts("daily-12")`, the same module the
 * pricing cards and the signup picker read, so this can never drift from them.
 *
 * Three decisions worth knowing:
 *
 *   - **No stock photo of a phone.** A rendered mockup weighs nothing, stays
 *     sharp at any density, translates into all six languages, and cannot go
 *     stale when the brand changes. A photo would be 200 KiB and would show
 *     someone else's interface.
 *
 *   - **No `style` attributes.** Production serves `style-src-attr 'none'`, so
 *     every surface, bevel and highlight is a shipped class. See `.device-*` in
 *     `globals.css`.
 *
 *   - **Legible if it fails.** The phone is decoration for a screen that already
 *     says everything in words. If a visitor strips CSS, they get a short list of
 *     the round's numbers in the reading order of the conversation they show.
 */

/*
 * The round that is running, named once. Every figure below is derived from it,
 * which is the point: change the plan id and the whole mockup follows.
 *
 * It is deliberately the floor plan, the same GH₵6 the badge beside the headline
 * and the CTA both quote, and the same one the stats strip describes. An earlier
 * draft used the GH₵12 round because its payout is the better known figure, and
 * the phone then said "4 days" eight lines under a stat that said "5 days". Two
 * true numbers that disagree read as one lie.
 */
const ROUND = planFacts("daily-6");

/*
 * The slots the round is filling, two of them paid. A row of bars is the cheapest
 * honest way to show a rotating susu: the pot fills, and her turn is one of a
 * couple of dozen rather than one of a thousand.
 *
 * Fifteen is the length because that is what every daily plan publishes; the
 * count is read back from the plan below, so this constant only has to be long
 * enough to render.
 */
const SLOT_BARS = 15;
const PAID_SO_FAR = 2;

const DOCK = [
  { label: "Home", icon: Home, active: true },
  { label: "Plans", icon: ShoppingBag, active: false },
  { label: "Chat", icon: MessageCircle, active: false },
];

/**
 * The three messages of a round, in the order they happen in the group.
 *
 * No figure is typed here. The opening line is built from the plan at render
 * time, so there is exactly one place the amount is written on this screen and
 * it is the same `planFacts` call the rest of the app uses.
 */
const THREAD = [
  /* `{slots}` is filled in below, so the count is the plan's own. */
  { from: "rabi", text: `Round 4 is open. {amount} a day, {slots} slots.` },
  { from: "member", text: "Sent, MTN MoMo." },
  { from: "rabi", text: "Confirmed. You are {paid} of {slots} paid." },
];

export default function HeroVisual() {
  /*
   * The figures come from static data, so a missing plan is a programming error,
   * not a runtime state: there is no guest to serve and no network to wait on.
   *
   * The real guard is `tests/plans.test.ts`, which asserts every published plan
   * resolves, and the pricing section, which reads the same map: if this were
   * null the landing page would already be broken above the fold. What this
   * throw buys is that the break is loud in the console the first time anyone
   * opens the page after a bad rename, instead of the mockup quietly showing a
   * stale price nobody edited.
   *
   * A hardcoded fallback was the alternative and it is the worse one: a GH₵6
   * pair sitting in the component would survive the rename and become the fifth
   * place a price is written down.
   */
  if (!ROUND) throw new Error("hero-visual: planFacts('daily-6') returned no plan");

  const daily = cedis(ROUND.amount);
  const payout = cedis(ROUND.payout);
  const paidIn = cedis(ROUND.totalPaid);
  const slots = ROUND.members ?? SLOT_BARS;
  const bars = Array.from({ length: slots }, (_, index) => index < PAID_SO_FAR);

  /*
   * One substitution for the whole thread. Every figure on this screen comes
   * from `planFacts`; nothing here types a number that also exists in the data.
   */
  const fill = (text: string) =>
    text
      .replace("{amount}", daily)
      .replace("{paid}", String(PAID_SO_FAR))
      .replace("{slots}", String(slots));

  return (
    /*
     * A `<figure>`, and the mockup inside it is `aria-hidden`.
     *
     * Without that a screen reader walked straight out of the stats strip into
     * "9:41, Rabi's Saving Hub, Daily round, Live, Today's contribution..." which
     * is a picture of an app, not the member's account, and reads as though it
     * were her data. One caption replaces twenty fragments.
     */
    <figure className="hero-visual relative m-0">
      {/*
        The bloom that used to be a 320 pixel blurred div in the corner. It is
        confined to this column now, so it reads as light thrown by the phone
        rather than a glow with nothing inside it.
      */}
      <div className="hero-visual-halo" aria-hidden="true" />

      {/* The stage tilts the device in 3D. Decoration only, and it declares no
          perspective below lg, where the column stacks. */}
      <div className="hero-stage" aria-hidden="true">
        <div className="device">
          <div className="device-bezel">
            <div className="device-screen">
              {/* Status bar */}
              <div className="device-status">
                <span className="device-status-time">9:41</span>
                <span className="device-status-icons" aria-hidden="true">
                  <Wifi className="h-3 w-3" />
                </span>
              </div>

              {/* App bar */}
              <div className="device-bar">
                <span className="device-avatar" aria-hidden="true">
                  R
                </span>
                <div className="min-w-0">
                  <p className="device-bar-title">Rabi&apos;s Saving Hub</p>
                  <p className="device-bar-sub">Daily round</p>
                </div>
                <span className="device-live">Live</span>
              </div>

              {/* The round, as a receipt */}
              <div className="device-card">
                <p className="device-card-label">Today&apos;s contribution</p>
                <p className="device-card-amount">{daily}</p>
                <div className="device-card-rule" aria-hidden="true" />
                <dl className="device-rows">
                  <div className="device-row">
                    <dt>Paid in this round</dt>
                    <dd>{paidIn}</dd>
                  </div>
                  <div className="device-row">
                    <dt>When your turn comes</dt>
                    <dd className="device-row-strong">{payout}</dd>
                  </div>
                </dl>
                <div className="device-status-pill">
                  <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                  Confirmed in the group
                </div>
              </div>

              {/* The round's progress, as fifteen slots */}
              <div className="device-progress">
                <div className="device-progress-head">
                  <span>Round 4</span>
                  <span>{PAID_SO_FAR} of {slots} paid</span>
                </div>
                <div className="device-slots" aria-hidden="true">
                  {bars.map((paid, index) => (
                    <span key={index} className={paid ? "device-slot device-slot-paid" : "device-slot"} />
                  ))}
                </div>
              </div>

              {/* Three messages of the round */}
              <div className="device-thread">
                {THREAD.map((message) => (
                  <p
                    key={message.text}
                    className={message.from === "rabi" ? "device-msg device-msg-in" : "device-msg device-msg-out"}
                  >
                    {fill(message.text)}
                  </p>
                ))}
              </div>

              {/* The app's own dock, so the screen reads as a product and not a card */}
              <div className="device-dock" aria-hidden="true">
                {DOCK.map((item) => (
                  <span key={item.label} className={item.active ? "device-dock-item device-dock-active" : "device-dock-item"}>
                    <item.icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <figcaption className="sr-only">
        A preview of the app for a daily plan: the contribution for the day, what
        the round pays out when your turn comes, and the confirmation message Rabi sends
        in the group.
      </figcaption>
    </figure>
  );
}
