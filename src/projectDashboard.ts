import type { Day, ScheduleSession } from "./api";

export type ProjectTime = { name: string; ms: number; color: string };

const COLORS = ["#d54b55", "#e58a35", "#d7aa27", "#269d78", "#4d82c4", "#8c65b5", "#4a9da5", "#a56b51"];

/** Gộp thời gian log theo Project; hoạt động ngoài Project được gom vào Giải trí. */
export function projectActivity(day: Pick<Day, "activity_breakdown">): ProjectTime[] {
  const totals = new Map<string, number>();
  for (const row of day.activity_breakdown ?? []) {
    const name = row.project?.trim() || "Giải trí";
    totals.set(name, (totals.get(name) ?? 0) + row.ms);
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "vi"))
    .map(([name, ms], i) => ({ name, ms, color: COLORS[i % COLORS.length] }));
}

export function projectPlan(sessions: ScheduleSession[], actual: ProjectTime[]): ProjectTime[] {
  const totals = new Map<string, number>();
  for (const session of sessions) {
    for (const task of session.tasks ?? []) {
      const name = task.section?.trim();
      if (name) totals.set(name, (totals.get(name) ?? 0) + Math.max(0, task.minutes) * 60_000);
    }
  }
  for (const row of actual) if (!totals.has(row.name)) totals.set(row.name, 0);
  const colors = new Map(actual.map((row) => [row.name, row.color]));
  const rows = [...totals.entries()]
    .map(([name, ms]) => ({ name, ms, color: colors.get(name) ?? "" }))
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name, "vi"));
  return rows.map((row, i) => ({ ...row, color: row.color || COLORS[i % COLORS.length] }));
}

export function sortProjectsByRank<T extends { project_name?: string; name: string }>(rows: T[], ranks: Record<string, number>): T[] {
  return [...rows].sort((a, b) => (ranks[a.project_name || a.name] ?? 5) - (ranks[b.project_name || b.name] ?? 5) || a.name.localeCompare(b.name, "vi"));
}
