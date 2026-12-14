import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "./api";
import { downscaleImage, fmtDuration, parseDuration } from "./format";

type Row = { name: string; dur: string };
type Img = { id: number; url: string; mime: string; data: string };

const minutesText = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}g ${m % 60}ph` : `${m}ph`);

export default function IosImportPage({ initialDay, onSaved, notify }: { initialDay: string; onSaved: (day: string) => void; notify: (m: string) => void }) {
  const [day, setDay] = useState(initialDay);
  const [total, setTotal] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [imgs, setImgs] = useState<Img[]>([]);
  const [reading, setReading] = useState(false);
  const [source, setSource] = useState<"manual" | "image">("manual");
  const [confirmDel, setConfirmDel] = useState(false);
  const seq = useRef(0);

  // Nạp dữ liệu đã lưu của ngày đang chọn.
  useEffect(() => {
    let live = true;
    api.iosSaved(day).then((s) => {
      if (!live) return;
      setRows(s.apps.map((a) => ({ name: a.name, dur: minutesText(a.minutes) })));
      setTotal(s.has_data ? minutesText(s.total_minutes) : "");
      setSource("manual");
    }).catch((e) => notify(errText(e)));
    return () => { live = false; };
  }, [day, notify]);

  const addFiles = useCallback(async (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith("image/"));
    if (pics.length === 0) return;
    try {
      const out: Img[] = [];
      for (const f of pics) {
        const d = await downscaleImage(f);
        out.push({ id: ++seq.current, url: d.url, mime: d.mime, data: d.data });
      }
      setImgs((cur) => [...cur, ...out].slice(0, 4));
    } catch (e) {
      notify(`Không đọc được ảnh: ${errText(e)}`);
    }
  }, [notify]);

  // Dán ảnh từ clipboard (Ctrl+V).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.some((f) => f.type.startsWith("image/"))) { e.preventDefault(); addFiles(files); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const readImages = async () => {
    setReading(true);
    try {
      const r = await api.readScreenTime(imgs.map((i) => ({ mime: i.mime, data: i.data })));
      if (r.day) setDay(r.day);
      // Trộn với bảng hiện có: giá trị AI đọc được thay thế giá trị cùng tên.
      const base = r.day && r.day !== day ? [] : rows;
      const map = new Map(base.map((x) => [x.name.toLowerCase(), x]));
      for (const a of r.apps) map.set(a.name.toLowerCase(), { name: a.name, dur: minutesText(a.minutes) });
      const merged = [...map.values()];
      setRows(merged);
      if (r.total_minutes) setTotal(minutesText(r.total_minutes));
      setSource("image");
      notify(`AI đọc được ${r.apps.length} ứng dụng${r.day ? ` cho ngày ${r.day}` : " (chưa xác định được ngày, hãy chọn ngày)"}. Hãy kiểm tra trước khi lưu.`);
    } catch (e) {
      notify(errText(e));
    } finally {
      setReading(false);
    }
  };

  const parsed = rows.map((r) => ({ ...r, min: parseDuration(r.dur) }));
  const sum = parsed.reduce((s, r) => s + (r.min ?? 0), 0);
  const totalMin = total.trim() ? parseDuration(total) : null;
  const bad = parsed.filter((r) => r.name.trim() && r.min === null);
  const effectiveTotal = Math.max(totalMin ?? 0, sum);

  const save = async () => {
    if (bad.length > 0) return notify(`Thời lượng không hiểu được: ${bad.map((b) => b.name).join(", ")}`);
    if (total.trim() && totalMin === null) return notify("Tổng thời gian không hiểu được (ví dụ: 7g 39ph)");
    try {
      const msg = await api.saveIosDay({
        day,
        total_minutes: totalMin,
        apps: parsed.filter((r) => r.name.trim() && r.min).map((r) => ({ name: r.name.trim(), minutes: r.min as number })),
        source,
      });
      notify(msg);
      onSaved(day);
    } catch (e) {
      notify(errText(e));
    }
  };

  const setRow = (i: number, p: Partial<Row>) => setRows((cur) => cur.map((r, k) => (k === i ? { ...r, ...p } : r)));

  return (
    <section className="panel">
      <h2>Nhập dữ liệu iPhone</h2>
      <p className="hint">
        Trên iPhone: Cài đặt → Thời gian sử dụng → iPhone → chọn ngày. Chụp màn hình tổng quan và màn hình danh sách ứng dụng sau khi bấm “Hiển thị thêm”, rồi kéo thả hoặc dán (Ctrl+V) vào đây.
        Nên nhập vào buổi sáng cho ngày hôm qua để số liệu đã được iPhone cập nhật đầy đủ.
      </p>

      <div className="row-inline">
        <label>Ngày
          <input type="date" value={day} max={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </label>
        <label>Tổng thời gian màn hình của ngày
          <input value={total} placeholder="ví dụ 7g 39ph" onChange={(e) => setTotal(e.target.value)} />
        </label>
      </div>

      <div
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); addFiles([...e.dataTransfer.files]); }}
      >
        <span>Kéo thả ảnh Screen Time vào đây, hoặc dán bằng Ctrl+V (tối đa 4 ảnh)</span>
        <label className="filebtn">Chọn ảnh<input type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>
      </div>
      {imgs.length > 0 && (
        <>
          <div className="thumbs">
            {imgs.map((im) => (
              <div key={im.id} className="thumb">
                <img src={im.url} alt="Ảnh Screen Time" />
                <button className="x" aria-label="Bỏ ảnh" onClick={() => setImgs((c) => c.filter((x) => x.id !== im.id))}>×</button>
              </div>
            ))}
          </div>
          <div className="actions">
            <button className="primary" disabled={reading} onClick={readImages}>{reading ? "AI đang đọc…" : `Đọc ${imgs.length} ảnh bằng AI`}</button>
            <span className="hint inline">Ảnh được gửi tới nhà cung cấp AI đã cấu hình trong Cài đặt. Bạn luôn có thể bỏ qua và nhập tay.</span>
          </div>
        </>
      )}

      <h3 className="sub-h">Thời gian từng ứng dụng</h3>
      <table className="rules importtbl">
        <thead><tr><th>Ứng dụng</th><th>Thời lượng</th><th className="n">Phút</th><th /></tr></thead>
        <tbody>
          {parsed.map((r, i) => (
            <tr key={i} className={r.name.trim() && r.min === null ? "badrow" : ""}>
              <td><input value={r.name} placeholder="Tên ứng dụng" onChange={(e) => setRow(i, { name: e.target.value })} aria-label="Tên ứng dụng" /></td>
              <td><input value={r.dur} placeholder="1g 20ph" onChange={(e) => setRow(i, { dur: e.target.value })} aria-label="Thời lượng" /></td>
              <td className="n">{r.min ?? "?"}</td>
              <td className="act"><button className="link danger" onClick={() => setRows((c) => c.filter((_, k) => k !== i))}>Xóa</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions"><button onClick={() => setRows((c) => [...c, { name: "", dur: "" }])}>+ Thêm ứng dụng</button></div>

      <p className="hint">
        Cộng các ứng dụng: <b>{fmtDuration(sum * 60000)}</b>
        {effectiveTotal > sum && <> · tổng ngày <b>{fmtDuration(effectiveTotal * 60000)}</b> · chưa rõ <b>{fmtDuration((effectiveTotal - sum) * 60000)}</b></>}
        {sum > 0 && totalMin !== null && sum > totalMin && <span className="down"> · tổng các ứng dụng lớn hơn tổng ngày, kiểm tra lại số liệu</span>}
      </p>
      <div className="actions">
        <button className="primary" onClick={save} disabled={rows.length === 0 && !total.trim()}>Lưu ngày {day}</button>
        {confirmDel
          ? <button className="danger-solid" onClick={async () => { try { await api.deleteIosDay(day); setConfirmDel(false); setRows([]); setTotal(""); notify("Đã xóa dữ liệu ngày này"); onSaved(day); } catch (e) { notify(errText(e)); } }}>Bấm lần nữa để xóa dữ liệu ngày này</button>
          : <button className="danger-outline" onClick={() => setConfirmDel(true)}>Xóa dữ liệu ngày này</button>}
      </div>
      <p className="hint">Lưu lại cùng một ngày sẽ thay thế dữ liệu cũ của ngày đó (không cộng trùng). Phân loại theo quy tắc ở mục Quy tắc & Danh mục, ứng dụng mới sẽ xuất hiện ở tab Chưa phân loại.</p>
    </section>
  );
}
