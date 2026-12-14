import { useEffect, useMemo, useState } from "react";
import { api, errText, type IosReportDay, type ReportDay } from "./api";
import { fmtDuration, fmtShortDay } from "./format";

const RANGES = [7, 14, 30];

export default function IosReportsPage({ notify }: { notify: (m: string) => void }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<IosReportDay[]>([]);
  const [win, setWin] = useState<ReportDay[]>([]);
  useEffect(() => {
    Promise.all([api.iosReport(days), api.report(days)]).then(([i, w]) => { setRows(i); setWin(w); }).catch((e) => notify(errText(e)));
  }, [days, notify]);

  const max = Math.max(...rows.map((r) => r.total_ms), 1);
  const legend = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach((r) => r.by_category.forEach((c) => m.set(c.name, c.color)));
    return [...m.entries()];
  }, [rows]);
  const withData = rows.filter((r) => r.has_data);
  const avg = (f: (r: IosReportDay) => number) => (withData.length ? withData.reduce((s, r) => s + f(r), 0) / withData.length : 0);
  const winBy = new Map(win.map((w) => [w.date, w]));

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Báo cáo iPhone {days} ngày gần nhất</h2>
        <div className="seg-btns">
          {RANGES.map((d) => <button key={d} className={d === days ? "chipbtn on" : "chipbtn"} onClick={() => setDays(d)}>{d} ngày</button>)}
        </div>
      </div>
      {withData.length === 0 && <p className="empty">Chưa có dữ liệu iPhone nào trong khoảng này. Nhập ở mục Nhập dữ liệu.</p>}

      <div className="rchart" role="img" aria-label="Thời gian màn hình iPhone mỗi ngày theo nhóm">
        {rows.map((r) => (
          <div key={r.date} className="rcol" title={r.has_data ? `${fmtShortDay(r.date)}: ${fmtDuration(r.total_ms)}` : `${fmtShortDay(r.date)}: chưa nhập`}>
            <div className="rstack" style={{ height: `${(r.total_ms / max) * 100}%` }}>
              {r.by_category.map((c) => <div key={c.name} style={{ flex: c.ms, background: c.color }} />)}
            </div>
            <div className="rlabel">{fmtShortDay(r.date)}</div>
          </div>
        ))}
      </div>
      <ul className="legend row">{legend.map(([n, c]) => <li key={n}><i style={{ background: c }} /><span>{n}</span></li>)}</ul>

      <table className="rules report">
        <thead><tr><th>Ngày</th><th className="n">Màn hình iPhone</th><th className="n">Xao nhãng</th><th>Ứng dụng nhiều nhất</th><th className="n">Windows (hoạt động)</th></tr></thead>
        <tbody>
          {[...rows].reverse().map((r) => (
            <tr key={r.date} className={r.has_data ? "" : "off"}>
              <td>{fmtShortDay(r.date)}</td>
              <td className="n">{r.has_data ? fmtDuration(r.total_ms) : "chưa nhập"}</td>
              <td className="n">{r.has_data ? fmtDuration(r.distraction_ms) : "—"}</td>
              <td>{r.top_app ? `${r.top_app} (${fmtDuration(r.top_app_ms)})` : "—"}</td>
              <td className="n">{(winBy.get(r.date)?.total_ms ?? 0) > 0 ? fmtDuration(winBy.get(r.date)!.total_ms) : "—"}</td>
            </tr>
          ))}
          <tr className="avg">
            <td><b>Trung bình ngày có dữ liệu</b></td>
            <td className="n">{fmtDuration(avg((r) => r.total_ms))}</td>
            <td className="n">{fmtDuration(avg((r) => r.distraction_ms))}</td>
            <td />
            <td className="n">{fmtDuration(win.filter((w) => w.total_ms > 0).reduce((s, w, _, a) => s + w.total_ms / a.length, 0))}</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">Hai cột cuối đặt cạnh nhau để so sánh: thời gian màn hình iPhone gồm cả lúc dùng song song với máy tính, nên không nên cộng thẳng hai cột.</p>
    </section>
  );
}
