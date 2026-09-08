import type { Metadata } from "next";

import { AdminStaffAddForm } from "@/components/admin/admin-staff-add-form";
import { AdminStaffPasswordForm } from "@/components/admin/admin-staff-password-form";
import { AdminStaffStatusControl } from "@/components/admin/admin-staff-status-control";
import { Empty, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { adminStaff, type StaffRow } from "@/lib/admin-staff-queries";

/**
 * Who can open this panel, and the four things an administrator may do about
 * that: see the list, add somebody, turn somebody off or back on, and change
 * their own password.
 *
 * Before S13 an administrator was made with a hand-written `UPDATE "user" SET
 * is_admin = true` against production, and the old /admin/users page said as
 * much on its face: "Admin accounts are managed directly." Administrators now
 * have their own table, their own passwords and their own sessions, and
 * scripts/admin-account.ts is still the bootstrap - the first admin cannot be
 * created from inside a panel that needs an admin to open. This screen is
 * everything after that first one, because adding a colleague should not need a
 * terminal on the VPS.
 *
 * `requireAdmin` runs here as well as in the panel layout above. The house rule
 * is that a page rendered on its own must still refuse; the layout gate is not
 * something this page gets to assume.
 */

export const metadata: Metadata = { title: "Administrators" };

export default async function AdminStaffPage() {
  const admin = await requireAdmin("/admin/staff");
  const staff = await adminStaff();

  return (
    <div>
      {/* An h1, because the shell above provides only a compact topbar label
          and a page with no first-level heading leaves a screen reader with
          nothing to land on. */}
      <h1 className="text-[1.375rem] sm:text-[1.5rem]">Administrators</h1>
      <p className="mt-4 max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">
        Everybody who can sign in to this panel. An administrator account is separate from a public
        account: the password here opens teacher documents, students&rsquo; conversations and the
        payment records, and it will not sign anybody in to the main site.
      </p>

      <div className="mt-8 grid gap-6">
        <Panel title="Who has access">
          {staff.length === 0 ? (
            /* Only reachable with no database configured, since the admin
               reading this page is by definition a row in that table. Left in
               rather than asserted away: a keyless install renders every other
               panel screen honestly and this one should too. */
            <Empty>No administrators found. Check that DATABASE_URL is set.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {staff.map((row) => (
                <StaffEntry key={row.id} row={row} isSelf={row.id === admin.id} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Add an administrator">
          <p className="mb-5 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
            A password is generated here and shown once, on this screen, straight after the account
            is created. Nothing is emailed, so pass it on the way you would pass any other
            credential, and it can be changed by its owner from this page afterwards.
          </p>
          <AdminStaffAddForm />
        </Panel>

        <Panel title="Your password">
          <p className="mb-5 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
            Changing your password signs you out of every other browser you had left this panel open
            in. You will stay signed in here.
          </p>
          <AdminStaffPasswordForm />
        </Panel>
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   One administrator
   ──────────────────────────────────────────────────────────────────────────── */

function StaffEntry({ row, isSelf }: { row: StaffRow; isSelf: boolean }) {
  const disabled = row.status === "disabled";

  return (
    <li className="py-6 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-[1.05rem] font-semibold text-ink-900">{row.name}</span>
            <Pill tone={disabled ? "muted" : "ok"}>{disabled ? "Disabled" : "Active"}</Pill>
            {isSelf ? <Pill tone="neutral">You</Pill> : null}
            {row.hasPassword ? null : <Pill tone="warn">No password set</Pill>}
          </div>
          <p className="mt-1.5 text-[0.875rem] text-ink-500">{row.email}</p>

          {row.hasPassword ? null : (
            <p className="mt-3 max-w-xl rounded-lg bg-canvas-2 px-3 py-2 text-[0.8125rem] leading-relaxed text-ink-700">
              This account came across from before administrators had their own passwords, so it has
              nothing to sign in with yet. Set one from the server with{" "}
              <code className="font-mono">npm run admin -- password --email {row.email}</code>.
            </p>
          )}
        </div>

        {isSelf ? (
          /* No control on your own row: `setAdminStatusAction` refuses a
             self-disable anyway, but a button whose only outcome is a refusal
             is worse than no button. The action keeps its check because it is
             an endpoint of its own, not because this branch might slip. */
          <p className="max-w-[16rem] text-[0.8rem] leading-relaxed text-ink-400">
            You cannot disable your own account. Another administrator can.
          </p>
        ) : (
          <AdminStaffStatusControl adminId={row.id} name={row.name} disabled={disabled} />
        )}
      </div>

      <div className="mt-4 rounded-xl border border-line bg-canvas px-4 py-1">
        <Rows>
          <Row
            label="Added"
            value={
              <span className="text-[0.875rem]">
                {formatDay(row.createdAt)}
                {row.createdByName ? ` by ${row.createdByName}` : " from the command line"}
              </span>
            }
          />
          <Row
            label="Last signed in"
            value={
              <span className="text-[0.875rem]">
                {row.lastSignInAt ? formatWhen(row.lastSignInAt) : "Never"}
              </span>
            }
          />
          {disabled ? (
            <Row
              label="Disabled"
              value={
                <span className="text-[0.875rem]">
                  {row.disabledAt ? formatWhen(row.disabledAt) : "Yes"}
                </span>
              }
            />
          ) : null}
        </Rows>
      </div>
    </li>
  );
}

function formatDay(value: Date) {
  return value.toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric" });
}

/** Sign-ins want the hour as well as the day: "was that this morning?" is the
    question somebody asks of this column. */
function formatWhen(value: Date) {
  return value.toLocaleString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
