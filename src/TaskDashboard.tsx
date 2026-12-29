import { useEffect, useMemo, useState } from "react";
import { api, type Day, type ScheduleSession, type TaskCard } from "./api";
import { addDays, fromYmd, startOfWeek, toYmd } from "./dates";
import { deadlineOf, STATUS_LABEL } from "./flow";
import { fmtDuration } from "./format";
import { projectActivity, projectPlan } from "./projectDashboard";

/** Bảng công việc trên Dashboard: việc trong ngày, quá hạn, tiến độ tuần, kế hoạch so với thực tế. */
export default function TaskDashboard({ day, goto, ranks }: { day: Day | null; goto: (p: "planner") => void; ranks: Record<string, number> }) {
  const [tasks, setTasks] = useState<TaskCard[] | null>(null);
  const [sessions, setSessions] = useState<ScheduleSession[]>([]);

  // Tải lại mỗi khi dữ liệu ngày được làm mới (tick việc, đổi ngày xem...).
  useEffect(() => {
    let off = false;
    api.queryTasks({ limit: 2000 }).then((t) => { if (!off) setTasks(t); }).catch(() => { if (!off) setTasks([]); });
    return () => { off = true; };
  }, [day]);

  useEffect(() => {
    let off = false;
    if (!day) { setSessions([]); return; }
    api.scheduleSessions(day.date).then((value) => { if (!off) setSessions(value); }).catch(() => { if (!off) setSessions([]); });
    return () => { off = true; };
  }, [day?.date]);

  const stats = useMemo(() => {
    if (!day || !tasks) return null;
    const d = day.date;
    const w0 = startOfWeek(fromYmd(d));
    const [from, to] = [toYmd(w0), toYmd(addDays(w0, 6))];
    const onDay = tasks.filter((t) => t.planned_date === d || t.due_date === d);
    const overdue = tasks.filter((t) => !t.done && !!deadlineOf(t) && deadlineOf(t)! < d);
    const week = tasks.filter((t) => [t.planned_date, t.due_date].some((x) => !!x && x >= from && x <= to));
    const countDone = week.filter((t) => t.status === "done").length;
    const countDoing = week.filter((t) => t.status === "doing").length;
    return {
      onDay,
      onDayDone: onDay.filter((t) => t.done).length,
      overdue,
      doing: tasks.filter((t) => t.status === "doing").length,
      unscheduled: tasks.filter((t) => !t.done && !t.planned_date && !t.due_date).length,
      week: { total: week.length, todo: week.length - countDone - countDoing, doing: countDoing, done: countDone },
    };
  }, [day, tasks]);

  const actual = day ? projectActivity(day, ranks) : [];
  const plan = day ? projectPlan(sessions, actual, ranks).sort((a, b) => (ranks[a.name] ?? 5) - (ranks[b.name] ?? 5) || a.name.localeCompare(b.name, "vi")).slice(0, 6) : [];
  const w = stats?.week;
  const pct = (n: number) => (w && w.total > 0 ? (n / w.total) * 100 : 0);

  return (
    <>
      <section className="row2 even">
        <div className="panel">
          <h2>Tiến độ tuần</h2>
          {!w || w.total === 0 ? (
            <p className="empty">Chưa có việc nào trong tuần này.</p>
          ) : (
            <>
              <div className="stackbar" role="img" aria-label={`Đã xong ${w.done}, đang làm ${w.doing}, chưa làm ${w.todo} trên ${w.total} việc`}>
                <i className="seg-done" style={{ width: `${pct(w.done)}%` }} />
                <i className="seg-doing" style={{ width: `${pct(w.doing)}%` }} />
                <i className="seg-todo" style={{ width: `${pct(w.todo)}%` }} />
              </div>
              <ul className="stacklegend">
                {(["done", "doing", "todo"] as const).map((s) => (
                  <li key={s}><i className={`seg-${s}`} />{STATUS_LABEL[s]}: <b>{w[s]}</b></li>
                ))}
              </ul>
              <p className="sub">{Math.round(pct(w.done))}% hoàn thành ({w.done}/{w.total} việc)</p>
            </>
          )}
        </div>
        <div className="panel">
          <h2>Kế hoạch so với thực tế</h2>
          {plan.length === 0 ? (
            <p className="empty">Chưa có phiên Daily hoặc thời gian log theo Project.</p>
          ) : (
            <ul className="planvs">
              {plan.map((r) => {
                const actualMs = actual.find((a) => a.name === r.name)?.ms ?? 0;
                return <li key={r.name}>
                  <span className="pv-name"><i style={{ background: r.color }} />{r.name}</span>
                  <span className="progress" aria-hidden><i style={{ width: `${r.ms > 0 ? Math.min(100, (actualMs / r.ms) * 100) : 0}%`, background: r.color }} /></span>
                  <small>{fmtDuration(actualMs)} / {fmtDuration(r.ms)}</small>
                </li>
              })}
            </ul>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Công việc</h2>
          <button className="link" onClick={() => goto("planner")}>Mở kế hoạch →</button>
        </div>
        <div className="tiles">
          <div className="tile" title="Việc có ngày lên lịch hoặc hạn hoàn thành rơi vào ngày đang xem">
            <span className="label">Việc trong ngày</span><b>{stats ? `${stats.onDayDone}/${stats.onDay.length}` : "…"}</b>
            <span className="sub">{stats ? (stats.onDay.length === 0 ? "Chưa có việc" : "đã xong") : ""}</span>
          </div>
          <div className="tile" title="Việc chưa xong có hạn (hoặc ngày lên lịch) trước ngày đang xem">
            <span className="label">Quá hạn</span><b className={stats && stats.overdue.length > 0 ? "down" : ""}>{stats ? stats.overdue.length : "…"}</b>
            <span className="sub">{stats && stats.overdue.length > 0 ? stats.overdue.slice(0, 2).map((t) => t.title).join(", ") : stats ? "Không có việc quá hạn" : ""}</span>
          </div>
          <div className="tile"><span className="label">Đang làm</span><b>{stats ? stats.doing : "…"}</b><span className="sub">việc đang ở trạng thái “Đang làm”</span></div>
          <div className="tile" title="Việc chưa xong, chưa có ngày lên lịch và chưa có hạn"><span className="label">Chưa lên lịch</span><b>{stats ? stats.unscheduled : "…"}</b><span className="sub">việc chưa có ngày</span></div>
        </div>
      </section>
    </>
  );
}
