import { useEffect, useState } from "react";
import type { Day, Status } from "./api";
import { fmtDuration } from "./format";
import { api, errText, type ScheduleSession } from "./api";
import { dailyInsights } from "./insights";
import GoalChart from "./GoalChart";
import TaskDashboard from "./TaskDashboard";
import { ActivityBar, Donut, TopSites } from "./widgets";
import { projectActivity } from "./projectDashboard";

const STATE_LABEL = { running: "Đang theo dõi", paused: "Đã tạm dừng", stopped: "Đã dừng" } as const;

function Delta({ cur, prev, label }: { cur: number; prev: number; label: string }) {
  if (prev <= 0) return <span className="sub">Chưa có dữ liệu để so sánh</span>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const up = pct >= 0;
  return (
    <span className={`sub ${up ? "up" : "down"}`}>
      {up ? "▲" : "▼"} {up ? "+" : ""}{pct}% <em>{label}</em>
    </span>
  );
}

export default function Today({
  status,
  day,
  isToday,
  onChanged,
  goto,
  notify,
}: {
  status: Status | null;
  day: Day | null;
  isToday: boolean;
  onChanged: () => void;
  goto: (p: "planner" | "log") => void;
  notify: (m: string) => void;
}) {
  const [projectRanks, setProjectRanks] = useState<Record<string, number>>({});
  const [dailySessions, setDailySessions] = useState<ScheduleSession[]|null>(null);
  useEffect(() => { api.projectRanks().then(setProjectRanks).catch(() => setProjectRanks({})); }, []);
  useEffect(() => {
    let off = false;
    setDailySessions(null);
    if (!day) return;
    api.scheduleSessions(day.date).then((rows) => { if (!off) setDailySessions(rows); }).catch(() => { if (!off) setDailySessions([]); });
    return () => { off = true; };
  }, [day?.date]);
  const state = status?.state ?? "running";
  const m = day?.metrics;
  const ins = day ? dailyInsights(day, isToday) : null;
  const done = dailySessions?.filter(s=>s.done).length??0;
  const cmp = isToday ? "so với hôm qua (cùng giờ)" : "so với ngày trước";

  const projectTimes = day ? projectActivity(day, projectRanks) : [];
  const projectTimesByProject = projectTimes.filter((a) => a.name !== "Giải trí");
  const toggleSession = async (id: string, v: boolean) => {
    try {
      await api.setScheduleSessionDone(id, v);
      setDailySessions((current) => current?.map((s) => s.id === id ? { ...s, done: v } : s)??null);
      onChanged();
    } catch (e) { notify(errText(e)); }
  };

  return (
    <>
      <TaskDashboard day={day} goto={goto} ranks={projectRanks} sessions={dailySessions} />

      <section className="cards">
        <div className="card">
          <span className="label">Thời gian hoạt động</span>
          <span className="big">{day ? fmtDuration(day.total_ms) : "…"}</span>
          {day && <Delta cur={day.total_ms} prev={day.prev_total_ms} label={cmp} />}
        </div>
        <div className="card" title="Tổng thời gian ở các nhóm loại “Có giá trị”">
          <span className="label">Thời gian tập trung</span>
          <span className="big">{m ? fmtDuration(m.focus_ms) : "…"}</span>
          {day && m && <Delta cur={m.focus_ms} prev={day.prev_metrics.focus_ms} label={cmp} />}
        </div>
        <div className="card">
          <span className="label">Kế hoạch</span>
          <span className="big">{day ? fmtDuration(day.planned_ms) : "…"}</span>
          <span className="sub">{dailySessions?.length ? `${done}/${dailySessions.length} việc đã xong` : "Chưa có việc nào"}</span>
        </div>
        <div className="card">
          <span className="label">Tiến độ mục tiêu</span>
          <span className="big">{day?.goal_percent != null ? `${Math.round(day.goal_percent)}%` : "—"}</span>
          {day?.goal_percent != null ? <span className="progress" aria-hidden><i style={{ width: `${Math.min(100, day.goal_percent)}%` }} /></span> : <button className="link left" onClick={() => goto("log")}>Mở phân loại hoạt động</button>}
        </div>
      </section>

      <section className="row3">
        <div className="panel">
          <h2>Hoạt động trong ngày</h2>
          {day ? <ActivityBar blocks={day.blocks} projects={projectTimes} dayStart={day.day_start_ms} dayEnd={day.day_end_ms} /> : <p className="empty">…</p>}
        </div>
        <div className="panel">
          <h2>Phân bổ thời gian</h2>
          {day && day.total_ms > 0 ? <Donut items={projectTimes.map((p) => ({ category_id: p.name, name: p.name, color: p.color, kind: "neutral", ms: p.ms }))} total={day.total_ms} /> : <p className="empty">Chưa có dữ liệu.</p>}
        </div>
        <div className="panel">
          <h2>Thời gian theo Project</h2>
          {projectTimesByProject.length ? <ul className="tasklist">{projectTimesByProject.map((a)=><li key={a.name}><span className="pv-name"><i style={{ background: a.color }} />{a.name}</span><small>{fmtDuration(a.ms)}</small></li>)}</ul> : <p className="empty">Chưa có dữ liệu Project.</p>}
        </div>
      </section>

      <section className="row3">
        <div className="panel">
          <h2>Progress</h2>
          {day ? <GoalChart goals={day.goals} ranks={projectRanks} goGoals={() => goto("log")} /> : <p className="empty">…</p>}
        </div>
        <div className="panel insight">
          <h2>Nhận xét trong ngày</h2>
          {ins && (
            <>
              <ul className="insights">
                {ins.items.map((i, k) => (
                  <li key={k} className={i.tone}><span aria-hidden>{i.tone === "warn" ? "⚠" : i.tone === "good" ? "✓" : "•"}</span>{i.text}</li>
                ))}
              </ul>
              {ins.suggestion && <div className="suggest"><b>Gợi ý</b><br />{ins.suggestion}</div>}
            </>
          )}
        </div>
        <div className="panel">
          <div className="panel-head">
          <h2>Checklist</h2>
            <button className="link" onClick={() => goto("planner")}>Xem tất cả →</button>
          </div>
          {dailySessions?.length === 0 && <p className="empty">Chưa có phiên nào trong Daily.</p>}
          <ul className="tasklist">
            {dailySessions?.map((session) => (
              <li key={session.id} className={session.done ? "done" : ""}>
                <label>
                  <input type="checkbox" checked={session.done} onChange={(e) => toggleSession(session.id, e.target.checked)} />
                  <span className="ttl">{session.tasks.map((task) => task.title).join(" · ") || session.title}</span>
                </label>
                <small>{session.start_time}–{session.end_time}</small>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="row2 even">
        {isToday && (
          <div className="panel now">
            <h2>Đang làm</h2>
            {state !== "running" ? (
              <p className="empty">{STATE_LABEL[state]}. Bấm “Tiếp tục” để ghi nhận lại.</p>
            ) : status?.idle ? (
              <p className="empty">Không thao tác trong ít nhất 120 giây. Thời gian này không được tính.</p>
            ) : (
              <>
                <div className="app">
                  {status?.current_app ?? "—"}
                  {status?.current_category && <span className="cur-cat">{status.current_category}</span>}
                </div>
                <div className="title">{status?.current_title || "(không có tiêu đề cửa sổ)"}</div>
                {status?.current_url && <div className="url">{status.current_url}</div>}
              </>
            )}
          </div>
        )}
        <div className="panel">
          <h2>Website dùng nhiều nhất</h2>
          {day ? <TopSites sites={day.top_sites} /> : <p className="empty">…</p>}
        </div>
      </section>

    </>
  );
}
