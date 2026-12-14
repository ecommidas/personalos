import type { IosDay } from "./api";
import { fmtDuration } from "./format";
import { CatChip, Donut, GoalBars } from "./widgets";

function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (prev <= 0) return <span className="sub">Chưa có ngày trước để so sánh</span>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const up = pct > 0;
  return <span className={`sub ${up ? "down" : "up"}`}>{up ? "▲ +" : "▼ "}{pct}% <em>so với ngày trước</em></span>;
}

export default function IosToday({ day, goImport }: { day: IosDay | null; goImport: (date: string) => void }) {
  if (!day) return <section className="panel"><p className="empty">…</p></section>;
  if (!day.has_data) {
    return (
      <section className="panel">
        <h2>Chưa có dữ liệu iPhone cho ngày {day.date}</h2>
        <p className="hint">iOS không cho theo dõi tự động. Mỗi ngày bạn chụp màn hình Cài đặt → Thời gian sử dụng rồi nhập vào PersonalOS (AI đọc ảnh, bạn kiểm tra rồi lưu).</p>
        <div className="actions"><button className="primary" onClick={() => goImport(day.date)}>Nhập dữ liệu ngày này</button></div>
      </section>
    );
  }
  const max = day.apps[0]?.ms ?? 1;
  return (
    <>
      <section className="cards">
        <div className="card">
          <span className="label">Tổng thời gian màn hình</span>
          <span className="big">{fmtDuration(day.total_ms)}</span>
          <Delta cur={day.total_ms} prev={day.prev_has_data ? day.prev_total_ms : 0} />
        </div>
        <div className="card" title="Tổng thời gian ở các nhóm loại “Xao nhãng”">
          <span className="label">Xao nhãng</span>
          <span className="big">{fmtDuration(day.distraction_ms)}</span>
          <span className="sub">{day.total_ms > 0 ? `${Math.round((day.distraction_ms / day.total_ms) * 100)}% tổng thời gian` : ""}</span>
        </div>
        <div className="card">
          <span className="label">Ứng dụng dùng nhiều nhất</span>
          <span className="big small">{day.apps[0]?.name ?? "—"}</span>
          <span className="sub">{day.apps[0] ? fmtDuration(day.apps[0].ms) : ""}</span>
        </div>
        <div className="card">
          <span className="label">Tiến độ mục tiêu</span>
          <span className="big">{day.goal_percent != null ? `${Math.round(day.goal_percent)}%` : "—"}</span>
          <span className="sub">{day.goals.some((g) => g.limit && g.actual_ms > g.target_ms) ? "Có giới hạn bị vượt" : day.goals.length ? "Trong giới hạn" : "Chưa đặt mục tiêu"}</span>
        </div>
      </section>

      <section className="row2">
        <div className="panel">
          <h2>Ứng dụng dùng nhiều nhất</h2>
          <ul className="appbars">
            {day.apps.slice(0, 12).map((a) => (
              <li key={a.name}>
                <span className="an" title={a.name}>{a.name}</span>
                <span className="site-bar"><i style={{ width: `${Math.max((a.ms / max) * 100, 3)}%`, background: a.color }} /></span>
                <b>{fmtDuration(a.ms)}</b>
                <CatChip name={a.category_name} color={a.color} />
              </li>
            ))}
          </ul>
          {day.unknown_ms > 0 && (
            <p className="hint">Còn {fmtDuration(day.unknown_ms)} chưa rõ ứng dụng nào (danh sách bạn nhập chỉ cộng được {fmtDuration(day.apps_ms)} trên tổng {fmtDuration(day.total_ms)}). Chụp thêm ảnh sau khi bấm “Hiển thị thêm” để đầy đủ hơn.</p>
          )}
        </div>
        <div className="panel">
          <h2>Phân bổ theo nhóm</h2>
          <Donut items={day.by_category} total={day.total_ms} />
        </div>
      </section>

      <section className="panel">
        <h2>Giới hạn và mục tiêu</h2>
        <GoalBars goals={day.goals} />
      </section>
    </>
  );
}
