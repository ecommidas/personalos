import type { Day, Status } from "./api";
import { fmtDuration, fmtTime } from "./format";
import { api, errText } from "./api";
import { dailyInsights } from "./insights";
import GoalChart from "./GoalChart";
import TaskDashboard from "./TaskDashboard";
import { ActivityBar, Donut, FocusWindows, TopSites } from "./widgets";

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
  goto: (p: "planner" | "rules") => void;
  notify: (m: string) => void;
}) {
  const state = status?.state ?? "running";
  const m = day?.metrics;
  const ins = day ? dailyInsights(day, isToday) : null;
  const done = day ? day.tasks.filter((t) => t.done).length : 0;
  const cmp = isToday ? "so với hôm qua (cùng giờ)" : "so với ngày trước";

  const toggle = async (id: string, v: boolean) => {
    try { await api.setTaskDone(id, v); onChanged(); } catch (e) { notify(errText(e)); }
  };

  return (
    <>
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
          <span className="sub">{day && day.tasks.length > 0 ? `${done}/${day.tasks.length} việc đã xong` : "Chưa có việc nào"}</span>
        </div>
        <div className="card">
          <span className="label">Tiến độ mục tiêu</span>
          <span className="big">{day?.goal_percent != null ? `${Math.round(day.goal_percent)}%` : "—"}</span>
          {day?.goal_percent != null ? (
            <span className="progress" aria-hidden><i style={{ width: `${Math.min(100, day.goal_percent)}%` }} /></span>
          ) : (
            <button className="link left" onClick={() => goto("rules")}>Đặt thời gian cho từng chủ đề</button>
          )}
        </div>
      </section>

      <TaskDashboard day={day} goto={goto} />

      <section className="panel">
        <h2>Chỉ số hiệu quả</h2>
        <div className="tiles">
          <div className="tile" title="Phần thời gian tập trung nằm trong các phiên liên tục từ 25 phút trở lên (chen ngang dưới 1 phút được bỏ qua)">
            <span className="label">Deep Work</span>
            <b>{m ? fmtDuration(m.deep_ms) : "…"}</b>
            <span className="sub">{m ? `${m.deep_sessions.length} phiên` : ""}</span>
          </div>
          <div className="tile" title="Tổng thời gian ở các nhóm loại “Xao nhãng”">
            <span className="label">Xao nhãng</span>
            <b>{m ? fmtDuration(m.distraction_ms) : "…"}</b>
            <span className="sub">{m && m.total_ms > 0 ? `${Math.round((m.distraction_ms / m.total_ms) * 100)}% thời gian hoạt động` : ""}</span>
          </div>
          <div className="tile" title="Số lần chuyển sang nhóm việc khác giữa hai lần ghi nhận liên tiếp">
            <span className="label">Đổi nhóm việc</span>
            <b>{m ? `${m.switches} lần` : "…"}</b>
            <span className="sub">{m?.switches_per_hour != null ? `${m.switches_per_hour.toFixed(1)} lần/giờ` : "Chưa đủ dữ liệu"}</span>
          </div>
          <div className="tile" title="Số đoạn liên tục ở nhóm loại “Có giá trị”; phiên đủ dài được tính là Deep Work">
            <span className="label">Khung giờ tập trung</span>
            <b>{m ? `${m.focus_runs.length} khung` : "…"}</b>
            <span className="sub">{m ? `${m.focus_runs.filter((r) => r.deep).length} Deep Work` : ""}</span>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Khung giờ tập trung trong ngày</h2>
        {day ? <FocusWindows runs={day.metrics.focus_runs} dayStart={day.day_start_ms} dayEnd={day.day_end_ms} /> : <p className="empty">…</p>}
      </section>

      <section className="row2">
        <div className="panel">
          <h2>Hoạt động trong ngày</h2>
          {day ? <ActivityBar blocks={day.blocks} cats={day.by_category} dayStart={day.day_start_ms} dayEnd={day.day_end_ms} /> : <p className="empty">…</p>}
        </div>
        <div className="panel">
          <h2>Phân bổ thời gian</h2>
          {day && day.total_ms > 0 ? <Donut items={day.by_category} total={day.total_ms} /> : <p className="empty">Chưa có dữ liệu.</p>}
        </div>
      </section>

      <section className="panel">
        <h2>Thời gian theo Project và Chủ đề</h2>
        <p className="hint">Mỗi khoảng hoạt động được tính một lần. Project được nhận diện qua tên trong tiêu đề cửa sổ.</p>
        {day?.activity_breakdown?.length ? <ul className="tasklist">{day.activity_breakdown.map((a,i)=>
          <li key={i}><span className="ttl">{a.project??a.category_name}{a.project&& <small> · {a.category_name}</small>}</span><small>{fmtDuration(a.ms)}</small></li>
        )}</ul> : <p className="empty">Chưa có dữ liệu.</p>}
      </section>

      <section className="row3">
        <div className="panel">
          <h2>Progress</h2>
          {day ? <GoalChart goals={day.goals} goGoals={() => goto("rules")} /> : <p className="empty">…</p>}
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
            <h2>Ưu tiên trong ngày</h2>
            <button className="link" onClick={() => goto("planner")}>Xem tất cả →</button>
          </div>
          {day && day.tasks.length === 0 && <p className="empty">Chưa có việc nào. Thêm ở mục Kế hoạch.</p>}
          <ul className="tasklist">
            {day?.tasks.slice(0, 5).map((t) => (
              <li key={t.id} className={t.done ? "done" : ""}>
                <label>
                  <input type="checkbox" checked={t.done} onChange={(e) => toggle(t.id, e.target.checked)} />
                  <span className="ttl">{t.title}</span>
                </label>
                <small>≈ {fmtDuration(t.est_minutes * 60000)}</small>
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
