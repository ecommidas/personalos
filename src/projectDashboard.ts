import type { Day, ScheduleSession } from "./api";

export type ProjectTime = { name: string; ms: number; color: string };

const RANK_COLORS = { red: "#d64545", orange: "#ee8b2d", yellow: "#e6bb29", green: "#2fa879" } as const;
const UNASSIGNED_COLOR = "#9aa7a3";

/** Rank 1–2 đỏ, 3–5 cam, 6–7 vàng, 8–10 xanh lá. */
export function projectRankColor(rank: number): string {
  const value = Math.max(1, Math.min(10, Math.round(rank)));
  if (value <= 2) return RANK_COLORS.red;
  if (value <= 5) return RANK_COLORS.orange;
  if (value <= 7) return RANK_COLORS.yellow;
  return RANK_COLORS.green;
}

/** Gộp thời gian log theo Project; hoạt động ngoài Project được gom vào Giải trí. */
export function projectActivity(day: Pick<Day, "activity_breakdown">, ranks: Record<string, number>): ProjectTime[] {
  const totals = new Map<string, number>();
  for (const row of day.activity_breakdown ?? []) {
    const name = row.project?.trim() || "Giải trí";
    totals.set(name, (totals.get(name) ?? 0) + row.ms);
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "vi"))
    .map(([name, ms]) => ({ name, ms, color: ranks[name] ? projectRankColor(ranks[name]) : UNASSIGNED_COLOR }));
}

export function projectPlan(sessions: ScheduleSession[], actual: ProjectTime[], ranks: Record<string, number>): ProjectTime[] {
  const totals = new Map<string, number>();
  for (const session of sessions) {
    for (const task of session.tasks ?? []) {
      const name = task.section?.trim();
      if (name) totals.set(name, (totals.get(name) ?? 0) + Math.max(0, task.minutes) * 60_000);
    }
  }
  for (const row of actual) if (row.name !== "Giải trí" && !totals.has(row.name)) totals.set(row.name, 0);
  const colors = new Map(actual.filter((row) => row.name !== "Giải trí").map((row) => [row.name, row.color]));
  const rows = [...totals.entries()]
    .map(([name, ms]) => ({ name, ms, color: colors.get(name) ?? projectRankColor(ranks[name] ?? 5) }))
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name, "vi"));
  return rows;
}

export function sortProjectsByRank<T extends { project_name?: string; name: string }>(rows: T[], ranks: Record<string, number>): T[] {
  return [...rows].sort((a, b) => (ranks[a.project_name || a.name] ?? 5) - (ranks[b.project_name || b.name] ?? 5) || a.name.localeCompare(b.name, "vi"));
}
