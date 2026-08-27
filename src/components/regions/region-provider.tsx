"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import {
  DEFAULT_REGION,
  REGION_COOKIE,
  REGION_COOKIE_MAX_AGE,
  toRegion,
  type RegionId,
} from "@/lib/regions";

/**
 * The active region, for client components.
 *
 * The hard constraint this design exists to satisfy: the root layout must
 * never read cookies() or headers(). Doing so opts the ENTIRE application out
 * of static rendering, marketing pages and the four region landings included,
 * because everything is nested under that one layout.
 *
 * So the region reaches the browser the long way round. The cookie is the
 * store, and useSyncExternalStore subscribes to it with an explicit server
 * snapshot of "global". React renders the server snapshot during hydration
 * and swaps to the real value immediately after, which is the two-pass
 * pattern without the hydration mismatch that a lazy useState initializer
 * would cause.
 *
 * The visible cost is that a prerendered page briefly shows global prices
 * before settling. That was accepted when the approach was chosen, and it is
 * the price of keeping every marketing page prerendered.
 *
 * Server components do not use this at all: they call getRegion() from
 * src/lib/region-server.ts, which makes that one route dynamic and no other.
 */

type RegionContextValue = {
  region: RegionId;
  setRegion: (next: RegionId) => void;
};

const RegionContext = createContext<RegionContextValue>({
  region: DEFAULT_REGION,
  setRegion: () => {},
});

/* ── The store: one cookie, and whoever is watching it ──────────────────── */

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  /* Another tab switching region should move this one too. */
  const onFocus = () => listener();
  window.addEventListener("focus", onFocus);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("focus", onFocus);
  };
}

function emit() {
  for (const listener of listeners) listener();
}

/** The stored region, or null when there is no usable cookie yet. */
function readCookie(): RegionId | null {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${REGION_COOKIE}=([^;]*)`));
  if (!match) return null;

  /* A region id is four ASCII letters and never needs decoding, but a cookie
     can hold anything, and decodeURIComponent throws on a lone "%". This runs
     inside the render pass, so an uncaught throw here would white-screen the
     whole site over a malformed cookie. */
  let value = match[1];
  try {
    value = decodeURIComponent(value);
  } catch {
    /* Leave it raw; toRegion rejects it below. */
  }
  return toRegion(value);
}

/* Returns a string, so React's Object.is comparison is a value comparison and
   no memoisation of the snapshot is needed. */
function getSnapshot(): RegionId {
  return readCookie() ?? DEFAULT_REGION;
}

/* What the server renders, and therefore what the first client render must
   also produce. It is the same constant the prerendered HTML contains. */
function getServerSnapshot(): RegionId {
  return DEFAULT_REGION;
}

export function RegionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const region = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  /* First visit: no cookie, so the browser has no idea where it is, while the
     server can see the proxy's country header. One call to /api/region
     resolves it and writes the cookie, and emit() makes every subscriber
     re-read. Without this a visitor detected as New Zealand would still see
     global prices on every prerendered page. */
  useEffect(() => {
    if (readCookie()) return;

    const controller = new AbortController();
    fetch("/api/region", { signal: controller.signal })
      .then(() => emit())
      .catch(() => {
        /* Offline, blocked, or aborted. The global default stands, and the
           switcher is still there to set it by hand. */
      });

    return () => controller.abort();
  }, []);

  const setRegion = useCallback(
    (next: RegionId) => {
      /* Written from the browser rather than by a Server Action, because a
         Server Component cannot set a cookie and this needs no round trip.
         It is a display preference, so it is deliberately not httpOnly: the
         switcher has to read it back. Lax keeps it off cross-site requests
         while surviving a normal link into the site. */
      document.cookie = [
        `${REGION_COOKIE}=${next}`,
        "path=/",
        `max-age=${REGION_COOKIE_MAX_AGE}`,
        "SameSite=Lax",
        ...(location.protocol === "https:" ? ["Secure"] : []),
      ].join("; ");

      emit();

      /* Re-runs the server components for the current route with the new
         cookie attached, keeping client state and scroll position. It only
         changes anything on a route that is actually dynamic, which is why
         "/" reads the cookie server side and the static pages do not. */
      router.refresh();
    },
    [router],
  );

  const value = useMemo(() => ({ region, setRegion }), [region, setRegion]);

  return <RegionContext.Provider value={value}>{children}</RegionContext.Provider>;
}

export function useRegion() {
  return useContext(RegionContext);
}
