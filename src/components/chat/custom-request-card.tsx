import { Pill, Panel, Row, Rows } from "@/components/ui/panel";
import type { CustomRequestView } from "@/lib/chat/queries";

/**
 * What the student asked for, pinned at the top of a custom-request thread.
 *
 * It sits above the messages rather than inside them because it is not one: it
 * is the reason this conversation is allowed to exist at all, and it is what
 * the teacher fills the offer composer in from. A teacher scrolling back
 * through forty messages to find the budget is a teacher who guesses.
 *
 * Everything on this card was screened by the content filter before it was
 * stored. That is not the same rule messages follow: a message with contact
 * details in it is kept and hidden, while a request with contact details in it
 * is refused outright, because a request the teacher cannot read is not a
 * request. `src/lib/chat/custom-requests.ts` sets that out in full.
 */

/**
 * The six states in words, exported because more than one screen renders them.
 *
 * The admin conversation viewer reads the same column, and it printed the raw
 * enum: "State  withdrawn", in lowercase, beside rows that are otherwise written
 * prose. Every other status in S6 goes through exactly one label map
 * (`OfferStatusPill`, `ReportStatePill`); this is that map for custom requests,
 * and it lives here because this card is where it was first needed.
 */
export const CUSTOM_REQUEST_STATUS_LABELS: Record<CustomRequestView["status"], string> = {
  open: "Waiting on your teacher",
  offered: "A plan has been sent",
  accepted: "Booked",
  declined: "Declined",
  expired: "Expired",
  withdrawn: "Taken back",
};

export const CUSTOM_REQUEST_STATUS_TONES: Record<
  CustomRequestView["status"],
  "neutral" | "ok" | "warn" | "muted"
> = {
  open: "warn",
  offered: "neutral",
  accepted: "ok",
  declined: "muted",
  expired: "muted",
  withdrawn: "muted",
};

export type CustomRequestCardProps = {
  request: CustomRequestView;
  /** Shown to the teacher as the student's words, and to the student as theirs. */
  studentName?: string;
};

export function CustomRequestCard({ request, studentName }: CustomRequestCardProps) {
  return (
    <Panel
      title={studentName ? `${studentName} asked for a custom plan` : "Your custom plan request"}
      action={
        <Pill tone={CUSTOM_REQUEST_STATUS_TONES[request.status]}>
          {CUSTOM_REQUEST_STATUS_LABELS[request.status]}
        </Pill>
      }
    >
      <Rows>
        <Row label="Subject" value={request.subject} />
        {request.sessionsPerWeek ? (
          <Row
            label="Sessions a week"
            value={request.sessionsPerWeek === 1 ? "About one" : `About ${request.sessionsPerWeek}`}
          />
        ) : null}
        {request.budgetLabel ? <Row label="Budget in mind" value={request.budgetLabel} /> : null}
      </Rows>

      {request.goals ? (
        <div className="mt-5">
          <p className="text-[0.8rem] font-semibold text-ink-700">What to work on</p>
          <p className="mt-1.5 whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink-700">
            {request.goals}
          </p>
        </div>
      ) : null}

      {request.preferredSchedule ? (
        <div className="mt-5">
          <p className="text-[0.8rem] font-semibold text-ink-700">When they are usually free</p>
          <p className="mt-1.5 whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink-700">
            {request.preferredSchedule}
          </p>
        </div>
      ) : null}
    </Panel>
  );
}
