import type { Day } from "./api";
import { fmtDuration, fmtTime } from "./format";
import { CatChip } from "./widgets";

export default function Timeline({ day }: { day: Day | null }) {
  const blocks = day ? [...day.blocks].reverse() : [];
  return (
    <section className="panel">
      <h2>Dòng thời gian</h2>
      <p className="hint">Các đoạn cùng ứng dụng và cùng nhóm được gộp lại; chuyển cửa sổ thoáng qua dưới vài giây được tính vào đoạn trước.</p>
      {blocks.length === 0 ? (
        <p className="empty">Chưa có hoạt động nào trong ngày này.</p>
      ) : (
        <table className="tl">
          <thead>
            <tr><th className="tw">Thời gian</th><th>Ứng dụng</th><th>Website</th><th>Tiêu đề cửa sổ</th><th>Nhóm</th><th className="r">Thời lượng</th></tr>
          </thead>
          <tbody>
            {blocks.map((b) => (
              <tr key={b.start_ms}>
                <td className="tw">{fmtTime(b.start_ms)} – {fmtTime(b.end_ms)}</td>
                <td>{b.app_name}</td>
                <td className="ellipsis" title={b.url ?? ""}>{b.domain ?? "—"}</td>
                <td className="ellipsis" title={b.title}>{b.title || "—"}</td>
                <td><CatChip name={b.category_name} color={b.color} /></td>
                <td className="r">{fmtDuration(b.active_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
