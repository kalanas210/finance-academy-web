import "server-only";

import { CHAT_REFUSAL_COPY } from "@/lib/chat/access";
import { isRestricted, isSuspended } from "@/lib/session";

/**
 * Why this account cannot write in a conversation, in the words it already
 * reads everywhere else.
 *
 * Not in the S6 file list, and here rather than inline because BOTH thread
 * pages need the identical three-way answer and a copy each is how two pages
 * end up telling one student two different things. The sentences themselves are
 * `CHAT_REFUSAL_COPY`, which extends the checkout refusals S4 wrote, and the
 * three titles are the ones the checkout consent gate already uses. A student
 * refused at checkout, refused at the lesson door and refused here reads the
 * same sentence in the same words all three times, which is the difference
 * between a rule and a series of unexplained walls.
 *
 * The order is load bearing: suspended first, then waiting on a parent, then
 * the state signup cannot produce. `canBook` refuses all three; they are told
 * apart only so the reader gets the one that fits their account.
 */

export type PostRefusal = { title: string; body: string };

export function chatPostRefusal(
  user: Parameters<typeof isSuspended>[0] & Parameters<typeof isRestricted>[0],
): PostRefusal {
  if (isSuspended(user)) {
    return { title: "This account is suspended", body: CHAT_REFUSAL_COPY.suspended };
  }
  if (isRestricted(user)) {
    return { title: "Waiting on a parent or guardian", body: CHAT_REFUSAL_COPY.restricted };
  }
  /* Not a state signup can produce. It means a row reached the database with no
     recorded consent, so say so plainly rather than hiding the composer with no
     explanation at all. */
  return { title: "We still need to finish setting this up", body: CHAT_REFUSAL_COPY.unknownConsent };
}
