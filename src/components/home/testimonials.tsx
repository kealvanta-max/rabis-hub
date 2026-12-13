"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";

import { InfiniteMovingCards } from "@/components/ui/infinite-moving-cards";

interface DisplayedTestimonial {
  id?: string;
  userId?: string;
  userName: string;
  planName: string;
  rating: number;
  review: string;
  createdAt?: number;
  userPhoto?: string;
  status?: string;
}

/**
 * Real member feedback, and nothing at all until there is some.
 *
 * This section used to ship four invented quotes. They were written to sound
 * like members, attributed to "A daily saver" and "A market trader", and each
 * carried an "Example" tag. The tag was supposed to make them honest, and it did
 * the opposite: a card with a star rating, a person-shaped avatar and a first
 * person paragraph reads as a member's own words, and the small word "Example"
 * underneath it reads as a disclaimer a lawyer added. A visitor deciding whether
 * to send a Ghana Card sees a page that manufactures its own praise.
 *
 * The last time this was touched, the quotes were rewritten from fabricated
 * customers into Rabi's own account of the service, still with EXAMPLE labels.
 * That was better and still wrong: they looked like testimonials, so they were
 * read as testimonials.
 *
 * So the placeholders are gone. If no approved review exists, the section does
 * not render at all: no "coming soon" placeholder, no empty carousel, no grey
 * silhouette cards, because an empty review section is its own kind of lie. Real
 * reviews arrive through the admin panel, which already has approval, and only
 * `status: approved` documents from Firestore are shown.
 */
export default function TestimonialsSection() {
  const [testimonials, setTestimonials] = useState<DisplayedTestimonial[]>([]);
  /*
   * `null` means "we have not asked yet", an empty array means "we asked and
   * there are none". Collapsing the two together would flash the section away
   * on a real review page before the response lands.
   */
  const [loaded, setLoaded] = useState(false);

  /*
   * Approved quotes come from our own server, not straight from Firestore.
   *
   * The browser used to open a Firestore channel while the page was still
   * painting. On a slow connection that channel times out and the browser logs a
   * network error, which a visitor sees in devtools. The server reads the same
   * documents once, caches the answer at the edge, and hands it to everyone.
   */
  useEffect(() => {
    let active = true;

    (async () => {
      try {
        const response = await fetch("/api/public/content", { headers: { accept: "application/json" } });
        if (!response.ok) return;
        const payload = (await response.json()) as { testimonials?: DisplayedTestimonial[] };
        if (active && Array.isArray(payload.testimonials)) {
          setTestimonials(
            payload.testimonials.filter(
              (entry) =>
                entry &&
                typeof entry.review === "string" &&
                entry.review.trim().length > 0 &&
                typeof entry.userName === "string" &&
                entry.userName.trim().length > 0
            )
          );
        }
      } catch {
        /* Offline or blocked. There is nothing to show, and nothing was written
           to fill the gap, which is the point. */
      } finally {
        if (active) setLoaded(true);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  /*
   * No reviews, no section. Rendering the heading over an empty carousel would
   * read as a component that failed to load.
   */
  if (!loaded || testimonials.length === 0) return null;

  const marqueeItems = testimonials.map((entry) => ({
    quote: entry.review,
    name: entry.userName,
    title: entry.planName,
  }));

  return (
    <section id="testimonials" aria-labelledby="testimonials-heading" className="overflow-hidden bg-navy-dark py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-16 text-center">
          <motion.p
            initial={false}
            whileInView={{ opacity: 1 }}
            viewport={{ once: true }}
            className="mb-3 font-grotesk text-sm font-semibold uppercase tracking-widest text-primary"
          >
            What members say
          </motion.p>
          <motion.h2
            id="testimonials-heading"
            whileInView={{ opacity: 1 }}
            viewport={{ once: true }}
            className="mb-6 font-display text-4xl text-white md:text-5xl lg:text-6xl"
          >
            In their <span className="gold-text-gradient">own words</span>
          </motion.h2>
          <motion.p
            initial={false}
            whileInView={{ opacity: 1 }}
            viewport={{ once: true }}
            className="mx-auto max-w-2xl text-lg text-gray-300"
          >
            Every review below was written by a member and approved by Rabi before it appeared.
          </motion.p>
        </div>

        <div className="relative w-full">
          {/* Desktop marquee */}
          <div className="hidden flex-col items-center justify-center overflow-hidden bg-navy-dark antialiased md:flex">
            <InfiniteMovingCards items={marqueeItems} direction="right" speed="slow" className="mt-4" />
          </div>

          {/* Mobile: swipeable, one card at a time */}
          <div className="hide-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-8 pt-4 md:hidden">
            {testimonials.map((entry, index) => (
              <div
                key={entry.id || index}
                className="w-[85vw] max-w-[320px] shrink-0 snap-center rounded-2xl border border-white/10 bg-white/[0.04] p-6"
              >
                <div className="mb-4 flex gap-1" aria-label={`${entry.rating} out of 5 stars`}>
                  {Array.from({ length: 5 }).map((_, star) => (
                    <svg
                      key={star}
                      aria-hidden="true"
                      className={`h-4 w-4 ${star < entry.rating ? "text-primary" : "text-gray-700"}`}
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                  ))}
                </div>
                <p className="relative mb-6 text-sm italic text-gray-300">
                  <span className="absolute -left-2 -top-2 text-2xl text-primary opacity-50">&quot;</span>
                  {entry.review}
                  <span className="absolute -right-2 bottom-0 text-2xl text-primary opacity-50">&quot;</span>
                </p>
                <div className="flex items-center gap-3 border-t border-white/5 pt-4">
                  {/*
                    A real photo when the member gave one, an initial when she did
                    not. Never a stock portrait: a face that did not write the
                    review is the single most recognisable mark of a template.
                  */}
                  {entry.userPhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={entry.userPhoto}
                      alt=""
                      aria-hidden="true"
                      className="h-10 w-10 rounded-full object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20 font-bold text-primary"
                    >
                      {entry.userName.charAt(0)}
                    </div>
                  )}
                  <div>
                    <p className="text-sm font-semibold text-white">{entry.userName}</p>
                    <p className="text-xs text-primary/90">{entry.planName}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
