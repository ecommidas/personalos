import { useEffect, useState } from "react";
import { applyPalette, defaultPalette, getPalette, normalizePalette, type ColorKey, type Palette } from "./palette";
import "./palette.css";

export type PaletteSource = { load: () => Promise<unknown>; save: (p: Palette) => Promise<void> };
export function usePalette(source: PaletteSource) {
  useEffect(() => {
    let live = true;
    const refresh = () => { void source.load().then(p => { if (live) {
      const next = normalizePalette(p);
      if (JSON.stringify(next) !== JSON.stringify(getPalette())) { applyPalette(next); window.dispatchEvent(new Event("personalos-palette")); }
    } }).catch(() => undefined); };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { live = false; window.clearInterval(timer); };
  }, [source]);
}

const groups: [string, [ColorKey, string][]][] = [
  ["Loại công việc", [["proactive","Proactive"],["reactive","Reactive"],["active","Active"],["preactive","Preactive"]]],
  ["Project theo rank", [["rankRed","Rank 1–2"],["rankOrange","Rank 3–5"],["rankYellow","Rank 6–7"],["rankGreen","Rank 8–10"]]],
  ["Lịch sinh hoạt", [["deep_work","Deep Work"],["micro","Micro"],["passive","Passive"],["locked","Locked"]]],
  ["Màu lịch Daily", [["blue","Học tập"],["red","Công việc"],["green","Đời sống"],["white","Giá trị"],["yellow","Gia đình"]]],
  ["Giao diện", [["accent","Màu chính"],["bg","Nền trang"],["panel","Nền thẻ"],["ink","Màu chữ"],["success","Hoàn thành"],["danger","Cảnh báo"]]],
];
export default function PaletteSettings({ source, notify }: { source: PaletteSource; notify: (s: string) => void }) {
  const [draft, setDraft] = useState<Palette>(() => normalizePalette(getPalette()));
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void source.load().then(p => { if (live && p) setDraft(normalizePalette(p)); }).catch(() => undefined);
    return () => { live = false; };
  }, [source]);
  const change = (key: ColorKey, value: string) => { setSaved(false); setDraft(p => ({ ...p, colors: { ...p.colors, [key]: value } })); };
  const apply = async () => {
    if (Object.values(draft.colors).some(c => !/^#[0-9a-f]{6}$/i.test(c))) { setInvalid(true); return; }
    setBusy(true); setError("");
    try { await source.save(draft); applyPalette(draft); window.dispatchEvent(new Event("personalos-palette")); setSaved(true); notify("Đã áp dụng bảng màu."); setInvalid(false); }
    catch (e) { setError(String(e)); notify(String(e)); } finally { setBusy(false); }
  };
  return <div className="palette-settings">
    <p>Chọn màu và xem trước. Thay đổi có hiệu lực khi nhấn Apply.</p>
    {groups.map(([title, entries]) => <section key={title}><h3>{title}</h3><div className="palette-grid">
      {entries.map(([key, label]) => <div className="palette-field" key={key}>
        <label htmlFor={`pal-${key}`}>{label}</label>
        <input id={`pal-${key}`} aria-label={`Chọn màu ${label}`} type="color" value={/^#[0-9a-f]{6}$/i.test(draft.colors[key]) ? draft.colors[key] : "#000000"} onChange={e => change(key,e.target.value)} />
        <input aria-label={`Mã HEX ${label}`} value={draft.colors[key]} maxLength={7} onChange={e => change(key,e.target.value)} />
      </div>)}
    </div></section>)}
    <section><h3>Xem trước thẻ Daily</h3>
      <div className="palette-options">{([["border","Chỉ viền"],["tint","Viền + nền nhạt"],["full","Nền toàn thẻ"]] as const).map(([v,label]) => <button key={v} aria-pressed={draft.cardStyle===v} onClick={() => setDraft({...draft,cardStyle:v})}>{label}</button>)}</div>
      {draft.cardStyle==="tint"&&<label>Độ đậm nền {draft.tint}% <input type="range" min="4" max="35" value={draft.tint} onChange={e=>setDraft({...draft,tint:Number(e.target.value)})}/></label>}
      {([ ["proactive","Proactive"],["reactive","Reactive"],["active","Active"],["preactive","Preactive"] ] as const).map(([key,label]) => {
        const color = /^#[0-9a-f]{6}$/i.test(draft.colors[key]) ? draft.colors[key] : "#888888";
        return <div key={key} className="palette-preview" style={{borderLeftColor:color,background:`color-mix(in srgb, ${color} ${draft.cardStyle==="full"?100:draft.cardStyle==="tint"?draft.tint:0}%, var(--panel))`}}>07:30–08:20　{label} · Claude Code 101</div>;
      })}
    </section>
    {invalid&&<p role="alert">Nhập mã HEX gồm 6 ký tự, ví dụ #2fa879.</p>}
    {saved&&<p role="status">Đã áp dụng bảng màu.</p>}
    {error&&<p role="alert">{error}</p>}
    <div className="palette-options"><button onClick={()=>{setDraft(defaultPalette());setInvalid(false);}}>Khôi phục mặc định</button><button className="primary" disabled={busy} onClick={apply}>Apply</button></div>
  </div>;
}
