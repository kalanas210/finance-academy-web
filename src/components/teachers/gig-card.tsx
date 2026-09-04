"use client";

import { Clock3, User, Users } from "lucide-react";
import { Pill } from "@/components/ui/panel";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { useRegion } from "@/components/regions/region-provider";
import { formatMoney, gigPrices } from "@/lib/money";
import type { Gig } from "@/lib/db/schema";

/**
 * One lesson a teacher offers.
 *
 * A client component for one reason: the price shown is the one the teacher
 * typed for the reader's own region, and the region lives in a cookie the
 * provider reads in the browser. Nothing is converted here, and nothing
 * should be. A prerendered page briefly shows the US dollar figure before the
 * provider settles, which is the trade documented in region-provider.tsx.
 */
type Props = {
  gig: Pick<
    Gig,
    /* A group gig's checkout href is /checkout/<id>; a one-to-one gig now
       points at /courses, since one-to-one booking moved to the student
       course-order flow (S9). A gig that is not live keeps a pill rather
       than a button, so both fields have to reach the card either way. */
    | "id"
    | "status"
    | "title"
    | "description"
    | "subject"
    | "curricula"
    | "durationMinutes"
    | "type"
    | "seatCapacity"
    | "priceLkr"
    | "priceNzd"
    | "priceAud"
    | "priceUsd"
  >;
};

export function GigCard({ gig }: Props) {
  const { region } = useRegion();

  const group = gig.type === "group";
  /* Any live gig is bookable, one-to-one or group: S7 gave a group gig its own
     picker inside `/checkout/[gigId]` (`GroupCheckoutFlow`), which fetches the
     teacher's scheduled occurrences itself and renders "no classes scheduled
     yet" or a disabled, labelled-full button for a class with no seats left.
     This card does not need to know any of that; it only decides whether the
     lesson is published at all. */
  const bookable = gig.status === "live";
  /* seatCapacity is null on one-to-one and should be set on a group gig, but
     a row missing it must still render a sensible line rather than "up to
     null students". */
  const format = group
    ? gig.seatCapacity
      ? `Group class, up to ${gig.seatCapacity} students`
      : "Group class"
    : "One to one";

  return (
    <div className="flex h-full flex-col rounded-2xl border border-line bg-canvas p-6 sm:p-7">
      <p className="text-[0.8rem] font-semibold text-brand-600">{gig.subject}</p>
      <h3 className="mt-2 text-[1.15rem] leading-snug">{gig.title}</h3>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.85rem] text-ink-500">
        <span className="inline-flex items-center gap-1.5">
          <Clock3 className="size-3.5" />
          {gig.durationMinutes} minutes
        </span>
        <span className="inline-flex items-center gap-1.5">
          {group ? <Users className="size-3.5" /> : <User className="size-3.5" />}
          {format}
        </span>
      </div>

      {gig.curricula.length ? (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {gig.curricula.map((curriculum) => (
            <Pill key={curriculum}>{curriculum}</Pill>
          ))}
        </div>
      ) : null}

      {gig.description ? (
        <p className="mt-4 whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink-700">
          {gig.description}
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-t border-line pt-6">
        <div>
          <p className="whitespace-nowrap text-[clamp(1.25rem,1.4vw,1.5rem)] leading-none text-ink-900">
            {formatMoney(region, gigPrices(gig))}
          </p>
          <p className="mt-1.5 text-[0.8rem] text-ink-400">per lesson</p>
        </div>

        {/*
          The call to action is rendered for every reader, signed in or not.
          This component cannot know the session (it is a client component and
          the session cookie is httpOnly), so /checkout/[gigId] does the
          asking: it calls requireUser, which sends a signed-out visitor to
          /login?next=... and brings them straight back here. A card that
          silently dropped its button for a signed-out reader would look
          broken rather than gated.

          A draft gig (not yet published) keeps a pill instead: a button that
          led straight to a 404 would be worse than a plain "not yet".
        */}
        {bookable ? (
          <ButtonLink href={group ? `/checkout/${gig.id}` : "/courses"} size="sm">
            {group ? "Book a seat" : "Book through Courses"} <Arrow />
          </ButtonLink>
        ) : (
          <Pill tone="neutral">{group ? "Group booking opens soon" : "Booking opens soon"}</Pill>
        )}
      </div>
    </div>
  );
}
