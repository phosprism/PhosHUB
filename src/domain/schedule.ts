// 締切の逆算(DESIGN.md 8 章)
import { addDays, isDate } from "./dates";

export type StepForSchedule = { id: number; sort_order: number; duration_days: number | null };

/**
 * 楽曲 × 工程のタスクの提案日を工程ごとに求める。
 * 最後の工程は「入稿締切 − 余裕」、その前の工程は「次の工程の提案日 − 次の工程の日数」。
 * 日数が空欄の工程があると、それより前の工程は求まらないので null にする。
 */
export function suggestStepDates(
  deadline: string | null,
  bufferDays: number,
  steps: StepForSchedule[],
): Map<number, string | null> {
  const out = new Map<number, string | null>();
  const ordered = [...steps].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  if (!isDate(deadline)) {
    for (const s of ordered) out.set(s.id, null);
    return out;
  }
  let next: string | null = addDays(deadline, -bufferDays);
  for (let i = ordered.length - 1; i >= 0; i--) {
    const step = ordered[i]!;
    out.set(step.id, next);
    // この工程の日数が分かれば、ひとつ前の工程の締切が決まる
    next = next !== null && step.duration_days !== null ? addDays(next, -step.duration_days) : null;
  }
  return out;
}

/** 作品タスクの提案日。入稿締切の何日前かが入っていなければ提案しない */
export function suggestReleaseTaskDate(deadline: string | null, daysBeforeDeadline: number | null): string | null {
  if (!isDate(deadline) || daysBeforeDeadline === null) return null;
  return addDays(deadline, -daysBeforeDeadline);
}

/** 着手の目安(表示だけ) */
export function startHint(due: string | null, durationDays: number | null): string | null {
  if (!due || durationDays === null) return null;
  return addDays(due, -durationDays);
}

export type TaskForSchedule = {
  id: number;
  step_id: number | null;
  days_before_deadline: number | null;
  due_date: string | null;
  due_date_manual: number;
  status: string;
};

export type ScheduleRow = {
  taskId: number;
  current: string | null;
  suggested: string | null;
  /** 適用できるか。手で決めた締切と完了したタスクは変更しない */
  applicable: boolean;
  reason: "manual" | "done" | "same" | "no_suggestion" | null;
};

/** 「締切の見直し」画面の行を作る */
export function planSchedule(
  deadline: string | null,
  bufferDays: number,
  steps: StepForSchedule[],
  tasks: TaskForSchedule[],
): ScheduleRow[] {
  const stepDates = suggestStepDates(deadline, bufferDays, steps);
  return tasks.map((t) => {
    const suggested = t.step_id !== null ? (stepDates.get(t.step_id) ?? null) : suggestReleaseTaskDate(deadline, t.days_before_deadline);
    let reason: ScheduleRow["reason"] = null;
    if (t.status === "done") reason = "done";
    else if (t.due_date_manual === 1) reason = "manual";
    else if (suggested === null) reason = "no_suggestion";
    else if (suggested === t.due_date) reason = "same";
    return { taskId: t.id, current: t.due_date, suggested, applicable: reason === null, reason };
  });
}

/** 提案日を今の締切として入れてよいタスクか(作成時や「自動に戻す」で使う) */
export function suggestionFor(
  task: Pick<TaskForSchedule, "step_id" | "days_before_deadline">,
  deadline: string | null,
  bufferDays: number,
  steps: StepForSchedule[],
): string | null {
  if (task.step_id !== null) return suggestStepDates(deadline, bufferDays, steps).get(task.step_id) ?? null;
  return suggestReleaseTaskDate(deadline, task.days_before_deadline);
}
