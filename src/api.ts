import { invoke } from "@tauri-apps/api/core";

export type Status = {
  state: "running" | "paused" | "stopped";
  idle: boolean;
  current_app: string | null;
  current_title: string | null;
  current_category: string | null;
  version: string;
  current_url: string | null;
  url_ok: number;
  url_fail: number;
  started_at_ms: number;
  device_id: string;
  data_dir: string;
};

export type Block = {
  start_ms: number;
  end_ms: number;
  active_ms: number;
  app_name: string;
  title: string;
  url: string | null;
  domain: string | null;
  ids: string[];
  category_id: string | null;
  category_name: string;
  project: string | null;
  color: string;
  kind: string;
};

export type CatTotal = {
  category_id: string | null;
  name: string;
  color: string;
  kind: string;
  ms: number;
};

export type SiteTotal = { domain: string; ms: number; color: string };

export type Win = { start_ms: number; end_ms: number; ms: number };
export type Metrics = {
  total_ms: number;
  focus_ms: number;
  deep_ms: number;
  distraction_ms: number;
  switches: number;
  switches_per_hour: number | null;
  deep_sessions: Win[];
  focus_runs: { start_ms: number; end_ms: number; ms: number; deep: boolean }[];
  best_window: Win | null;
};
export type Task = { id: string; title: string; category_id: string | null; category_name: string | null; color: string | null; est_minutes: number; planned_date: string; done: boolean };
export type TaskCard = {
  id: string;
  title: string;
  category_id: string | null;
  category_name: string | null;
  color: string | null;
  est_minutes: number;
  planned_date: string | null;
  done: boolean;
  notes: string | null;
  items_total: number;
  items_done: number;
  status: TaskStatus;
  section: string;
  start_date: string | null;
  due_date: string | null;
  sort_order: number;
  /** Luật lặp lại (JSON, xem recur.rs) hoặc null. */
  recur: string | null;
  /** "HH:MM" hoặc rỗng: giờ nhắc trên iPhone vào ngày của việc. */
  remind_time: string;
  scheduling_type: "deep_work" | "flexible" | "micro";
  priority: "high" | "medium" | "low";
  min_session_minutes: number;
  max_session_minutes: number;
  max_sessions_per_day: number;
  completed_minutes: number;
  execution_mode: "scheduled" | "background";
  work_category: "proactive" | "reactive" | "active" | "preactive";
};
export type ProjectPeriodSummary = {project:string;completed_minutes:number;tasks_completed:number};
export type ProjectMilestone = {id:string;project:string;title:string;due_date:string;done:boolean};
export type WorkCategory = "proactive" | "reactive" | "active" | "preactive";
/** "todo" | "doing" | "done", hoặc tên cột tự đặt trên Bảng. */
export type SyncStatus = {
  enabled: boolean;
  url: string;
  has_password: boolean;
  last_ok_ms: number | null;
  last_error: string | null;
  pending: number;
  syncing: boolean;
  paused: boolean;
};
export type SyncSummary = { pushed: number; pulled: number; ignored: number; failed: number; rejected: number };
export type TaskStatus = "todo" | "doing" | "done" | (string & {});
export type TaskQuery = {
  statuses?: TaskStatus[];
  category_id?: string | null;
  section?: string | null;
  search?: string;
  from?: string;
  to?: string;
  include_undated?: boolean;
  sort?: "manual" | "due" | "created";
  limit?: number;
};
export type ActivityColor = "blue" | "red" | "green" | "white" | "yellow" | "";
export type DailyEvent = {
  id: string; day: string; start_time: string; end_time: string; title: string; details: string;
  project_task_id: string | null; color_key: ActivityColor; done: boolean;
};
export type DailyEventInput = {
  id?: string;
  day: string; start_time: string; end_time: string; title: string; details?: string;
  project_task_id?: string | null; color_key?: ActivityColor; done?: boolean;
};
export type Routine = {
  id: string; title: string; start_time: string; duration_minutes: number; weekdays: number[];
  content_title: string; content_url: string; notes: string; done: boolean;
  project_task_id: string | null; color_key: ActivityColor; color_override: ActivityColor;
};
export type RoutineInput = {
  id?: string | null; title: string; start_time: string; duration_minutes: number;
  weekdays: number[]; category_id: string | null; project_task_id: string | null; color_key?: ActivityColor;
  active_from?: string; active_until?: string; enabled?: boolean;
};
export type TaskItem = { id: string; title: string; done: boolean };
export type TaskDetail = { card: TaskCard; items: TaskItem[] };
export type AppliedSchedule = { run_id:string; day:string; sessions_created:number; task_links_created:number; preserved_sessions:number };
export type ScheduleSession = { id:string; task_id:string|null; title:string; day:string; start_time:string; end_time:string; duration_minutes:number; source:string; locked:boolean; done:boolean; outcome:string; notes:string; followup_task_id:string|null; reminder_time:string; repeat_time:boolean; tasks:{task_id:string;title:string;minutes:number;section:string}[] };
export type HorizonPreview = { day:string; days:number; context:"home"|"outside"|null; previews:SchedulerPreview[]; remaining:SchedulerPreview["unscheduled"] };
export type SchedulerPreview = {
  day: string; context: "home" | "outside" | null;
  choices: {start_time:string;end_time:string;context:"home"|"outside"}[];
  windows: {start_time:string;end_time:string;kind:string;available_minutes:number;capacity_minutes:number;allowed_task_types:string[]}[];
  capacity_by_type: {proactive:number;preactive:number;reactive:number;active:number};
  sessions: { start_time: string; end_time: string; duration_minutes: number; availability_type: string; work_category: WorkCategory; title: string; tasks: { task_id: string; title: string; minutes: number; section:string }[] }[];
  unscheduled: { task_id: string; title: string; requested_minutes: number; scheduled_minutes: number; remaining_minutes: number; reason: string }[];
  warnings: string[];
  summary: { available_minutes: number; allocated_minutes: number; remaining_minutes: number; fixed_minutes: number; scheduled_tasks: number; unscheduled_tasks: number };
};
export type PlanRow = { category_id: string | null; name: string; color: string; planned_ms: number; actual_ms: number };
export type GoalRow = { scope: string; id: string; category_id: string; project_name: string; name: string; color: string; kind: string; period: "day" | "week"; target_ms: number; actual_ms: number; limit: boolean };
export type ReportDay = {
  date: string;
  day_start_ms: number;
  total_ms: number;
  focus_ms: number;
  deep_ms: number;
  distraction_ms: number;
  switches: number;
  switches_per_hour: number | null;
  goal_percent: number | null;
  planned_ms: number;
  tasks_done: number;
  tasks_total: number;
  by_category: CatTotal[];
};

export type IosAppIn = { name: string; minutes: number };
export type IosApp = { name: string; ms: number; category_id: string | null; category_name: string; color: string; kind: string };
export type IosDay = {
  date: string;
  has_data: boolean;
  total_ms: number;
  apps_ms: number;
  unknown_ms: number;
  distraction_ms: number;
  prev_has_data: boolean;
  prev_total_ms: number;
  by_category: CatTotal[];
  apps: IosApp[];
  goals: GoalRow[];
  goal_percent: number | null;
};
export type IosSaved = { day: string; has_data: boolean; total_minutes: number; apps: IosAppIn[] };
export type IosReportDay = {
  date: string;
  has_data: boolean;
  total_ms: number;
  apps_ms: number;
  unknown_ms: number;
  distraction_ms: number;
  top_app: string | null;
  top_app_ms: number;
  by_category: CatTotal[];
};
export type ScreenRead = { day: string | null; total_minutes: number | null; apps: IosAppIn[] };
export type ImageIn = { mime: string; data: string };
export type Device = "windows" | "ios";

export type Day = {
  day_start_ms: number;
  day_end_ms: number;
  total_ms: number;
  prev_total_ms: number;
  by_category: CatTotal[];
  activity_breakdown: {project:string|null;category_id:string|null;category_name:string;color:string;ms:number}[];
  top_sites: SiteTotal[];
  blocks: Block[];
  date: string;
  metrics: Metrics;
  prev_metrics: Metrics;
  tasks: Task[];
  planned_ms: number;
  plan_vs_actual: PlanRow[];
  goals: GoalRow[];
  goal_percent: number | null;
};

export type Rule = {
  id: string;
  name: string;
  priority: number;
  field: string;
  mtype: string;
  pattern: string;
  field2: string | null;
  mtype2: string | null;
  pattern2: string | null;
  category_id: string;
  category_name: string;
  category_color: string;
  category_kind: string;
  project_name: string | null;
  source: string;
  enabled: boolean;
};

export type RuleInput = {
  id?: string | null;
  name?: string | null;
  priority: number;
  field: string;
  mtype: string;
  pattern: string;
  field2?: string | null;
  mtype2?: string | null;
  pattern2?: string | null;
  category_id: string;
  project_name?: string | null;
  enabled?: boolean;
};

export type Category = { id: string; name: string; color: string; kind: string; sort_order: number; rule_count: number };
export type CategoryInput = { id?: string | null; name: string; color: string; kind: string; sort_order?: number | null };
export type TestResult = { matches: number; total_ms: number; samples: { app: string; title: string; url: string | null }[] };
export type AiSuggestion = { category_id: string; category_name: string; color: string; confidence: number };
export type AiItem = { key: string; kind: string; app: string; domain: string | null; titles: string[]; ms: number };
export type AiPreview = { enabled: boolean; configured: boolean; endpoint: string; model: string; items: AiItem[]; requests_needed: number; used_today: number; daily_limit: number; system: string; user: string };
export type AiRun = { asked: number; suggested: number; unsure: number; requests: number; message: string };
export type Unclassified = { suggestion: AiSuggestion | null; kind: "domain" | "app"; key: string; app: string; ms: number; count: number; sample_title: string; sample_url: string | null };
export type Scope = "row" | "url" | "domain" | "app_title" | "app";
export type Feedback = { ids: string[]; app: string; title: string; url: string | null; category_id: string; scope: Scope; old_category_id: string | null };
export type FeedbackItem = { ids: string[]; app: string; url: string | null; old_category_id: string | null };
export type MultiFeedback = { items: FeedbackItem[]; category_id: string; scope: "row" | "url" | "domain" | "app" };
export type BulkInput = { ids: string[]; category_id?: string | null; project_name?: string | null; priority?: number | null; enabled?: boolean | null; delete?: boolean | null };
export type Settings = {
  idle_timeout_secs: number;
  heartbeat_secs: number;
  ignore_apps: string[];
  merge_gap_secs: number;
  url_mode: string;
  browser_apps: string[];
  url_refresh_secs: number;
  ai_enabled: boolean;
  ai_base_url: string;
  ai_api_key: string;
  ai_model: string;
  ai_daily_limit: number;
  ai_auto_run: boolean;
  focus_window_min_minutes: number;
  deep_work_min_minutes: number;
  deep_work_tolerance_secs: number;
  deep_work_gap_secs: number;
  switch_gap_secs: number;
  switch_noise_secs: number;
};

export const FIELD_LABEL: Record<string, string> = { app: "Ứng dụng", title: "Tiêu đề", domain: "Tên miền", url: "URL" };
export const TYPE_LABEL: Record<string, string> = { contains: "chứa", equals: "bằng", starts_with: "bắt đầu bằng", regex: "regex" };
export const KIND_LABEL: Record<string, string> = { valuable: "Có giá trị", neutral: "Trung tính", distracting: "Xao nhãng" };

export const api = {
  status: () => invoke<Status>("get_status"),
  day: (offset: number) => invoke<Day>("get_day", { dayOffset: offset }),
  setTracking: (action: "pause" | "resume" | "stop") => invoke<void>("set_tracking", { action }),
  rules: () => invoke<Rule[]>("list_rules"),
  saveRule: (rule: RuleInput) => invoke<string>("save_rule", { rule }),
  deleteRule: (id: string) => invoke<void>("delete_rule", { id }),
  setRuleEnabled: (id: string, enabled: boolean) => invoke<void>("set_rule_enabled", { id, enabled }),
  bulkRules: (bulk: BulkInput) => invoke<string>("bulk_update_rules", { bulk }),
  mergeRules: (ids: string[], categoryId: string | null) => invoke<string>("merge_rules", { ids, categoryId }),
  testRule: (rule: RuleInput, days: number) => invoke<TestResult>("test_rule", { rule, days }),
  exportRules: () => invoke<string>("export_rules"),
  importRules: (json: string) => invoke<string>("import_rules", { json }),
  categories: () => invoke<Category[]>("list_categories"),
  saveCategory: (category: CategoryInput) => invoke<string>("save_category", { category }),
  deleteCategory: (id: string, reassignTo: string | null) => invoke<void>("delete_category", { id, reassignTo }),
  feedback: (feedback: Feedback) => invoke<string>("apply_feedback", { feedback }),
  feedbackMulti: (feedback: MultiFeedback) => invoke<string>("apply_feedback_multi", { feedback }),
  unclassified: (days: number) => invoke<Unclassified[]>("get_unclassified", { days }),
  iosDay: (offset: number) => invoke<IosDay>("get_ios_day", { dayOffset: offset }),
  iosSaved: (day: string) => invoke<IosSaved>("get_ios_saved", { day }),
  saveIosDay: (input: { day: string; total_minutes: number | null; apps: IosAppIn[]; source: "manual" | "image" }) => invoke<string>("save_ios_day", { input }),
  deleteIosDay: (day: string) => invoke<void>("delete_ios_day", { day }),
  iosReport: (days: number) => invoke<IosReportDay[]>("get_ios_report", { days }),
  readScreenTime: (images: ImageIn[]) => invoke<ScreenRead>("ai_read_screentime", { images }),
  report: (days: number) => invoke<ReportDay[]>("get_report", { days }),
  projectPeriodSummary: (from:string,to:string) => invoke<ProjectPeriodSummary[]>("get_project_period_summary",{from,to}),
  projectMilestones: () => invoke<ProjectMilestone[]>("get_project_milestones"),
  projectRanks: () => invoke<Record<string, number>>("get_project_ranks"),
  setProjectRank: (project:string, rank:number) => invoke<void>("set_project_rank", {project,rank}),
  saveProjectMilestone: (input:{id?:string|null;project:string;title:string;due_date:string;done:boolean}) => invoke<string>("save_project_milestone",{input}),
  deleteProjectMilestone: (id:string) => invoke<void>("delete_project_milestone",{id}),
  saveTask: (task: { id?: string | null; title: string; category_id: string | null; est_minutes: number; planned_date: string; notes?: string | null; status?: TaskStatus; section?: string; start_date?: string; due_date?: string; recur?: string; remind_time?: string; scheduling_type?: "deep_work" | "flexible" | "micro"; priority?: "high" | "medium" | "low"; min_session_minutes?: number; max_session_minutes?: number; max_sessions_per_day?: number; execution_mode?: "scheduled" | "background"; work_category?:WorkCategory }) => invoke<string>("save_task", { task }),
  dailyEventsForDay: (day: string) => invoke<DailyEvent[]>("get_daily_events", { day }),
  importDailyEvents: (events: DailyEventInput[]) => invoke<number>("import_daily_events", { events }),
  syncAvailabilityDaily: (day:string, events:DailyEventInput[]) => invoke<number>("sync_availability_daily", {day,events}),
  setDailyEventDone: (id: string, done: boolean) => invoke<void>("set_daily_event_done", { id, done }),
  deleteDailyEvent: (id: string) => invoke<void>("delete_daily_event", { id }),
  routinesForDay: (day: string) => invoke<Routine[]>("get_routines_for_day", { day }),
  saveRoutine: (routine: RoutineInput) => invoke<string>("save_routine", { routine }),
  saveRoutineOccurrence: (occurrence: { routine_id: string; day: string; content_title: string; content_url?: string; notes?: string; done?: boolean; color_override?: ActivityColor }) => invoke<void>("save_routine_occurrence", { occurrence }),
  deleteRoutine: (id: string) => invoke<void>("delete_routine", { id }),
  taskRange: (from: string, to: string, backlog: boolean) => invoke<TaskCard[]>("get_task_range", { from, to, backlog }),
  queryTasks: (query: TaskQuery) => invoke<TaskCard[]>("query_tasks", { query }),
  setTaskStatus: (id: string, status: TaskStatus) => invoke<void>("set_task_status", { id, status }),
  setTaskDates: (id: string, start: string | null, due: string | null) => invoke<void>("set_task_dates", { id, start, due }),
  setTaskSection: (id: string, section: string) => invoke<void>("set_task_section", { id, section }),
  reorderTasks: (ids: string[], status?: TaskStatus, section?: string) => invoke<void>("reorder_tasks", { ids, status: status ?? null, section: section ?? null }),
  syncStatus: () => invoke<SyncStatus>("get_sync_status"),
  saveSyncConfig: (url: string, password: string | null, enabled: boolean) => invoke<void>("save_sync_config", { url, password, enabled }),
  syncNow: () => invoke<SyncSummary>("sync_now"),
  previewHorizon: (day:string, days:number, context:"home"|"outside"|null) => invoke<HorizonPreview>("preview_schedule_horizon",{input:{day,days,context}}),
  applyHorizon: (day:string, days:number, context:"home"|"outside"|null) => invoke<AppliedSchedule>("apply_schedule_horizon",{input:{day,days,context}}),
  previewAutoSchedule: (day: string, context: "home" | "outside" | null, choices:SchedulerPreview["choices"]=[]) => invoke<SchedulerPreview>("preview_auto_schedule", { input: { day, context, choices } }),
  applyAutoSchedule: (day:string, context:"home"|"outside"|null, choices:SchedulerPreview["choices"]=[]) => invoke<AppliedSchedule>("apply_auto_schedule",{input:{day,context,choices}}),
  scheduleSessions: (day:string) => invoke<ScheduleSession[]>("get_schedule_sessions",{day}),
  setScheduleSessionDone: (id:string,done:boolean) => invoke<void>("set_schedule_session_done",{id,done}),
  setScheduleSessionReminder: (id:string,time:string) => invoke<void>("set_schedule_session_reminder",{id,time}),
  createManualScheduleSession: (taskId:string,day:string,startTime:string,endTime:string,repeatTime:boolean) => invoke<string>("create_manual_schedule_session",{taskId,day,startTime,endTime,repeatTime}),
  setScheduleSessionRepeatTime: (id:string,repeat:boolean) => invoke<void>("set_schedule_session_repeat_time",{id,repeat}),
  updateScheduleSessionNotes: (id:string,outcome:string,notes:string,followupTaskId:string|null) => invoke<void>("update_schedule_session_notes",{id,outcome,notes,followupTaskId}),
  setScheduleSessionLocked: (id:string,locked:boolean) => invoke<void>("set_schedule_session_locked",{id,locked}),
  updateScheduleSessionTime: (id:string,startTime:string,endTime:string) => invoke<void>("update_schedule_session_time",{id,startTime,endTime}),
  deleteScheduleSession: (id:string) => invoke<void>("delete_schedule_session",{id}),
  availabilityConfig: () => invoke<string>("get_availability_config"),
  saveAvailabilityConfig: (configJson: string) => invoke<void>("save_availability_config", { configJson }),
  boardColumns: () => invoke<string[]>("get_board_columns"),
  setBoardColumns: (cols: string[]) => invoke<void>("set_board_columns", { cols }),
  backupDatabase: () => invoke<string>("backup_database"),
  taskSections: () => invoke<string[]>("get_task_sections"),
  manageProjects: (action:"create"|"rename"|"delete"|"set_topic",names:string[],newName:string|null=null,topic:string|null=null) => invoke<void>("manage_projects",{action,names,newName,topic}),
  projectTopics: () => invoke<Record<string,string>>("get_project_topics"),
  overdueTasks: () => invoke<TaskCard[]>("get_overdue_tasks"),
  taskDetail: (id: string) => invoke<TaskDetail>("get_task_detail", { id }),
  moveTask: (id: string, date: string | null) => invoke<void>("move_task", { id, date }),
  moveOverdue: (to: string) => invoke<string>("move_overdue_tasks", { to }),
  addItem: (taskId: string, title: string) => invoke<string>("add_task_item", { taskId, title }),
  setItemDone: (id: string, done: boolean) => invoke<void>("set_task_item_done", { id, done }),
  deleteItem: (id: string) => invoke<void>("delete_task_item", { id }),
  setTaskDone: (id: string, done: boolean) => invoke<void>("set_task_done", { id, done }),
  deleteTask: (id: string) => invoke<void>("delete_task", { id }),
  carryOver: (toOffset: number) => invoke<string>("carry_over_tasks", { toOffset }),
  goals: (scope: Device) => invoke<GoalRow[]>("get_goals", { scope }),
  setGoal: (goal: { category_id: string; period: "day" | "week"; target_minutes: number; scope?: Device }) => invoke<string>("set_goal", { goal }),
  aiPreview: (days: number) => invoke<AiPreview>("ai_preview", { days }),
  aiClassify: (days: number) => invoke<AiRun>("ai_classify", { days }),
  diagnoseUrls: () => invoke<string>("diagnose_urls"),
  aiTest: () => invoke<string>("ai_test"),
  aiAccept: (items: { key: string; category_id: string; project_name?: string | null }[]) => invoke<string>("ai_accept", { items }),
  aiReject: (keys: string[]) => invoke<string>("ai_reject", { keys }),
  settings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
};

export const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
