import { useState } from "react";
import type { Day } from "./api";
import { fmtDuration, fmtTime } from "./format";
import { CatChip } from "./widgets";

const SHORT_MS = 3000;

export default function Timeline({ day }: { day: Day | null }) {
  const [hideShort, setHideShort] = useState(false);
  const all = day ? [...day.blocks].reverse() : [];
  const blocks = hideShort ? all.filter((b) => b.active_ms >= SHORT_MS) : all;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Dòng thời gian</h2>
        <label className="toggle">
          <input type="checkbox" checked={hideShort} onChange={(e) => setHideShort(e.target.checked)} />
          Ẩn đoạn dưới 3 giây
        </label>
      </div>
      <p className="hint">
        Mỗi URL là một lần ghi nhận riêng (đổi URL là sang dòng mới, kể cả cùng website). Ứng dụng không có URL được ghi theo ứng dụng và tiêu đề cửa sổ.
        {hideShort && ` Đang ẩn ${all.length - blocks.length} đoạn ngắn (vẫn được tính vào tổng thời gian).`}
      </p>
      {blocks.length === 0 ? (
        <p className="empty">Chưa có hoạt động nào trong ngày này.</p>
      ) : (
        <table className="tl">
          <thead>
            <tr><th className="tw">Thời gian</th><th>Ứng dụng</th><th>URL</th><th>Tiêu đề cửa sổ</th><th>Nhóm</th><th className="r">Thời lượng</th></tr>
          </thead>
          <tbody>
            {blocks.map((b) => (
              <tr key={b.start_ms}>
                <td className="tw">{fmtTime(b.start_ms)} – {fmtTime(b.end_ms)}</td>
                <td>{b.app_name}</td>
                <td className="ellipsis" title={b.url ?? ""}>{b.url ?? "—"}</td>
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
