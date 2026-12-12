import { invoke } from "@tauri-apps/api/core";

export type Status = {
  state: "running" | "paused" | "stopped";
  idle: boolean;
  current_app: string | null;
  current_title: string | null;
  current_category: string | null;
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
  category_id: string | null;
  category_name: string;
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

export type Day = {
  day_start_ms: number;
  day_end_ms: number;
  total_ms: number;
  prev_total_ms: number;
  by_category: CatTotal[];
  top_sites: SiteTotal[];
  blocks: Block[];
};

export const api = {
  status: () => invoke<Status>("get_status"),
  day: (offset: number) => invoke<Day>("get_day", { dayOffset: offset }),
  setTracking: (action: "pause" | "resume" | "stop") => invoke<void>("set_tracking", { action }),
};
