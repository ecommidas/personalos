import type { Day, Status } from "./api";
import { fmtDuration, fmtTime } from "./format";
import { ActivityBar, CatChip, Donut, TopSites } from "./widgets";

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

export default function Today({ status, day, isToday }: { status: Status | null; day: Day | null; isToday: boolean }) {
  const state = status?.state ?? "running";
  const recent = day ? [...day.blocks].reverse().slice(0, 8) : [];

  return (
    <>
      <section className="cards">
        <div className="card">
          <span className="label">Thời gian hoạt động</span>
          <span className="big">{day ? fmtDuration(day.total_ms) : "…"}</span>
          {day && <Delta cur={day.total_ms} prev={day.prev_total_ms} label={isToday ? "so với hôm qua (cùng giờ)" : "so với ngày trước"} />}
        </div>
        <div className="card muted">
          <span className="label">Thời gian tập trung</span>
          <span className="big">—</span>
          <span className="sub">Có ở bước chỉ số hiệu quả (M5)</span>
        </div>
        <div className="card muted">
          <span className="label">Kế hoạch</span>
          <span className="big">—</span>
          <span className="sub">Có ở bước Kế hoạch (M5)</span>
        </div>
        <div className="card muted">
          <span className="label">Tiến độ mục tiêu</span>
          <span className="big">—</span>
          <span className="sub">Có ở bước Mục tiêu (M5)</span>
        </div>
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

      <section className="panel">
        <h2>Hoạt động gần đây</h2>
        {recent.length === 0 ? (
          <p className="empty">Chưa có hoạt động nào.</p>
        ) : (
          <table className="recent">
            <thead>
              <tr><th>Giờ</th><th>Ứng dụng</th><th>Tiêu đề cửa sổ</th><th>Nhóm</th><th className="r">Thời lượng</th></tr>
            </thead>
            <tbody>
              {recent.map((b) => (
                <tr key={b.start_ms}>
                  <td>{fmtTime(b.start_ms)}</td>
                  <td>{b.app_name}</td>
                  <td className="ellipsis">{b.title || "—"}</td>
                  <td><CatChip name={b.category_name} color={b.color} /></td>
                  <td className="r">{fmtDuration(b.active_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
