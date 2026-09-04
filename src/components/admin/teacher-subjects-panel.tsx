"use client";

import { Select } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Empty, Panel, Pill } from "@/components/ui/panel";
import {
  assignTeacherSubjectAction,
  removeTeacherSubjectAction,
} from "@/lib/teacher-subjects-actions";

/**
 * What one teacher may be booked for, admin-assigned.
 *
 * No approval workflow and no teacher-facing view in S8: an admin adds and
 * removes courses here, full stop. Each row's remove is a plain one-click
 * submit rather than a confirm dialog, matching the contract's call that this
 * is low-stakes and reversible, unlike deleting a gig.
 */

export type AssignedSubject = { id: string; courseId: string; name: string };
export type CourseOption = { id: string; name: string; categoryPath: string };

export function TeacherSubjectsPanel({
  teacherProfileId,
  assigned,
  options,
}: {
  teacherProfileId: string;
  assigned: AssignedSubject[];
  options: CourseOption[];
}) {
  const assignedIds = new Set(assigned.map((row) => row.courseId));
  const available = options.filter((option) => !assignedIds.has(option.id));

  return (
    <Panel title="Subjects this teacher can teach">
      {assigned.length === 0 ? (
        <Empty>No courses assigned yet. A teacher needs at least one to be booked for it.</Empty>
      ) : (
        <ul className="grid gap-3">
          {assigned.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-3.5"
            >
              <Pill>{row.name}</Pill>
              <form action={removeTeacherSubjectAction}>
                <input type="hidden" name="teacherSubjectId" value={row.id} />
                <input type="hidden" name="teacherProfileId" value={teacherProfileId} />
                <Button type="submit" variant="ghost" size="sm">
                  Remove
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}

      {available.length > 0 ? (
        <form
          action={assignTeacherSubjectAction}
          className="mt-5 flex flex-wrap items-end gap-3 border-t border-line pt-5"
        >
          <input type="hidden" name="teacherProfileId" value={teacherProfileId} />
          <Select name="courseId" className="min-w-[220px] flex-1" defaultValue="">
            <option value="" disabled>
              Choose a course to add
            </option>
            {available.map((option) => (
              <option key={option.id} value={option.id}>
                {option.categoryPath} &gt; {option.name}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="outline" size="sm">
            Add
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}
