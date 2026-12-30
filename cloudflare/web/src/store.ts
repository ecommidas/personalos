/**
 * Kho dữ liệu cho trang web iPhone: kéo/đẩy bản ghi với máy chủ đồng bộ, bản sửa sau cùng thắng.
 * Định dạng bản ghi: docs/SYNC.md (cùng định dạng với ứng dụng PC). Không phụ thuộc DOM nên chạy được trong Node.
 */
import { diffDays, nextOnOrAfter, parseRule, shiftDate } from "./recur";

export type Kind = "task" | "task_item" | "category" | "goal" | "setting" | "routine_template" | "routine_occurrence" | "daily_event" | "schedule_session";
const KINDS: Kind[] = ["task", "task_item", "category", "goal", "setting", "routine_template", "routine_occurrence", "daily_event", "schedule_session"];

export type AvailabilityType = "deep_work" | "micro" | "passive" | "locked";
export type WorkCategory = "proactive" | "reactive" | "active" | "preactive";
export type AvailabilityCondition = "any" | "home" | "outside";
export interface AvailabilityTemplate {
  id: string; title: string; start_time: string; end_time: string; weekdays: number[];
  availability_type: AvailabilityType; capacity_minutes: number | null;
  allowed_task_types: WorkCategory[]; condition: AvailabilityCondition;
  enabled: boolean; active_from: string; active_until: string; sort_order: number;
}
export interface AvailabilityException {
  id: string; day: string; action: "lock" | "replace" | "add"; start_time: string; end_time: string;
  availability_type: AvailabilityType; capacity_minutes: number | null;
  allowed_task_types: WorkCategory[]; condition: AvailabilityCondition; note: string;
}
export interface AvailabilityConfig { templates: AvailabilityTemplate[]; exceptions: AvailabilityException[] }
const AVAIL_TYPES: AvailabilityType[] = ["deep_work","micro","passive","locked"];
function normalizeAvailabilityType(value:any):AvailabilityType {
  if(AVAIL_TYPES.includes(value))return value as AvailabilityType;
  if(value==="flexible"||value==="low_focus")return "micro";
  return "micro";
}
function normalizeWorkCategories(values:any,fallback:WorkCategory[]):WorkCategory[]{
  if(!Array.isArray(values))return fallback;
  const result=new Set<WorkCategory>();
  for(const value of values){
    if(["proactive","reactive","active","preactive"].includes(value))result.add(value as WorkCategory);
    else if(value==="deep_work"){result.add("proactive");result.add("preactive");}
    else if(value==="flexible")result.add("reactive");
    else if(value==="micro")result.add("active");
  }
  return [...result];
}
function defaultWorkCategories(type:AvailabilityType):WorkCategory[]{
  if(type==="deep_work")return ["proactive","preactive"];
  if(type==="passive")return ["reactive","active"];
  if(type==="locked")return [];
  return ["active"];
}
function normalizeAvailability(v: any): AvailabilityConfig {
  const templates = Array.isArray(v?.templates) ? v.templates.filter((x:any)=>x && typeof x.id==="string" && /^\d{2}:\d{2}$/.test(x.start_time) && /^\d{2}:\d{2}$/.test(x.end_time)).map((x:any)=>{
    const availability_type=normalizeAvailabilityType(x.availability_type);
    return {id:x.id,title:String(x.title??"").slice(0,100),start_time:x.start_time,end_time:x.end_time,
      weekdays:Array.isArray(x.weekdays)?x.weekdays.filter((n:any)=>Number.isInteger(n)&&n>=1&&n<=7):[1,2,3,4,5,6,7],
      availability_type,capacity_minutes:x.capacity_minutes==null?null:Math.max(0,Math.min(1440,Number(x.capacity_minutes)||0)),
      allowed_task_types:normalizeWorkCategories(x.allowed_task_types,defaultWorkCategories(availability_type)),
      condition:["any","home","outside"].includes(x.condition)?x.condition:"any",enabled:x.enabled!==false,
      active_from:String(x.active_from??""),active_until:String(x.active_until??""),sort_order:Number(x.sort_order??0)};
  }) : [];
  const exceptions = Array.isArray(v?.exceptions) ? v.exceptions.filter((x:any)=>x && /^\d{4}-\d{2}-\d{2}$/.test(x.day)).map((x:any)=>{
    const action=["lock","replace","add"].includes(x.action)?x.action:"lock";
    const availability_type=action==="lock"?"locked":normalizeAvailabilityType(x.availability_type);
    return {id:String(x.id),day:x.day,action,start_time:String(x.start_time??""),end_time:String(x.end_time??""),
      availability_type,capacity_minutes:x.capacity_minutes==null?null:Math.max(0,Math.min(1440,Number(x.capacity_minutes)||0)),
      allowed_task_types:normalizeWorkCategories(x.allowed_task_types,defaultWorkCategories(availability_type)),
      condition:["any","home","outside"].includes(x.condition)?x.condition:"any",note:String(x.note??"").slice(0,300)};
  }) : [];
  return {templates,exceptions};
}

export interface KV {
  get(k: string): string | null;
  set(k: string, v: string): void;
  remove(k: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Payload = Record<string, any>;

export interface Rec {
  kind: Kind;
  id: string;
  updated_at: number;
  deleted: number;
  device_id: string;
  payload: Payload;
}

export interface Task {
  id: string;
  title: string;
  category_id: string | null;
  est_minutes: number;
  planned_date: string;
  start_date: string;
  due_date: string;
  status: string;
  section: string;
  done: boolean;
  done_at: number | null;
  sort_order: number;
  notes: string | null;
  created_at: number;
  /** Luật lặp lại (JSON, xem recur.ts) hoặc null. */
  recur: string | null;
  series_id: string | null;
  /** "HH:MM" hoặc rỗng: giờ nhắc trên iPhone vào ngày của việc. */
  remind_time: string;
  scheduling_type: "deep_work" | "flexible" | "micro";
  priority: "high" | "medium" | "low";
  min_session_minutes: number;
  max_session_minutes: number;
  max_sessions_per_day: number;
  execution_mode: "scheduled" | "background";
  work_category: "proactive" | "reactive" | "active" | "preactive";
}
export interface Item { id: string; task_id: string; title: string; done: boolean; sort_order: number }
export interface Category { id: string; name: string; color: string | null; kind: string; sort_order: number }

export interface Goal { id: string; category_id: string; period: string; scope: string; target_minutes: number }
export type ActivityColor = "blue" | "red" | "green" | "white" | "yellow" | "";
export interface Routine {
  id: string; title: string; start_time: string; duration_minutes: number; weekdays: number[];
  category_id: string | null; project_task_id: string | null; active_from: string; active_until: string;
  enabled: boolean; color_key: ActivityColor; sort_order: number; reminder_minutes_before: number; occurrence?: RoutineOccurrence;
}
export interface RoutineOccurrence {
  id: string; routine_id: string; day: string; content_title: string; content_url: string;
  notes: string; done: boolean; color_override: ActivityColor;
}
export interface DailyEvent {
  id: string; day: string; start_time: string; end_time: string; title: string; details: string;
  project_task_id: string | null; color_key: ActivityColor; done: boolean; reminder_minutes_before: number;
}

export interface ScheduleAllocation { task_id: string; minutes: number }
export interface ScheduleSession {
  id: string; day: string; start_time: string; end_time: string; duration_minutes: number;
  source: "scheduler" | "manual"; locked: boolean; done: boolean; outcome: string; notes: string;
  followup_task_id: string | null; reminder_time:string; task_id: string | null; allocations: ScheduleAllocation[];
}

export const BUILTIN = ["todo", "doing", "done"];
export const STATUS_LABEL: Record<string, string> = { todo: "Chưa làm", doing: "Đang làm", done: "Đã xong" };
export const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;

export class AuthError extends Error {}

const key = (k: Kind, id: string) => `${k}:${id}`;
const wins = (a: { updated_at: number; device_id: string }, b: { updated_at: number; device_id: string }) =>
  a.updated_at > b.updated_at || (a.updated_at === b.updated_at && a.device_id > b.device_id);

const uuid = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === "x" ? r : (r & 3) | 8).toString(16);
      });

const CACHE_KEY = "personalos.cache.v1";
const DEVICE_KEY = "personalos.web.device";

export class Store {
  private recs = new Map<string, Rec>();
  private pending = new Set<string>();
  private cursor = 0;
  private offset = 0; // giờ máy chủ − giờ máy này (ms)
  private listeners = new Set<() => void>();
  private inflight: Promise<void> | null = null;
  private again = false;
  readonly deviceId: string;
  status: "idle" | "syncing" | "error" = "idle";
  error = "";
  lastOk = 0;

  constructor(private base: string, private password: string, private kv: KV) {
    let d = kv.get(DEVICE_KEY);
    if (!d) { d = `web-${uuid()}`; kv.set(DEVICE_KEY, d); }
    this.deviceId = d;
    this.loadCache();
  }

  // ------------------------------------------------------------ Đăng ký thay đổi giao diện
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit() { this.listeners.forEach((f) => f()); }
  private setStatus(s: Store["status"], err = "") {
    this.status = s;
    this.error = err;
    this.emit();
  }
  get pendingCount(): number { return this.pending.size; }
  now(): number { return Date.now() + this.offset; }

  // ------------------------------------------------------------ Mạng
  private async http(method: string, path: string, body?: unknown): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    let res: Response;
    try {
      res = await fetch(this.base + path, {
        method,
        headers: { authorization: `Bearer ${this.password}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error("Không kết nối được máy chủ");
    }
    if (res.status === 401) throw new AuthError("Sai mật khẩu");
    if (res.status === 429) throw new Error("Đăng nhập sai quá nhiều lần, thử lại sau 15 phút");
    if (!res.ok) throw new Error(`Máy chủ trả về lỗi ${res.status}`);
    return res.json();
  }

  /** Gọi một API của máy chủ (đã kèm mật khẩu); dùng cho cài đặt nhắc việc. */
  request(method: string, path: string, body?: unknown): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    return this.http(method, path, body);
  }

  /** Kiểm tra mật khẩu và đo độ lệch đồng hồ với máy chủ. */
  async login(): Promise<void> {
    const t0 = Date.now();
    const r = await this.http("GET", "/api/ping");
    const t1 = Date.now();
    if (typeof r.server_time === "number") this.offset = r.server_time - Math.round((t0 + t1) / 2);
  }

  async pull(): Promise<void> {
    this.setStatus("syncing");
    try {
      await this.login();
      for (let i = 0; i < 500; i++) {
        const r = await this.http("GET", `/api/pull?since=${this.cursor}&limit=200&exclude_device=${encodeURIComponent(this.deviceId)}`);
        for (const raw of r.records ?? []) this.merge(raw);
        this.cursor = r.rev ?? this.cursor;
        if (!r.more) break;
      }
      await this.flush();
      this.lastOk = Date.now();
      this.persist();
      this.setStatus(this.pending.size > 0 ? "error" : "idle", this.pending.size > 0 ? "Còn thay đổi chưa gửi được" : "");
    } catch (e) {
      this.setStatus("error", e instanceof Error ? e.message : String(e));
      if (e instanceof AuthError) throw e;
    }
  }

  private merge(raw: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!raw || !KINDS.includes(raw.kind) || typeof raw.id !== "string") return;
    let payload: Payload;
    try { payload = JSON.parse(raw.payload); } catch { return; }
    const rec: Rec = { kind: raw.kind, id: raw.id, updated_at: raw.updated_at, deleted: raw.deleted === 1 ? 1 : 0, device_id: raw.device_id, payload };
    const k = key(rec.kind, rec.id);
    const local = this.recs.get(k);
    if (local && !wins(rec, local)) return;
    this.recs.set(k, rec);
    this.pending.delete(k);
  }

  /** Gửi các thay đổi chưa gửi (theo lô 100). Lỗi mạng giữ lại để thử lại. Gọi nhiều lần cùng lúc sẽ dùng chung một lượt gửi. */
  flush(): Promise<void> {
    if (this.inflight) {
      this.again = true; // có thay đổi mới trong lúc đang gửi: lượt đang chạy sẽ gửi tiếp
      return this.inflight;
    }
    const run = async () => {
      do {
        this.again = false;
        const keys = [...this.pending];
        for (let i = 0; i < keys.length; i += 100) {
          const chunk = keys.slice(i, i + 100).map((k) => this.recs.get(k)).filter((r): r is Rec => !!r);
          if (chunk.length === 0) continue;
          const body = {
            records: chunk.map((r) => ({
              kind: r.kind, id: r.id, updated_at: r.updated_at, deleted: r.deleted, device_id: r.device_id, payload: JSON.stringify(r.payload),
            })),
          };
          const res = await this.http("POST", "/api/push", body);
          (res.results ?? []).forEach((x: { status: string }, j: number) => {
            // Chỉ bỏ khỏi hàng chờ nếu bản vừa gửi vẫn là bản hiện tại (người dùng có thể đã sửa tiếp trong lúc gửi).
            const sent = chunk[j];
            const k = key(sent.kind, sent.id);
            const cur = this.recs.get(k);
            if ((x.status === "accepted" || x.status === "ignored" || x.status === "invalid") && cur && cur.updated_at === sent.updated_at && cur.device_id === sent.device_id) this.pending.delete(k);
          });
        }
      } while (this.again);
      this.persist();
    };
    // `.finally` chạy sau khi đã gán inflight, kể cả khi không có gì để gửi và `run` xong ngay.
    this.inflight = run().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  private save(kind: Kind, id: string, payload: Payload, deleted = 0): void {
    const k = key(kind, id);
    const prev = this.recs.get(k);
    const updated_at = Math.max(this.now(), (prev?.updated_at ?? 0) + 1);
    this.recs.set(k, { kind, id, updated_at, deleted, device_id: this.deviceId, payload });
    this.pending.add(k);
    this.persist();
    this.emit();
    this.flush().then(
      () => { if (this.pending.size === 0 && this.status !== "syncing") this.setStatus("idle"); },
      (e) => this.setStatus("error", e instanceof Error ? e.message : String(e)),
    );
  }

  // ------------------------------------------------------------ Bộ nhớ đệm trên máy
  private loadCache() {
    try {
      const c = JSON.parse(this.kv.get(CACHE_KEY) ?? "null");
      if (!c || c.base !== this.base) return;
      for (const r of c.recs as Rec[]) this.recs.set(key(r.kind, r.id), r);
      this.cursor = c.cursor ?? 0;
      for (const k of c.pending as string[]) if (this.recs.has(k)) this.pending.add(k);
      this.lastOk = c.lastOk ?? 0;
    } catch { this.recs.clear(); this.pending.clear(); this.cursor = 0; }
  }
  private persist() {
    try {
      this.kv.set(CACHE_KEY, JSON.stringify({ base: this.base, cursor: this.cursor, recs: [...this.recs.values()], pending: [...this.pending], lastOk: this.lastOk }));
    } catch { /* hết dung lượng: bỏ qua, dữ liệu vẫn có trên máy chủ */ }
  }
  logout() { this.kv.remove(CACHE_KEY); }

  // ------------------------------------------------------------ Đọc dữ liệu
  private live<T>(kind: Kind, map: (r: Rec) => T): T[] {
    const out: T[] = [];
    for (const r of this.recs.values()) if (r.kind === kind && r.deleted === 0) out.push(map(r));
    return out;
  }

  tasks(): Task[] {
    return this.live("task", (r) => taskOf(r)).sort((a, b) => a.section.localeCompare(b.section, "vi") || a.sort_order - b.sort_order || a.created_at - b.created_at);
  }
  task(id: string): Task | undefined {
    const r = this.recs.get(key("task", id));
    return r && r.deleted === 0 ? taskOf(r) : undefined;
  }
  items(taskId: string): Item[] {
    return this.live("task_item", (r) => ({
      id: r.id, task_id: String(r.payload.task_id ?? ""), title: String(r.payload.title ?? ""), done: r.payload.done === 1 || r.payload.done === true, sort_order: Number(r.payload.sort_order ?? 0),
    })).filter((i) => i.task_id === taskId).sort((a, b) => a.sort_order - b.sort_order);
  }
  itemCounts(): Map<string, { total: number; done: number }> {
    const m = new Map<string, { total: number; done: number }>();
    for (const r of this.recs.values()) {
      if (r.kind !== "task_item" || r.deleted) continue;
      const t = String(r.payload.task_id ?? "");
      const c = m.get(t) ?? { total: 0, done: 0 };
      c.total++;
      if (r.payload.done === 1 || r.payload.done === true) c.done++;
      m.set(t, c);
    }
    return m;
  }
  categories(): Category[] {
    return this.live("category", (r) => ({
      id: r.id, name: String(r.payload.name ?? ""), color: (r.payload.color as string | null) ?? null, kind: String(r.payload.kind ?? "neutral"), sort_order: Number(r.payload.sort_order ?? 0),
    })).sort((a, b) => a.sort_order - b.sort_order);
  }
  /** Mục tiêu thời gian theo chủ đề (hiện dùng mục tiêu theo ngày cho Windows). */
  goals(): Goal[] {
    return this.live("goal", (r) => ({
      id: r.id, category_id: String(r.payload.category_id ?? ""), period: String(r.payload.period ?? ""),
      scope: String(r.payload.scope ?? "windows"), target_minutes: Number(r.payload.target_minutes ?? 0),
    }));
  }
  sections(): string[] {
    const row=this.recs.get(key("setting","project_sections.v1"));
    let configured:string[]=[];
    try { const value=JSON.parse(String(row?.payload.value??"[]")); if(Array.isArray(value))configured=value.filter((x):x is string=>typeof x==="string"&&x.trim()!==""); } catch { /* dữ liệu task vẫn là nguồn dự phòng */ }
    return [...new Set([...configured,...Object.keys(this.projectRanks()),...this.tasks().map(t=>t.section).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "vi"));
  }
  rankedSections(): string[] {
    const ranks=this.projectRanks();
    return this.sections().sort((a,b)=>(ranks[a]??5)-(ranks[b]??5)||a.localeCompare(b,"vi"));
  }
  projectRanks(): Record<string, number> {
    const row=this.recs.get(key("setting","project_ranks.v1"));
    try { const value=JSON.parse(String(row?.payload.value??"{}")); return value&&typeof value==="object"?value as Record<string,number>:{}; } catch { return {}; }
  }
  colorPalette(): unknown {
    const row=this.recs.get(key("setting","color_palette.v1"));
    try { return row && !row.deleted ? JSON.parse(String(row.payload.value)) : null; } catch { return null; }
  }
  saveColorPalette(value: unknown): void {
    this.save("setting","color_palette.v1",{key:"color_palette.v1",value:JSON.stringify(value),created_at:this.now()});
  }
  setProjectRank(project:string,rank:number):void {
    if(!project.trim())return;
    const ranks={...this.projectRanks(),[project]:Math.max(1,Math.min(10,Math.round(rank)))};
    this.save("setting","project_ranks.v1",{key:"project_ranks.v1",value:JSON.stringify(ranks),created_at:this.now()});
  }
  reorderProjectTask(taskId:string,targetId:string):void {
    const dragged=this.task(taskId),target=this.task(targetId);
    if(!dragged||!target||dragged.id===target.id||dragged.section!==target.section)return;
    const list=this.tasks().filter(t=>t.section===dragged.section);
    const from=list.findIndex(t=>t.id===taskId),to=list.findIndex(t=>t.id===targetId);
    if(from<0||to<0)return;
    const [moved]=list.splice(from,1);list.splice(to,0,moved);
    list.forEach((t,index)=>{if(t.sort_order!==(index+1)*10)this.updateTask(t.id,{sort_order:(index+1)*10});});
  }
  moveProjectTask(taskId:string,delta:-1|1):void {
    const task=this.task(taskId);if(!task)return;
    const list=this.tasks().filter(t=>t.section===task.section);
    const from=list.findIndex(t=>t.id===taskId),to=from+delta;
    if(from<0||to<0||to>=list.length)return;
    [list[from],list[to]]=[list[to],list[from]];
    list.forEach((t,index)=>{if(t.sort_order!==(index+1)*10)this.updateTask(t.id,{sort_order:(index+1)*10});});
  }
  /** Thứ tự cột: Chưa làm, Đang làm, các cột tự thêm (từ cấu hình hoặc đang có việc), Đã xong. */
  statuses(): string[] {
    let custom: string[] = [];
    const s = this.recs.get(key("setting", "board_columns"));
    if (s && s.deleted === 0) {
      try { const v = JSON.parse(String(s.payload.value ?? "[]")); if (Array.isArray(v)) custom = v.filter((x) => typeof x === "string" && !BUILTIN.includes(x)); } catch { /* bỏ qua */ }
    }
    for (const t of this.tasks()) if (!BUILTIN.includes(t.status) && !custom.includes(t.status)) custom.push(t.status);
    return ["todo", "doing", ...custom, "done"];
  }

  routinesForDay(day: string): Routine[] {
    const weekday = ((new Date(day + "T00:00:00").getDay() + 6) % 7) + 1;
    const templates = this.live("routine_template", (r): Routine => ({
      id:r.id, title:String(r.payload.title??""), start_time:String(r.payload.start_time??"07:00"),
      duration_minutes:Number(r.payload.duration_minutes??30),
      weekdays:(()=>{try{return JSON.parse(String(r.payload.weekdays??"[]")) as number[]}catch{return []}})(),
      category_id:(r.payload.category_id as string|null)??null, project_task_id:(r.payload.project_task_id as string|null)??null,
      active_from:String(r.payload.active_from??""), active_until:String(r.payload.active_until??""),
      enabled:r.payload.enabled===1||r.payload.enabled===true, color_key:(r.payload.color_key as ActivityColor)??"blue",
      sort_order:Number(r.payload.sort_order??0), reminder_minutes_before:Number(r.payload.reminder_minutes_before??0),
    })).filter(r=>r.enabled && (!r.active_from||r.active_from<=day) && (!r.active_until||r.active_until>=day) && r.weekdays.includes(weekday));
    const occurrences = new Map<string,RoutineOccurrence>(this.live("routine_occurrence",(r):RoutineOccurrence=>({
      id:r.id,routine_id:String(r.payload.routine_id??""),day:String(r.payload.day??""),
      content_title:String(r.payload.content_title??""),content_url:String(r.payload.content_url??""),
      notes:String(r.payload.notes??""),done:r.payload.done===1||r.payload.done===true,
      color_override:(r.payload.color_override as ActivityColor)??"",
    })).filter(o=>o.day===day).map(o=>[o.routine_id,o] as const));
    return templates.map(r=>({...r,occurrence:occurrences.get(r.id)})).sort((a,b)=>a.start_time.localeCompare(b.start_time)||a.sort_order-b.sort_order);
  }
  dailyEventsForDay(day: string): DailyEvent[] {
    return this.live("daily_event",(r):DailyEvent=>({
      id:r.id,day:String(r.payload.day??""),start_time:String(r.payload.start_time??""),
      end_time:String(r.payload.end_time??""),title:String(r.payload.title??""),details:String(r.payload.details??""),
      project_task_id:(r.payload.project_task_id as string|null)??null,color_key:(r.payload.color_key as ActivityColor)??"",
      done:r.payload.done===1||r.payload.done===true,reminder_minutes_before:Number(r.payload.reminder_minutes_before??0),
    })).filter(e=>e.day===day).sort((a,b)=>a.start_time.localeCompare(b.start_time));
  }
  scheduleSessionsForDay(day:string):ScheduleSession[] {
    return this.live("schedule_session",(r):ScheduleSession=>({
      id:r.id,day:String(r.payload.day??""),start_time:String(r.payload.start_time??""),end_time:String(r.payload.end_time??""),
      duration_minutes:Number(r.payload.duration_minutes??0),source:r.payload.source==="scheduler"?"scheduler":"manual",
      locked:r.payload.locked===1||r.payload.locked===true,done:r.payload.done===1||r.payload.done===true,
      outcome:String(r.payload.outcome??""),notes:String(r.payload.notes??""),followup_task_id:(r.payload.followup_task_id as string|null)??null,reminder_time:String(r.payload.reminder_time??""),
      task_id:(r.payload.task_id as string|null)??null,
      allocations:Array.isArray(r.payload.allocations)?r.payload.allocations.filter((a:any)=>a&&typeof a.task_id==="string").map((a:any)=>({task_id:String(a.task_id),minutes:Number(a.minutes??0)})):[],
    })).filter(s=>s.day===day).sort((a,b)=>a.start_time.localeCompare(b.start_time));
  }
  setScheduleSessionLocked(id:string,locked:boolean):void {
    const r=this.recs.get(key("schedule_session",id)); if(!r||r.deleted)return;
    this.save("schedule_session",id,{...r.payload,locked:locked?1:0});
  }
  setScheduleSessionDone(id:string,done:boolean):void {
    const r=this.recs.get(key("schedule_session",id));if(!r||r.deleted)return;
    this.save("schedule_session",id,{...r.payload,done:done?1:0,locked:done?1:r.payload.locked});
    if(done){
      const day=String(r.payload.day??"");
      const todaySessions=this.scheduleSessionsForDay(day);
      const session=todaySessions.find(s=>s.id===id);
      for(const taskId of session?.allocations.map(a=>a.task_id)??[]){
        const task=this.task(taskId);
        const hasOpenToday=todaySessions.some(s=>!s.done&&s.allocations.some(a=>a.task_id===taskId));
        if(hasOpenToday)continue;
        if(task?.recur){
          const hasLaterSession=this.live("schedule_session",s=>({day:String(s.payload.day??""),allocations:Array.isArray(s.payload.allocations)?s.payload.allocations:[]}))
            .some(s=>s.day>day&&s.allocations.some((a:any)=>String(a.task_id)===taskId));
          if(hasLaterSession)continue;
        }
        this.updateTask(taskId,{status:"done"});
      }
    }
  }
  updateScheduleSessionNotes(id:string,outcome:string,notes:string,followupTaskId:string|null):boolean {
    const r=this.recs.get(key("schedule_session",id));if(!r||r.deleted||outcome.length>4000||notes.length>8000)return false;
    const allocations=Array.isArray(r.payload.allocations)?r.payload.allocations:[];
    const project=allocations.map((a:any)=>this.task(String(a.task_id))?.section).find(Boolean)??"";
    const next=followupTaskId?this.task(followupTaskId):undefined;
    if(followupTaskId&&(!next||!project||next.section!==project))return false;
    this.save("schedule_session",id,{...r.payload,outcome:outcome.trim(),notes:notes.trim(),followup_task_id:followupTaskId||null});return true;
  }
  createManualScheduleSession(taskId:string,day:string,start_time:string,end_time:string,reminder_time="",idOverride?:string):string|null {
    const task=this.task(taskId);if(!task||task.done||!task.section)return "Chọn task còn mở trong một Project";
    const valid=(v:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v);if(!valid(start_time)||!valid(end_time))return "Giờ không hợp lệ";
    const [sh,sm]=start_time.split(":").map(Number),[eh,em]=end_time.split(":").map(Number);const start=sh*60+sm,end=eh*60+em,duration=end-start;
    if(duration<5||duration>720)return "Thời lượng phải từ 5 đến 720 phút";
    if(day<today()||(day===today()&&start_time<=new Date().toTimeString().slice(0,5)))return "Giờ bắt đầu phải nằm trong tương lai";
    const overlaps=(a:number,b:number,c:number,d:number)=>a<d&&b>c;
    const sessions=this.scheduleSessionsForDay(day);
    if(sessions.some(s=>{const a=s.start_time.split(":").map(Number),b=s.end_time.split(":").map(Number);return overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]);}))return "Khung giờ trùng với phiên đã xếp";
    for(const r of this.routinesForDay(day)){const a=r.start_time.split(":").map(Number),b=a[0]*60+a[1]+r.duration_minutes;if(overlaps(start,end,a[0]*60+a[1],b))return "Khung giờ trùng Routine";}
    for(const e of this.dailyEventsForDay(day)){const a=e.start_time.split(":").map(Number),b=e.end_time.split(":").map(Number);if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return "Khung giờ trùng Daily Event";}
    const config=this.getAvailabilityConfig(),weekday=((new Date(day+"T00:00:00").getDay()+6)%7)+1;
    for(const t of config.templates){if(!t.enabled||t.availability_type!=="locked"||!t.weekdays.includes(weekday)||(t.active_from&&t.active_from>day)||(t.active_until&&t.active_until<day))continue;const a=t.start_time.split(":").map(Number),b=t.end_time.split(":").map(Number);if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return "Khung giờ nằm trong vùng Locked";}
    for(const e of config.exceptions){if(e.day!==day||!(e.action==="lock"||(e.action==="replace"&&e.availability_type==="locked")))continue;const a=e.start_time?e.start_time.split(":").map(Number):[0,0],b=e.end_time?e.end_time.split(":").map(Number):[24,0];if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return "Khung giờ nằm trong vùng Locked";}
    if(reminder_time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(reminder_time)&&!/^before:(5|15|60)$/.test(reminder_time))return "Giờ nhắc không hợp lệ";
    const id=idOverride??uuid(),now=this.now();this.save("schedule_session",id,{origin_device:this.deviceId,task_id:taskId,day,start_time,end_time,duration_minutes:duration,source:"manual",locked:1,done:0,outcome:"",notes:"",followup_task_id:null,reminder_time,allocations:[{task_id:taskId,minutes:duration}],created_at:now});return null;
  }
  setScheduleSessionReminder(id:string,time:string):void{const r=this.recs.get(key("schedule_session",id));if(!r||r.deleted)return;if(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)&&!/^before:(5|15|60)$/.test(time))return;this.save("schedule_session",id,{...r.payload,reminder_time:time});}
  updateScheduleSessionTime(id:string,start_time:string,end_time:string):boolean {
    const r=this.recs.get(key("schedule_session",id)); if(!r||r.deleted)return false;
    const valid=(v:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
    if(!valid(start_time)||!valid(end_time))return false;
    const [sh,sm]=start_time.split(":").map(Number),[eh,em]=end_time.split(":").map(Number);
    const start=sh*60+sm,end=eh*60+em,duration=end-start;
    if(duration<5||duration>720)return false;
    const day=String(r.payload.day??"");
    const nowDay=today(),nowTime=new Date().toTimeString().slice(0,5);
    if(day<nowDay||(day===nowDay&&(String(r.payload.start_time??"")<=nowTime||start_time<=nowTime)))return false;
    const overlaps=(a:number,b:number,c:number,d:number)=>a<d&&b>c;
    for(const other of this.scheduleSessionsForDay(day)){
      if(other.id===id)continue;
      const a=other.start_time.split(":").map(Number),b=other.end_time.split(":").map(Number);
      if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return false;
    }
    for(const routine of this.routinesForDay(day)){
      const a=routine.start_time.split(":").map(Number),b=a[0]*60+a[1]+routine.duration_minutes;
      if(overlaps(start,end,a[0]*60+a[1],b))return false;
    }
    for(const event of this.dailyEventsForDay(day)){
      const a=event.start_time.split(":").map(Number),b=event.end_time.split(":").map(Number);
      if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return false;
    }
    const config=this.getAvailabilityConfig();
    const weekday=((new Date(day+"T00:00:00").getDay()+6)%7)+1;
    for(const t of config.templates){
      if(!t.enabled||t.availability_type!=="locked"||!t.weekdays.includes(weekday)||(t.active_from&&t.active_from>day)||(t.active_until&&t.active_until<day))continue;
      const a=t.start_time.split(":").map(Number),b=t.end_time.split(":").map(Number);
      if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return false;
    }
    for(const e of config.exceptions){
      if(e.day!==day||!(e.action==="lock"||(e.action==="replace"&&e.availability_type==="locked")))continue;
      const a=e.start_time?e.start_time.split(":").map(Number):[0,0],b=e.end_time?e.end_time.split(":").map(Number):[24,0];
      if(overlaps(start,end,a[0]*60+a[1],b[0]*60+b[1]))return false;
    }
    const allocations=Array.isArray(r.payload.allocations)?r.payload.allocations:[];
    if(!allocations.length||allocations.length>duration)return false;
    const total=allocations.reduce((n:number,a:any)=>n+Math.max(0,Number(a.minutes)||0),0)||1;
    const next=allocations.map((a:any)=>({...a,minutes:Math.max(1,Math.floor(Math.max(0,Number(a.minutes)||0)*duration/total))}));
    let sum=next.reduce((n:number,a:any)=>n+a.minutes,0);
    while(sum>duration){const x=next.find((a:any)=>a.minutes>1);if(!x)return false;x.minutes--;sum--;}
    next[0].minutes+=duration-sum;
    this.save("schedule_session",id,{...r.payload,start_time,end_time,duration_minutes:duration,allocations:next,source:"manual",locked:1});
    return true;
  }
  deleteScheduleSession(id:string):void {
    const r=this.recs.get(key("schedule_session",id)); if(r&&!r.deleted)this.save("schedule_session",id,{...r.payload,source:"manual",locked:1},1);
  }

  saveDailyEvent(input: Omit<DailyEvent,"id"|"done"> & {id?:string;done?:boolean}): string {
    const id=input.id??uuid();
    this.save("daily_event",id,{origin_device:this.deviceId,day:input.day,start_time:input.start_time,end_time:input.end_time,
      title:input.title,details:input.details,project_task_id:input.project_task_id,color_key:input.color_key,done:input.done?1:0,reminder_minutes_before:input.reminder_minutes_before??0,created_at:this.now()});
    return id;
  }
  setDailyEventDone(id:string,done:boolean):void {
    const r=this.recs.get(key("daily_event",id)); if(r&&!r.deleted)this.save("daily_event",id,{...r.payload,done:done?1:0,done_at:done?this.now():null});
  }
  updateRoutineReminder(id:string,minutes:number):void {
    const r=this.recs.get(key("routine_template",id)); if(!r||r.deleted)return;
    this.save("routine_template",id,{...r.payload,reminder_minutes_before:Math.max(0,Math.min(1440,Math.round(minutes)))});
  }
  saveRoutineOccurrence(input: Omit<RoutineOccurrence,"id"> & {id?:string}):void {
    const id=input.id??`${input.routine_id}:${input.day}`;
    this.save("routine_occurrence",id,{origin_device:this.deviceId,routine_id:input.routine_id,day:input.day,
      content_title:input.content_title,content_url:input.content_url,notes:input.notes,done:input.done?1:0,
      done_at:input.done?this.now():null,created_at:this.now(),color_override:input.color_override});
  }
  deleteDailyEvent(id:string):void {
    const r=this.recs.get(key("daily_event",id)); if(r&&!r.deleted)this.save("daily_event",id,r.payload,1);
  }

  // ------------------------------------------------------------ Availability / lịch sinh hoạt
  getAvailabilityConfig(): AvailabilityConfig {
    const rec = this.recs.get(key("setting", "availability.v1"));
    const raw = rec?.payload?.value;
    if (typeof raw === "string") {
      try { return normalizeAvailability(JSON.parse(raw)); } catch { /* dùng mặc định an toàn */ }
    }
    if (raw && typeof raw === "object") return normalizeAvailability(raw);
    return { templates: [], exceptions: [] };
  }
  saveAvailabilityConfig(config: AvailabilityConfig): void {
    const clean = normalizeAvailability(config);
    this.save("setting", "availability.v1", { key: "availability.v1", value: JSON.stringify(clean), created_at: this.now() });
  }

  // ------------------------------------------------------------ Sửa dữ liệu
  createTask(p: Partial<Omit<Task, "id" | "created_at" | "done" | "done_at" | "series_id">>): string {
    const id = uuid();
    const status = p.status ?? "todo";
    const maxOrder = this.tasks().reduce((m, t) => Math.max(m, t.sort_order), 0);
    this.save("task", id, {
      origin_device: this.deviceId, title: (p.title ?? "").trim() || "Việc mới", category_id: p.category_id ?? null,
      est_minutes: p.est_minutes ?? 30, planned_date: p.planned_date ?? "", start_date: p.start_date ?? "", due_date: p.due_date ?? "",
      status, section: p.section ?? "", done: status === "done" ? 1 : 0, done_at: status === "done" ? this.now() : null,
      sort_order: p.sort_order ?? maxOrder + 10, notes: p.notes ?? null, created_at: this.now(),
      recur: p.recur || null, series_id: p.recur ? id : null, remind_time: p.remind_time ?? "",
      scheduling_type: p.scheduling_type ?? "flexible", work_category:p.work_category??"reactive", execution_mode: p.execution_mode ?? "scheduled", priority: p.priority ?? "medium", min_session_minutes: p.min_session_minutes ?? 25, max_session_minutes:p.max_session_minutes??180, max_sessions_per_day:p.max_sessions_per_day??0,
    });
    return id;
  }

  updateTask(id: string, patch: Partial<Omit<Task, "id" | "created_at" | "done" | "done_at" | "series_id">>): void {
    const r = this.recs.get(key("task", id));
    if (!r || r.deleted) return;
    const next: Payload = { ...r.payload, ...patch };
    if (typeof patch.title === "string") next.title = patch.title.trim() || r.payload.title;
    if (patch.recur !== undefined) {
      next.recur = patch.recur || null;
      if (next.recur && !next.series_id) next.series_id = id;
    }
    const wasDone = r.payload.done === 1 || r.payload.done === true;
    if (patch.status !== undefined) {
      const done = patch.status === "done";
      next.done = done ? 1 : 0;
      next.done_at = done ? (r.payload.done_at ?? this.now()) : null;
    }
    this.save("task", id, next);
    // Việc lặp lại vừa được hoàn thành: tạo lần lặp kế tiếp.
    if (patch.status === "done" && !wasDone) this.spawnNext(id);
  }

  /**
   * Tạo lần lặp kế tiếp của một việc lặp lại. Mã của việc mới suy ra từ chuỗi lặp và ngày (`series:ngày`) nên nếu PC và
   * iPhone cùng hoàn thành một lần lặp thì cả hai tạo ra đúng cùng một bản ghi (không bị nhân đôi); việc đã bị xóa không bị tạo lại.
   * Giống hệt `spawn_next` trong src-tauri/src/planner.rs.
   */
  private spawnNext(id: string): void {
    const r = this.recs.get(key("task", id));
    if (!r || r.deleted) return;
    const rule = parseRule(r.payload.recur as string | null);
    const planned = String(r.payload.planned_date ?? ""), due = String(r.payload.due_date ?? ""), start = String(r.payload.start_date ?? "");
    const anchor = due || planned || start;
    if (!rule || !anchor) return;
    const next = nextOnOrAfter(rule, anchor, today());
    if (!next) return;
    const shift = diffDays(next, anchor);
    const series = String(r.payload.series_id || id);
    const newId = `${series}:${next}`;
    if (this.recs.has(key("task", newId))) return;
    this.save("task", newId, {
      origin_device: this.deviceId, title: r.payload.title, category_id: r.payload.category_id ?? null, est_minutes: r.payload.est_minutes ?? 30,
      planned_date: shiftDate(planned, shift), start_date: shiftDate(start, shift), due_date: shiftDate(due, shift),
      status: "todo", section: r.payload.section ?? "", done: 0, done_at: null, sort_order: r.payload.sort_order ?? 0, notes: r.payload.notes ?? null,
      created_at: this.now(), recur: r.payload.recur, series_id: series, remind_time: r.payload.remind_time ?? "",
      scheduling_type: r.payload.scheduling_type ?? "flexible", work_category:r.payload.work_category??"reactive", priority: r.payload.priority ?? "medium", min_session_minutes: r.payload.min_session_minutes ?? 25, max_session_minutes:r.payload.max_session_minutes??180,max_sessions_per_day:r.payload.max_sessions_per_day??0,
    });
    this.items(id).forEach((it, i) =>
      this.save("task_item", `${newId}:${i}`, { origin_device: this.deviceId, task_id: newId, title: it.title, done: 0, sort_order: it.sort_order, created_at: this.now() }),
    );
    const plannedDay=String(this.task(newId)?.due_date||this.task(newId)?.planned_date||this.task(newId)?.start_date||"");
    const prior=[...this.recs.values()].filter(r=>{const alloc=Array.isArray(r.payload.allocations)?r.payload.allocations:[];return r.kind==="schedule_session"&&!r.deleted&&alloc.some((a:any)=>String(a.task_id)===id)&&(r.payload.done===1||r.payload.done===true);}).sort((a,b)=>String(b.payload.day??"").localeCompare(String(a.payload.day??""))||String(b.payload.end_time??"").localeCompare(String(a.payload.end_time??""))||Number(b.updated_at)-Number(a.updated_at))[0];
    if(prior&&plannedDay)this.createManualScheduleSession(newId,plannedDay,String(prior.payload.start_time??""),String(prior.payload.end_time??""),String(prior.payload.reminder_time??""),`recurring:${newId}:${String(prior.payload.start_time??"")}`);
  }

  setStatus_(id: string, status: string): void { this.updateTask(id, { status }); }
  toggleDone(id: string): void {
    const t = this.task(id);
    if (t) this.updateTask(id, { status: t.done ? "todo" : "done" });
  }
  deleteTask(id: string): void {
    const r = this.recs.get(key("task", id));
    if (r && r.deleted === 0) this.save("task", id, r.payload, 1);
  }

  addItem(taskId: string, title: string): void {
    const t = title.trim();
    if (!t) return;
    const max = this.items(taskId).reduce((m, i) => Math.max(m, i.sort_order), 0);
    this.save("task_item", uuid(), { origin_device: this.deviceId, task_id: taskId, title: t, done: 0, sort_order: max + 10, created_at: this.now() });
  }
  toggleItem(id: string): void {
    const r = this.recs.get(key("task_item", id));
    if (r && r.deleted === 0) this.save("task_item", id, { ...r.payload, done: r.payload.done === 1 || r.payload.done === true ? 0 : 1 });
  }
  deleteItem(id: string): void {
    const r = this.recs.get(key("task_item", id));
    if (r && r.deleted === 0) this.save("task_item", id, r.payload, 1);
  }
}

function taskOf(r: Rec): Task {
  const p = r.payload;
  return {
    id: r.id, title: String(p.title ?? ""), category_id: (p.category_id as string | null) ?? null, est_minutes: Number(p.est_minutes ?? 30),
    planned_date: String(p.planned_date ?? ""), start_date: String(p.start_date ?? ""), due_date: String(p.due_date ?? ""),
    status: String(p.status ?? "todo"), section: String(p.section ?? ""), done: p.done === 1 || p.done === true,
    done_at: (p.done_at as number | null) ?? null, sort_order: Number(p.sort_order ?? 0), notes: (p.notes as string | null) ?? null,
    created_at: Number(p.created_at ?? r.updated_at),
    recur: typeof p.recur === "string" && p.recur !== "" ? p.recur : null,
    series_id: (p.series_id as string | null) ?? null,
    remind_time: String(p.remind_time ?? ""),
    scheduling_type: (["deep_work", "flexible", "micro"].includes(String(p.scheduling_type)) ? p.scheduling_type : "flexible") as Task["scheduling_type"],
    work_category: (["proactive","reactive","active","preactive"].includes(String(p.work_category)) ? p.work_category : "reactive") as Task["work_category"],
    execution_mode: (["scheduled", "background"].includes(String(p.execution_mode)) ? p.execution_mode : "scheduled") as Task["execution_mode"],
    priority: (["high", "medium", "low"].includes(String(p.priority)) ? p.priority : "medium") as Task["priority"],
    min_session_minutes: Math.max(5, Math.min(180, Number(p.min_session_minutes ?? 25))),
    max_session_minutes: Math.max(5,Math.min(180,Number(p.max_session_minutes??180))),
    max_sessions_per_day: Math.max(0,Math.min(12,Number(p.max_sessions_per_day??0))),
  };
}

export const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = (): string => ymd(new Date());
/** Hạn của việc: hạn hoàn thành nếu có, nếu không thì ngày lên lịch. */
export const deadline = (t: Task): string => t.due_date || t.planned_date;
export const isOverdue = (t: Task, day = today()): boolean => !t.done && deadline(t) !== "" && deadline(t) < day;
