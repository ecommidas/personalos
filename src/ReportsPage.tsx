import { useEffect, useMemo, useState } from "react";
import { api, errText, type ReportDay } from "./api";
import { fmtDuration, fmtShortDay } from "./format";

const RANGES = [7, 14, 30];

export default function ReportsPage({ notify }: { notify: (m: string) => void }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<ReportDay[]>([]);
  useEffect(() => {
    api.report(days).then(setRows).catch((e) => notify(errText(e)));
  }, [days, notify]);

  const max = Math.max(...rows.map((r) => r.total_ms), 1);
  const legend = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach((r) => r.by_category.forEach((c) => m.set(c.name, c.color)));
    return [...m.entries()];
  }, [rows]);
  const active = rows.filter((r) => r.total_ms > 0);
  const avg = (f: (r: ReportDay) => number) => (active.length ? active.reduce((s, r) => s + f(r), 0) / active.length : 0);
  const sw = active.filter((r) => r.switches_per_hour !== null);
  const gp = rows.filter((r) => r.goal_percent !== null);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Báo cáo {days} ngày gần nhất</h2>
        <div className="seg-btns">
          {RANGES.map((d) => <button key={d} className={d === days ? "chipbtn on" : "chipbtn"} onClick={() => setDays(d)}>{d} ngày</button>)}
        </div>
      </div>

      <div className="rchart" role="img" aria-label="Thời gian hoạt động mỗi ngày theo nhóm">
        {rows.map((r) => (
          <div key={r.date} className="rcol" title={`${fmtShortDay(r.date)}: ${fmtDuration(r.total_ms)}`}>
            <div className="rstack" style={{ height: `${(r.total_ms / max) * 100}%` }}>
              {r.by_category.map((c) => <div key={c.name} style={{ flex: c.ms, background: c.color }} />)}
            </div>
            <div className="rlabel">{fmtShortDay(r.date)}</div>
          </div>
        ))}
      </div>
      <ul className="legend row">
        {legend.map(([n, c]) => <li key={n}><i style={{ background: c }} /><span>{n}</span></li>)}
      </ul>

      <table className="rules report">
        <thead>
          <tr><th>Ngày</th><th className="n">Hoạt động</th><th className="n">Tập trung</th><th className="n">Deep Work</th><th className="n">Xao nhãng</th><th className="n">Đổi nhóm/giờ</th><th className="n">Mục tiêu</th><th className="n">Việc xong</th></tr>
        </thead>
        <tbody>
          {[...rows].reverse().map((r) => (
            <tr key={r.date} className={r.total_ms === 0 ? "off" : ""}>
              <td>{fmtShortDay(r.date)}</td>
              <td className="n">{fmtDuration(r.total_ms)}</td>
              <td className="n">{fmtDuration(r.focus_ms)}</td>
              <td className="n">{fmtDuration(r.deep_ms)}</td>
              <td className="n">{fmtDuration(r.distraction_ms)}</td>
              <td className="n">{r.switches_per_hour !== null ? r.switches_per_hour.toFixed(1) : "—"}</td>
              <td className="n">{r.goal_percent !== null ? `${Math.round(r.goal_percent)}%` : "—"}</td>
              <td className="n">{r.tasks_total > 0 ? `${r.tasks_done}/${r.tasks_total}` : "—"}</td>
            </tr>
          ))}
          <tr className="avg">
            <td><b>Trung bình ngày có dữ liệu</b></td>
            <td className="n">{fmtDuration(avg((r) => r.total_ms))}</td>
            <td className="n">{fmtDuration(avg((r) => r.focus_ms))}</td>
            <td className="n">{fmtDuration(avg((r) => r.deep_ms))}</td>
            <td className="n">{fmtDuration(avg((r) => r.distraction_ms))}</td>
            <td className="n">{sw.length ? (sw.reduce((s, r) => s + (r.switches_per_hour ?? 0), 0) / sw.length).toFixed(1) : "—"}</td>
            <td className="n">{gp.length ? `${Math.round(gp.reduce((s, r) => s + (r.goal_percent ?? 0), 0) / gp.length)}%` : "—"}</td>
            <td className="n">{rows.reduce((s, r) => s + r.tasks_done, 0)}/{rows.reduce((s, r) => s + r.tasks_total, 0)}</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">Tập trung = thời gian ở nhóm “Có giá trị”. Deep Work = phần tập trung nằm trong phiên liên tục từ 25 phút. Xao nhãng = nhóm “Xao nhãng”. Đổi nhóm/giờ = số lần chuyển nhóm việc trên mỗi giờ hoạt động.</p>
    </section>
  );
}
