import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { api, errText, type Category, type Day, type TaskCard, type TaskStatus, type SchedulerPreview } from "./api";
import { addDays, fmtDM, fmtLongDay, startOfWeek, toYmd, monthGrid } from "./dates";
import { fmtDuration, fmtTime } from "./format";
import { MonthView, WeekView, type Handlers } from "./PlannerViews";
import ListView from "./ListView";
import TaskDrawer from "./TaskDrawer";
import HorizonScheduler from "./HorizonScheduler";
import RoutineCalendar from "./RoutineCalendar";
import TimelineView from "./TimelineView";
import { Icon, Popover } from "./ui";
import { allStatuses, clearLegacyColumns, isBuiltinStatus, loadLegacyColumns, statusLabel } from "./flow";
import { schedulerSlotChoices } from "./availabilityEvents";

type View = "day" | "week" | "month";
type Mode = "daily" | "projects" | "all";
type StatusFilter = "all" | TaskStatus;
const schedulerReasonLabel = (reason: string) => ({
  missing_estimate: "Chưa có thời lượng ước tính",
  starts_later: "Chưa đến ngày bắt đầu",
  no_compatible_window: "Không có khung giờ cho phép nhóm công việc này",
  capacity_or_min_session: "Không đủ sức chứa hoặc phiên tối thiểu",
  below_minimum_session: "Thời lượng còn lại thấp hơn thời lượng phiên tối thiểu",
  capacity_or_no_micro_window: "Không đủ thời lượng trong khung phù hợp",
}[reason] ?? reason);
const schedulerKindLabel=(kind:string)=>({deep_work:"Deep Work",flexible:"Flexible",micro:"Micro",low_focus:"Low Focus",passive:"Passive",locked:"Khóa",proactive:"Proactive",preactive:"Preactive",reactive:"Reactive",active:"Active"}[kind]??kind);

const MODES: [Mode, string][] = [["daily", "Daily"], ["projects", "Project"], ["all", "All"]];
type Sort = "manual" | "due" | "name";
const SORTS: [Sort, string][] = [["manual", "Thứ tự thủ công"], ["due", "Hạn gần nhất"], ["name", "Tên A–Z"]];
type ActualEpisode={key:string;project:string;start_ms:number;end_ms:number;active_ms:number;blocks:Day["blocks"];top:number;height:number;lane:number;lanes:number};
function actualEpisodes(blocks:Day["blocks"]):ActualEpisode[]{
  const byProject=new Map<string,Day["blocks"]>();
  for(const block of blocks){const project=block.project?.trim()||"Giải trí";const rows=byProject.get(project)??[];rows.push(block);byProject.set(project,rows);}
  const episodes:ActualEpisode[]=[];
  for(const [project,rows] of byProject){
    const sorted=[...rows].sort((a,b)=>a.start_ms-b.start_ms);
    let current:ActualEpisode|null=null;
    for(const block of sorted){
      if(current&&block.start_ms<=current.end_ms+5*60_000){current.end_ms=Math.max(current.end_ms,block.end_ms);current.active_ms+=block.active_ms;current.blocks.push(block);}
      else{current={key:project+":"+block.start_ms,project,start_ms:block.start_ms,end_ms:block.end_ms,active_ms:block.active_ms,blocks:[block],top:0,height:0,lane:0,lanes:1};episodes.push(current);}
    }
  }
  for(const episode of episodes){const start=new Date(episode.start_ms),end=new Date(episode.end_ms);const from=start.getHours()*60+start.getMinutes()+start.getSeconds()/60;const to=end.getHours()*60+end.getMinutes()+end.getSeconds()/60;episode.top=from*1.6;episode.height=Math.max(42,Math.max(1,to-from)*1.6);}
  const sorted=[...episodes].sort((a,b)=>a.top-b.top||a.project.localeCompare(b.project));
  let cluster:ActualEpisode[]=[];let clusterEnd=-Infinity;
  const flush=()=>{if(!cluster.length)return;const ends:number[]=[];const assigned:{episode:ActualEpisode;lane:number}[]=[];for(const episode of cluster){let lane=ends.findIndex(end=>end<=episode.top);if(lane<0)lane=ends.length;ends[lane]=episode.top+episode.height;assigned.push({episode,lane});}for(const item of assigned){item.episode.lane=item.lane;item.episode.lanes=ends.length;}cluster=[];clusterEnd=-Infinity;};
  for(const episode of sorted){if(cluster.length&&episode.top>=clusterEnd)flush();cluster.push(episode);clusterEnd=Math.max(clusterEnd,episode.top+episode.height);}
  flush();return episodes.sort((a,b)=>a.start_ms-b.start_ms);
}
const SORT_KEY = "personalos.planner.sort";
const HIDE_KEY = "personalos.planner.hidedone";
const loadSort = (): Sort => {
  try { const v = localStorage.getItem(SORT_KEY); if (v === "due" || v === "name") return v; } catch { /* mặc định */ }
  return "manual";
};
const loadHideDone = (): boolean => {
  try { return localStorage.getItem(HIDE_KEY) === "1"; } catch { return false; }
};
const MODE_KEY = "personalos.planner.mode";
const loadMode = (): Mode => {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === "daily" || v === "projects" || v === "all") return v;
    // Migrate the previous view preference without changing task data.
    if (v === "calendar") return "daily";
    if (v === "timeline") return "projects";
    if (v === "list" || v === "board") return "all";
  } catch { /* localStorage không dùng được: dùng mặc định */ }
  return "daily";
};

/** Lịch: việc xuất hiện ở ngày lên lịch; việc chưa lên lịch nhưng có hạn thì xuất hiện ở ngày hạn. */
async function loadCalendar(r: { from: string; to: string; backlog: boolean }): Promise<TaskCard[]> {
  const rows = await api.queryTasks({ from: r.from, to: r.to, include_undated: r.backlog, sort: "manual" });
  return rows
    .map((c) => (c.planned_date || !c.due_date ? c : { ...c, planned_date: c.due_date }))
    .filter((c) => !c.planned_date || (c.planned_date >= r.from && c.planned_date <= r.to))
    .sort((a, b) => Number(a.done) - Number(b.done) || a.sort_order - b.sort_order);
}

export default function PlannerPage({ onChanged, notify, compact = false, actualDay, onActualDayOffset }: { onChanged: () => void; notify: (m: string) => void; compact?: boolean; actualDay:Day|null; onActualDayOffset:(offset:number)=>void }) {
  const [modeState, setModeState] = useState<Mode>(loadMode);
  const mode: Mode = compact ? "daily" : modeState;
  const [view, setView] = useState<View>("day");
  const [anchor, setAnchor] = useState<Date>(new Date());
  const [cards, setCards] = useState<TaskCard[]>([]);
  const [projectTasks, setProjectTasks] = useState<TaskCard[]>([]);
  const [overdue, setOverdue] = useState<TaskCard[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [fCat, setFCat] = useState("");
  const [fStatus, setFStatus] = useState<StatusFilter>("all");
  const [fSection, setFSection] = useState("");
  const [sections, setSections] = useState<string[]>([]);
  const [custom, setCustom] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>(loadSort);
  const [hideDone, setHideDone] = useState<boolean>(loadHideDone);
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState("");
  const [drawer, setDrawer] = useState<{ id: string | null; project?:string } | null>(null);
  const [schedulerPreview, setSchedulerPreview] = useState<SchedulerPreview | null>(null);
  const [horizonOpen,setHorizonOpen]=useState(false);
  const [schedulerContext, setSchedulerContext] = useState<"home" | "outside" | "">("");
  const [schedulerBusy, setSchedulerBusy] = useState(false);
  const [schedulerRefresh, setSchedulerRefresh] = useState(0);
  const [schedulerError, setSchedulerError] = useState("");
  const [actualTimelineOffset,setActualTimelineOffset]=useState(120);
  const planPanelRef=useRef<HTMLDivElement|null>(null);
  const actualPanelRef=useRef<HTMLElement|null>(null);
  const syncingScroll=useRef(false);
  const today = toYmd(new Date());
  const selectedDay=toYmd(anchor);
  useEffect(()=>{setSchedulerPreview(null);setSchedulerError("");},[selectedDay]);
  useEffect(()=>{
    if(mode!=="daily"||view!=="day")return;
    const now=new Date();
    const selected=new Date(anchor.getFullYear(),anchor.getMonth(),anchor.getDate());
    const todayLocal=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const offset=Math.round((selected.getTime()-todayLocal.getTime())/86400000);
    onActualDayOffset(offset);
  },[mode,view,selectedDay,onActualDayOffset]);
  const isCal = mode === "daily";
  const setMode = (m: Mode) => {
    setModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch { /* bỏ qua */ }
  };

  const range = useMemo(() => {
    if (view === "day") return { from: toYmd(anchor), to: toYmd(anchor), backlog: true };
    if (view === "week") { const m = startOfWeek(anchor); return { from: toYmd(m), to: toYmd(addDays(m, 6)), backlog: true }; }
    const g = monthGrid(anchor);
    return { from: toYmd(g[0][0]), to: toYmd(g[g.length - 1][6]), backlog: false };
  }, [view, anchor]);

  const load = useCallback(async () => {
    try {
      const [c, o, sec, dbCols, projectRows, categories] = await Promise.all([
        mode === "daily" ? loadCalendar(range) : api.queryTasks({ sort: "manual" }),
        api.overdueTasks(),
        api.taskSections(),
        api.boardColumns(),
        api.queryTasks({ limit: 5000, sort: "manual" }),
        api.categories(),
      ]);
      let cols = dbCols;
      if (cols.length === 0) {
        // Nhập một lần danh sách cột lưu trên máy từ bản cũ vào DB.
        const legacy = loadLegacyColumns();
        if (legacy.length > 0) {
          await api.setBoardColumns(legacy);
          clearLegacyColumns();
          cols = legacy;
        }
      }
      setCustom(cols);
      setCards(c);
      setProjectTasks(projectRows);
      setOverdue(o);
      setSections(sec);
      setCats(categories);
      setFSection((cur) => (cur && !sec.includes(cur) ? "" : cur));
    } catch (e) {
      notify(errText(e));
    }
  }, [mode, isCal, range, notify]);
  useEffect(() => { load(); }, [load]);

  const refresh = useCallback(() => { load(); onChanged(); }, [load, onChanged]);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); refresh(); } catch (e) { notify(errText(e)); } };
  const statuses = allStatuses(custom, cards);

  /** Thêm cột trên Bảng. Trả về thông báo lỗi nếu tên không hợp lệ. */
  const addColumn = (name: string): string | null => {
    const n = name.trim();
    if (!n || n.length > 30) return "Tên cột từ 1 đến 30 ký tự";
    const low = n.toLowerCase();
    if (statuses.some((s) => s.toLowerCase() === low || statusLabel(s).toLowerCase() === low)) return "Cột này đã tồn tại";
    const next = [...custom, n];
    setCustom(next);
    run(() => api.setBoardColumns(next));
    return null;
  };
  /** Đổi tên cột tự thêm: việc trong cột đi theo tên mới. Trả về thông báo lỗi nếu tên không hợp lệ. */
  const renameColumn = (from: string, to: string): string | null => {
    const n = to.trim();
    if (n === from) return null;
    if (isBuiltinStatus(from)) return "Không đổi tên được cột có sẵn";
    if (!n || n.length > 30) return "Tên cột từ 1 đến 30 ký tự";
    const low = n.toLowerCase();
    if (statuses.some((s) => s !== from && (s.toLowerCase() === low || statusLabel(s).toLowerCase() === low))) return "Cột này đã tồn tại";
    run(async () => {
      const rows = await api.queryTasks({ statuses: [from], limit: 5000 });
      if (rows.length > 0) await api.reorderTasks(rows.map((c) => c.id), n);
      const next = custom.map((c) => (c === from ? n : c));
      await api.setBoardColumns(next);
      setCustom(next);
    });
    return null;
  };
  /** Xóa cột tự thêm: việc trong cột chuyển về "Chưa làm". */
  const deleteColumn = (name: string) => {
    if (isBuiltinStatus(name)) return Promise.resolve();
    return run(async () => {
      const moving = await api.queryTasks({ statuses: [name], limit: 5000 });
      if (moving.length > 0) {
        const todo = await api.queryTasks({ statuses: ["todo"], limit: 5000 });
        await api.reorderTasks([...todo.map((c) => c.id), ...moving.map((c) => c.id)], "todo");
      }
      const next = custom.filter((c) => c !== name);
      await api.setBoardColumns(next);
      setCustom(next);
    });
  };

  const changeSort = (v: Sort) => {
    setSort(v);
    try { localStorage.setItem(SORT_KEY, v); } catch { /* bỏ qua */ }
  };
  const changeHideDone = (v: boolean) => {
    setHideDone(v);
    try { localStorage.setItem(HIDE_KEY, v ? "1" : "0"); } catch { /* bỏ qua */ }
  };
  const filterCount = (fCat ? 1 : 0) + (fStatus !== "all" ? 1 : 0) + (fSection ? 1 : 0);

  const filtered = cards.filter(
    (c) =>
      (!fCat || c.category_id === fCat) &&
      (fStatus === "all" || c.status === fStatus) &&
      (!fSection || c.section === fSection) &&
      (!hideDone || !c.done) &&
      (!q || `${c.title} ${c.notes ?? ""}`.toLowerCase().includes(q.toLowerCase())),
  );
  const dl = (c: TaskCard) => c.due_date ?? c.planned_date ?? "";
  const shown =
    sort === "due" ? [...filtered].sort((a, b) => (dl(a) === "" ? 1 : 0) - (dl(b) === "" ? 1 : 0) || dl(a).localeCompare(dl(b)) || a.sort_order - b.sort_order)
    : sort === "name" ? [...filtered].sort((a, b) => a.title.localeCompare(b.title, "vi"))
    : filtered;
  const scheduled = shown.filter((c) => c.planned_date);
  const backlog = shown.filter((c) => !c.planned_date);

  const h: Handlers = {
    today,
    onToggle: (id, done) => run(() => api.setTaskDone(id, done)),
    onOpen: (id) => setDrawer({ id }),
    onMove: (id, date) => run(() => api.moveTask(id, date)),
    onQuickAdd: (title, date, est, cat) => run(() => api.saveTask({ title, category_id: cat || null, est_minutes: est, planned_date: date ?? "" })),
    onOpenDay: (date) => { setAnchor(new Date(date + "T00:00:00")); setView("day"); },
  };

  const applyScheduler = async () => {
    if (!schedulerPreview || schedulerBusy) return;
    if (!confirm("Áp dụng lịch đề xuất cho "+schedulerPreview.day+"? Các phiên đã qua, phiên thủ công và phiên đã khóa sẽ được giữ nguyên.")) return;
    setSchedulerBusy(true); setSchedulerError("");
    try { const result=await api.applyAutoSchedule(schedulerPreview.day,schedulerPreview.context,schedulerPreview.choices); setSchedulerPreview(null); setSchedulerRefresh(v=>v+1); refresh(); notify("Đã áp dụng "+result.sessions_created+" phiên; giữ nguyên "+result.preserved_sessions+" phiên hiện có."); }
    catch(e){setSchedulerError(errText(e));}
    finally{setSchedulerBusy(false);}
  };

  const runSchedulerPreview = async () => {
    setSchedulerBusy(true); setSchedulerError(""); setSchedulerPreview(null);
    try {
      const day=toYmd(anchor);
      const events=await api.dailyEventsForDay(day);
      const choices=schedulerSlotChoices(events,key=>localStorage.getItem("daily-choice:"+key),schedulerContext);
      setSchedulerPreview(await api.previewAutoSchedule(day,schedulerContext||null,choices));
    }
    catch (e) { setSchedulerError(errText(e)); }
    finally { setSchedulerBusy(false); }
  };

  const step = (dir: number) => {
    if (view === "day") setAnchor(addDays(anchor, dir));
    else if (view === "week") setAnchor(addDays(anchor, 7 * dir));
    else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
  };
  const label =
    view === "day" ? fmtLongDay(anchor)
    : view === "week" ? `Tuần ${fmtDM(startOfWeek(anchor))} – ${fmtDM(addDays(startOfWeek(anchor), 6))}/${addDays(startOfWeek(anchor), 6).getFullYear()}`
    : `Tháng ${anchor.getMonth() + 1}/${anchor.getFullYear()}`;

  const base = isCal ? scheduled : shown;
  const total = base.length;
  const done = base.filter((c) => c.done).length;
  const est = base.reduce((s, c) => s + c.est_minutes, 0);
  const estDone = base.filter((c) => c.done).reduce((s, c) => s + c.est_minutes, 0);
  const dayCards = scheduled.filter((c) => c.planned_date === toYmd(anchor));
  const actualGroups=useMemo(()=>actualEpisodes(actualDay?.blocks??[]),[actualDay]);
  const syncPanelScroll=(source:"plan"|"actual")=>(event:UIEvent<HTMLDivElement|HTMLElement>)=>{
    if(syncingScroll.current)return;const target=source==="plan"?actualPanelRef.current:planPanelRef.current;if(!target)return;
    syncingScroll.current=true;target.scrollTop=event.currentTarget.scrollTop;requestAnimationFrame(()=>{syncingScroll.current=false;});
  };
  const updateTimelineOffset=useCallback((offset:number)=>{
    const planTop=planPanelRef.current?.querySelector(".daily-agenda")?.getBoundingClientRect().top;
    const actualTop=actualPanelRef.current?.querySelector(".daily-actual-stage")?.getBoundingClientRect().top;
    const alignedOffset=planTop===undefined||actualTop===undefined?offset:Math.max(0,offset+planTop-actualTop);
    setActualTimelineOffset(current=>Math.abs(current-alignedOffset)<1?current:alignedOffset);
  },[]);

  return (
    <section className={compact ? "planner asana planner-compact" : "planner asana"}>
      {!compact && <div className="ptabs" role="tablist" aria-label="Kiểu hiển thị kế hoạch">
        {MODES.map(([m, l]) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "ptab on" : "ptab"} onClick={() => setMode(m)}>{l}</button>
        ))}
      </div>}

      <div className={compact ? "ptools compact-tools" : "ptools"}>
        <div className="ptools-l">
          {!compact && <button className="tbtn add" onClick={() => setDrawer({ id: null })}><b>+</b> Thêm việc</button>}
          {isCal && !compact && (
            <>
              <div className="seg-btns" role="tablist" aria-label="Chế độ xem lịch">
                {([["day", "Ngày"], ["week", "Tuần"], ["month", "Tháng"]] as const).map(([v, l]) => (
                  <button key={v} role="tab" aria-selected={view === v} className={view === v ? "chipbtn on" : "chipbtn"} onClick={() => setView(v)}>{l}</button>
                ))}
              </div>
              <div className="daynav">
                <button aria-label="Kỳ trước" onClick={() => step(-1)}>‹</button>
                <button onClick={() => setAnchor(new Date())}>Hôm nay</button>
                <button aria-label="Kỳ sau" onClick={() => step(1)}>›</button>
              </div>
              <h2 className="plabel">{label}</h2>
            </>
          )}
        </div>
        <div className="ptools-r">
          {!compact && <>
            <select aria-label="Ngữ cảnh mặc định Auto Scheduler" value={schedulerContext} onChange={e=>{setSchedulerContext(e.target.value as typeof schedulerContext);setSchedulerPreview(null);}}>
              <option value="">Theo từng khung giờ</option><option value="home">Mặc định ở nhà</option><option value="outside">Mặc định ở ngoài</option>
            </select>
            <button className="tbtn add" disabled={schedulerBusy} onClick={runSchedulerPreview}>{schedulerBusy ? "Đang tính…" : "Auto Schedule Preview"}</button>
            <button className="tbtn" onClick={()=>setHorizonOpen(true)}>Xếp lịch tuần / tháng</button>
          </>}
          <span className="psum">
            {total > 0 ? <><b>{done}/{total}</b> xong · ≈ {fmtDuration(estDone * 60000)} / {fmtDuration(est * 60000)}</> : (isCal ? "Chưa có việc trong kỳ này" : "Không có việc nào khớp")}
          </span>
          <Popover label="Lọc" align="right" active={filterCount > 0} trigger={<><Icon name="filter" /> Lọc{filterCount > 0 && <span className="cnt">{filterCount}</span>}</>}>
            <div className="pf">
              <label>Chủ đề
                <select value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Lọc theo chủ đề">
                  <option value="">Mọi chủ đề</option>
                  {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <div className="pf-grp">Trạng thái
                <div className="seg-btns">
                  {(["all", ...statuses] as StatusFilter[]).map((v) => (
                    <button key={v} className={fStatus === v ? "chipbtn on" : "chipbtn"} onClick={() => setFStatus(v)}>{v === "all" ? "Tất cả" : statusLabel(v)}</button>
                  ))}
                </div>
              </div>
              {sections.length > 0 && (
                <label>Section
                  <select value={fSection} onChange={(e) => setFSection(e.target.value)} aria-label="Lọc theo section">
                    <option value="">Mọi section</option>
                    {sections.map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                </label>
              )}
              {filterCount > 0 && <button className="link" onClick={() => { setFCat(""); setFStatus("all"); setFSection(""); }}>Xóa bộ lọc</button>}
            </div>
          </Popover>
          <Popover label="Sắp xếp" align="right" active={sort !== "manual"} trigger={<><Icon name="sort" /> Sắp xếp</>}>
            <div className="pmenu" role="menu">
              {SORTS.map(([v, l]) => (
                <button key={v} role="menuitemradio" aria-checked={sort === v} className={sort === v ? "on" : ""} onClick={() => changeSort(v)}><i className="tick">{sort === v ? "✓" : ""}</i><span>{l}</span></button>
              ))}
            </div>
          </Popover>
          <Popover label="Tùy chọn" align="right" active={hideDone} trigger={<><Icon name="options" /> Tùy chọn</>}>
            <div className="pmenu">
              <label className="popchk"><input type="checkbox" checked={hideDone} onChange={(e) => changeHideDone(e.target.checked)} /> Ẩn việc đã xong</label>
            </div>
          </Popover>
          {searchOpen || q ? (
            <input className="search" autoFocus placeholder="Tìm việc…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm việc"
              onBlur={() => { if (!q) setSearchOpen(false); }} onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); setSearchOpen(false); } }} />
          ) : (
            <button className="tbtn icon" aria-label="Tìm việc" onClick={() => setSearchOpen(true)}><Icon name="search" /></button>
          )}
        </div>
      </div>

      {!compact && overdue.length > 0 && (
        <div className="overdue-banner" role="alert">
          <span><b>{overdue.length}</b> việc quá hạn (chưa xong, hạn hoặc ngày lên lịch đã qua)</span>
          <button onClick={() => run(async () => notify(await api.moveOverdue(today)))}>Chuyển tất cả sang hôm nay</button>
        </div>
      )}

      {schedulerError && <div className="overdue-banner" role="alert">{schedulerError}</div>}
      {schedulerPreview && (
        <div className="overdue-banner" style={{display:"block",margin:"12px 0",padding:16}}>
          <div style={{display:"flex",justifyContent:"space-between",gap:12,alignItems:"center",flexWrap:"wrap"}}>
            <b>Auto Schedule Preview · {schedulerPreview.day}</b>
            <div style={{display:"flex",gap:8}}><button className="tbtn" disabled={schedulerBusy||!schedulerPreview.sessions.length} onClick={applyScheduler}>{schedulerBusy?"Đang lưu…":"Apply lịch"}</button><button className="tbtn" onClick={()=>setSchedulerPreview(null)}>Đóng</button></div>
          </div>
          <div style={{display:"flex",gap:16,flexWrap:"wrap",margin:"10px 0"}}>
            <span>Khả dụng: <b>{schedulerPreview.summary.available_minutes}′</b></span>
            <span>Đã phân bổ: <b>{schedulerPreview.summary.allocated_minutes}′</b></span>
            <span>Bị chiếm bởi Routine / Event: <b>{schedulerPreview.summary.fixed_minutes}′</b></span>
            <span>Còn trống: <b>{schedulerPreview.summary.remaining_minutes}′</b></span>
            <span>Việc được xếp: <b>{schedulerPreview.summary.scheduled_tasks}</b></span>
            <span>Chưa xếp: <b>{schedulerPreview.summary.unscheduled_tasks}</b></span>
          </div>
          {schedulerPreview.warnings.map((w,i)=><p key={i} role="alert">{w}</p>)}
          <p className="hint">Sức chứa theo nhóm công việc · Proactive {schedulerPreview.capacity_by_type.proactive}′ · Preactive {schedulerPreview.capacity_by_type.preactive}′ · Reactive {schedulerPreview.capacity_by_type.reactive}′ · Active {schedulerPreview.capacity_by_type.active}′. Một khung có thể được tính cho nhiều nhóm nếu được cho phép.</p>
          {!!schedulerPreview.choices.length&&<p className="hint">Ngữ cảnh theo khung giờ · {schedulerPreview.choices.map(c=>c.start_time+"–"+c.end_time+" "+(c.context==="home"?"Ở nhà":"Ở ngoài")).join(" · ")}</p>}
          <details><summary>Khung giờ khả dụng và giới hạn</summary>
            {schedulerPreview.windows.length===0?<p>Không có khung giờ phù hợp.</p>:schedulerPreview.windows.map((w,i)=><p key={i}>{w.start_time}–{w.end_time} · {schedulerKindLabel(w.kind)} · còn {w.available_minutes}′ / giới hạn {w.capacity_minutes}′ · Cho phép {w.allowed_task_types.map(schedulerKindLabel).join(", ")||"Không có"}</p>)}
            <small>Phút khả dụng đã trừ thời gian qua, lịch cố định và giới hạn của từng khung. Sức chứa theo loại chưa xét độ dài phiên tối thiểu.</small>
          </details>
          {schedulerPreview.sessions.length===0 ? <p>Chưa có phiên phù hợp với Availability và Routine của ngày này.</p> : schedulerPreview.sessions.map((s,i)=>(
            <div key={i} style={{display:"flex",gap:12,justifyContent:"space-between",padding:"8px 0",borderTop:"1px solid var(--line,#ddd)"}}>
              <b style={{minWidth:105}}>{s.start_time}–{s.end_time}</b>
              <span style={{flex:1}}>{s.title}<small style={{display:"block",opacity:.7}}>{schedulerKindLabel(s.work_category)} · {schedulerKindLabel(s.availability_type)} · {s.tasks.map(t=>(t.section||"Chưa phân Project")+" · "+t.title+" ("+t.minutes+"′)").join(", ")}</small></span>
              <b>{s.duration_minutes}′</b>
            </div>
          ))}
          {schedulerPreview.unscheduled.length>0 && <div style={{marginTop:10,borderTop:"1px solid var(--line,#ddd)",paddingTop:8}}>
            <b>Phần chưa được xếp</b>
            {schedulerPreview.unscheduled.map(t=><p key={t.task_id} style={{margin:"6px 0"}}>{t.title}: còn {t.remaining_minutes}′ · {schedulerReasonLabel(t.reason)}</p>)}
          </div>}
          <p style={{opacity:.7,marginBottom:0}}>Đây chỉ là Preview. Chưa ghi vào Daily và chưa thay đổi Project Task.</p>
        </div>
      )}
      {isCal && view === "day" && <div className="daily-plan-actual">
        <div className="daily-plan-column" ref={planPanelRef} onScroll={syncPanelScroll("plan")}><h2>Lịch trình mong muốn</h2><RoutineCalendar key={toYmd(anchor)+":"+schedulerRefresh} day={toYmd(anchor)} tasks={projectTasks} dayTasks={dayCards} backlog={backlog} availabilityContext={schedulerContext}
          onOpenTask={h.onOpen} onToggleTask={h.onToggle} onChanged={()=>{setSchedulerPreview(null);refresh();}} onAvailabilityChoiceChanged={()=>setSchedulerPreview(null)} onTimelineOffsetChange={updateTimelineOffset} notify={notify} /></div>
        <section className="daily-actual-column" ref={actualPanelRef} onScroll={syncPanelScroll("actual")}><header><h2>Thực tế ghi nhận</h2><span>{actualGroups.length} khoảng · {actualDay?fmtDuration(actualGroups.reduce((sum,episode)=>sum+episode.active_ms,0)):"Đang tải…"}</span></header>
          <div className="daily-actual-stage" style={{paddingTop:actualTimelineOffset}}>
            {!actualDay?<p className="hint">Đang tải hoạt động…</p>:actualGroups.length===0?<p className="hint">Chưa có hoạt động nào được ghi nhận trong ngày.</p>:<div className="daily-actual-track" style={{height:24*60*1.6}}>
              <div className="daily-actual-grid" aria-hidden="true">{Array.from({length:49},(_,i)=><i key={i} className={i%2===0?"hour":"half"} style={{top:i*30*1.6}}/>)}</div>
              {actualGroups.map(group=><article className="daily-actual-block" key={group.key} style={{top:group.top,height:group.height,left:`calc(8px + (100% - 16px) * ${group.lane/group.lanes})`,width:`calc((100% - 16px) / ${group.lanes})`}}>
                <header><b>{group.project==="Giải trí"?"Giải trí":"Project: "+group.project}</b><strong>{fmtDuration(group.active_ms)}</strong></header>
                <small className="daily-actual-time">{fmtTime(group.start_ms)}–{fmtTime(group.end_ms)}</small>
                <div className="daily-actual-details">{group.blocks.slice(0,3).map((block,i)=><small key={block.ids.join("|")||i}><i style={{background:block.color}}/>{block.title||block.app_name} · {fmtDuration(block.active_ms)}</small>)}{group.blocks.length>3&&<small>+{group.blocks.length-3} hoạt động khác</small>}</div>
              </article>)}
            </div>}
          </div>
        </section>
      </div>}
      {mode === "all" && <ListView cards={shown} sections={sections} today={today} onOpen={h.onOpen} onToggle={h.onToggle} run={run} statuses={statuses} />}
      {mode === "projects" && <TimelineView cards={shown} allTasks={projectTasks} sections={sections} today={today} onOpen={h.onOpen} onToggle={h.onToggle} run={run} statuses={statuses} notify={notify} onAddTask={project=>setDrawer({id:null,project})}/>}
      
      {isCal && view === "week" && <WeekView anchor={anchor} cards={scheduled} backlog={backlog} h={h} />}
      {isCal && view === "month" && <MonthView anchor={anchor} cards={scheduled} h={h} />}

      {horizonOpen&&<HorizonScheduler day={selectedDay<today?today:selectedDay} onClose={()=>setHorizonOpen(false)}
        onApplied={()=>{setSchedulerPreview(null);setSchedulerRefresh(v=>v+1);refresh();}} notify={notify}/>}
      {drawer && (
        <TaskDrawer
          key={drawer.id ?? "new"}
          id={drawer.id}
          defaultProject={drawer.project}
          defaultDate={isCal ? (view === "day" ? toYmd(anchor) : today) : ""}
          sections={sections}
          statuses={statuses}
          onClose={() => setDrawer(null)}
          onChanged={refresh}
          notify={notify}
        />
      )}
    </section>
  );
}
