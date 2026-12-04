// 締切の逆算(DESIGN.md 8 章)
import { addDays, isDate } from "./dates";

/** due_date は工程に日付で決めた締切。入っていれば逆算より優先する */
export type StepForSchedule = { id: number; sort_order: number; duration_days: number | null; due_date?: string | null };

/**
 * 楽曲 × 工程のタスクの提案日を工程ごとに求める。
 * 最後の工程は「入稿締切 − 余裕」、その前の工程は「次の工程の提案日 − 次の工程の日数」。
 * 日付で締切を決めた工程は、その日付を使い、その前の工程はその日付から逆算する。
 * 日数が空欄の工程があると、それより前の工程は(日付で決めた工程に当たるまで)求まらないので null にする。
 */
export function suggestStepDates(
  deadline: string | null,
  bufferDays: number,
  steps: StepForSchedule[],
): Map<number, string | null> {
  const out = new Map<number, string | null>();
  const ordered = [...steps].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  let next: string | null = isDate(deadline) ? addDays(deadline, -bufferDays) : null;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const step = ordered[i]!;
    const due = isDate(step.due_date) ? step.due_date : next;
    out.set(step.id, due);
    // この工程の日数が分かれば、ひとつ前の工程の締切が決まる
    next = due !== null && step.duration_days !== null ? addDays(due, -step.duration_days) : null;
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
