//! Tổng hợp dữ liệu theo ngày: tổng thời gian, phân bổ theo nhóm, và các khối
//! hoạt động đã gộp (dùng cho thanh hoạt động và Dòng thời gian).
use crate::{
    agent::{lock_db, Shared},
    classifier::{load_categories, Category, Classifier},
    db, metrics, planner, settings::Settings, urlutil,
};
use chrono::{Datelike, Duration, Local, NaiveTime};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashMap;

const UNCAT_NAME: &str = "Chưa phân loại";
const UNCAT_COLOR: &str = "#9aa7a3";

#[derive(Serialize, Clone)]
pub struct CatTotal {
    pub category_id: Option<String>,
    pub name: String,
    pub color: String,
    pub kind: String,
    pub ms: i64,
}

#[derive(Serialize, Clone)]
pub struct Block {
    pub start_ms: i64,
    pub end_ms: i64,
    pub active_ms: i64,
    pub app_name: String,
    pub title: String,
    pub url: Option<String>,
    pub domain: Option<String>,
    /// Id các đoạn thô tạo nên dòng này (dùng khi sửa phân loại tay).
    pub ids: Vec<String>,
    pub category_id: Option<String>,
    pub category_name: String,
    pub project: Option<String>,
    pub color: String,
    pub kind: String,
}

#[derive(Serialize)]
pub struct SiteTotal {
    pub domain: String,
    pub ms: i64,
    pub color: String,
}

#[derive(Serialize)]
pub struct Day {
    pub day_start_ms: i64,
    pub day_end_ms: i64,
    pub total_ms: i64,
    pub prev_total_ms: i64,
    pub by_category: Vec<CatTotal>,
    pub activity_breakdown: Vec<ActivityTotal>,
    pub top_sites: Vec<SiteTotal>,
    pub blocks: Vec<Block>,
    /// Ngày đang xem, YYYY-MM-DD theo giờ máy.
    pub date: String,
    pub metrics: metrics::Metrics,
    pub prev_metrics: metrics::Metrics,
    pub tasks: Vec<planner::TaskDto>,
    pub planned_ms: i64,
    pub plan_vs_actual: Vec<PlanRow>,
    pub goals: Vec<planner::GoalRow>,
    pub goal_percent: Option<f64>,
}
#[derive(Serialize)]
pub struct ActivityTotal {
    pub project:Option<String>, pub category_id:Option<String>, pub category_name:String, pub color:String, pub ms:i64,
}

#[derive(Serialize)]
pub struct PlanRow {
    pub category_id: Option<String>,
    pub name: String,
    pub color: String,
    pub planned_ms: i64,
    pub actual_ms: i64,
}

#[derive(Serialize)]
pub struct ReportDay {
    pub date: String,
    pub day_start_ms: i64,
    pub total_ms: i64,
    pub focus_ms: i64,
    pub deep_ms: i64,
    pub distraction_ms: i64,
    pub switches: i64,
    pub switches_per_hour: Option<f64>,
    pub goal_percent: Option<f64>,
    pub planned_ms: i64,
    pub tasks_done: i64,
    pub tasks_total: i64,
    pub by_category: Vec<CatTotal>,
}

pub fn metric_params(s: &Settings) -> metrics::Params {
    metrics::Params {
        focus_min_ms: (s.focus_window_min_minutes.max(30) * 60_000) as i64,
        deep_min_ms: (s.deep_work_min_minutes * 60_000) as i64,
        tolerance_ms: (s.deep_work_tolerance_secs * 1000) as i64,
        gap_ms: (s.deep_work_gap_secs * 1000) as i64,
        switch_gap_ms: (s.switch_gap_secs * 1000) as i64,
        noise_ms: (s.switch_noise_secs * 1000) as i64,
    }
}

fn totals_map(segs: &[Seg]) -> HashMap<Option<String>, i64> {
    let mut m = HashMap::new();
    for s in segs {
        *m.entry(s.cat.clone()).or_insert(0) += s.end - s.start;
    }
    m
}

fn cat_totals(map: &HashMap<Option<String>, i64>, cats: &HashMap<String, Category>) -> Vec<CatTotal> {
    let mut v: Vec<CatTotal> = map
        .iter()
        .filter(|(_, ms)| **ms > 0)
        .map(|(cid, ms)| {
            let (name, color, kind) = cat_info(cid, cats);
            CatTotal { category_id: cid.clone(), name, color, kind, ms: *ms }
        })
        .collect();
    v.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.name.cmp(&b.name)));
    v
}

/// "Kế hoạch so với thực tế": thời gian ước lượng của các việc đã lên kế hoạch và thời gian thực tế, theo nhóm.
fn plan_rows(tasks: &[planner::TaskDto], actual: &HashMap<Option<String>, i64>, cats: &HashMap<String, Category>) -> Vec<PlanRow> {
    let mut planned: HashMap<Option<String>, i64> = HashMap::new();
    for t in tasks {
        *planned.entry(t.category_id.clone()).or_insert(0) += t.est_minutes * 60_000;
    }
    let mut keys: Vec<Option<String>> = planned.keys().cloned().collect();
    for k in actual.keys() {
        if !keys.contains(k) {
            keys.push(k.clone());
        }
    }
    let mut rows: Vec<PlanRow> = keys
        .into_iter()
        .map(|k| {
            let (name, color, _) = cat_info(&k, cats);
            PlanRow { planned_ms: planned.get(&k).copied().unwrap_or(0), actual_ms: actual.get(&k).copied().unwrap_or(0), category_id: k, name, color }
        })
        .filter(|r| r.planned_ms > 0 || r.actual_ms > 0)
        .collect();
    rows.sort_by(|a, b| b.planned_ms.max(b.actual_ms).cmp(&a.planned_ms.max(a.actual_ms)).then_with(|| a.name.cmp(&b.name)));
    rows.truncate(6);
    rows
}

/// Thời lượng hoạt động theo Project, chỉ tính khi quy tắc nhận diện Project và nhóm khớp nhau.
fn project_totals(segs: &[Seg], clf: &Classifier) -> HashMap<String, i64> {
    let mut totals = HashMap::new();
    for seg in segs {
        if let Some((project, topic)) = clf.project_for_activity(&seg.app, &seg.title, seg.url.as_deref()) {
            if seg.cat.as_deref() == Some(topic) {
                *totals.entry(project.to_string()).or_insert(0) += seg.end - seg.start;
            }
        }
    }
    totals
}

fn week_project_totals(conn: &Connection, clf: &Classifier, ignore: &[String], offset: i32) -> HashMap<String, i64> {
    let date = Local::now().date_naive() + Duration::days(offset as i64);
    let monday = offset - date.weekday().num_days_from_monday() as i32;
    let (from, _) = day_bounds(monday);
    let (_, to) = day_bounds(monday + 6);
    project_totals(&load_segments(conn, from, to, ignore, clf), clf)
}

pub struct Seg {
    pub id: String,
    pub app: String,
    pub title: String,
    pub url: Option<String>,
    pub start: i64,
    pub end: i64,
    pub cat: Option<String>,
    /// Nhóm do người dùng chọn tay cho riêng hoạt động này (ưu tiên cao nhất).
    pub forced: bool,
}

/// Mốc 00:00 theo giờ máy của ngày (hôm nay + offset) và của ngày kế tiếp.
pub fn day_bounds(offset: i32) -> (i64, i64) {
    let date = Local::now().date_naive() + Duration::days(offset as i64);
    let ms = |d: chrono::NaiveDate| {
        d.and_time(NaiveTime::MIN)
            .and_local_timezone(Local)
            .earliest()
            .map(|t| t.timestamp_millis())
            .unwrap_or(0)
    };
    (ms(date), ms(date + Duration::days(1)))
}

fn is_ignored(ignore: &[String], app: &str) -> bool {
    ignore.iter().any(|a| a.eq_ignore_ascii_case(app))
}

/// Đọc các đoạn thô trong khoảng thời gian (chưa phân loại), có kèm nhóm chọn tay nếu có.
pub fn load_raw(conn: &Connection, from: i64, to: i64, ignore: &[String]) -> Vec<Seg> {
    let mut out = Vec::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT l.id, l.app_name, l.window_title, l.url, l.start_ms, l.end_ms, c.category_id
         FROM activity_logs l
         LEFT JOIN activity_classifications c ON c.activity_id = l.id AND c.source = 'user'
         WHERE l.end_ms > ?1 AND l.start_ms < ?2 ORDER BY l.start_ms ASC",
    ) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([from, to], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, Option<String>>(6)?,
        ))
    }) else {
        return out;
    };
    for (id, app, title, url, s, e, forced_cat) in rows.flatten() {
        if is_ignored(ignore, &app) {
            continue;
        }
        let (start, end) = (s.max(from), e.min(to));
        if end <= start {
            continue;
        }
        let forced = forced_cat.is_some();
        out.push(Seg { id, app, title, url, start, end, cat: forced_cat, forced });
    }
    out
}

/// Đọc và phân loại: nhóm chọn tay > quy tắc.
pub fn load_segments(conn: &Connection, from: i64, to: i64, ignore: &[String], clf: &Classifier) -> Vec<Seg> {
    let mut segs = load_raw(conn, from, to, ignore);
    for s in segs.iter_mut() {
        if !s.forced {
            s.cat = clf.classify(&s.app, &s.title, s.url.as_deref());
        }
    }
    segs
}

pub fn total_ms(conn: &Connection, from: i64, to: i64, ignore: &[String]) -> i64 {
    let Ok(mut stmt) = conn.prepare(
        "SELECT app_name, start_ms, end_ms FROM activity_logs WHERE end_ms > ?1 AND start_ms < ?2",
    ) else {
        return 0;
    };
    let Ok(rows) = stmt.query_map([from, to], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
    }) else {
        return 0;
    };
    rows.flatten()
        .filter(|(app, _, _)| !is_ignored(ignore, app))
        .map(|(_, s, e)| (e.min(to) - s.max(from)).max(0))
        .sum()
}

fn title_key(t: &str) -> String {
    // Bỏ số thông báo ở đầu tiêu đề: "(3) Home / X" và "Home / X" là cùng một trang.
    let t = t.trim_start();
    if let Some(rest) = t.strip_prefix('(') {
        if let Some(i) = rest.find(')') {
            if i > 0 && rest[..i].chars().all(|c| c.is_ascii_digit()) {
                return rest[i + 1..].trim_start().to_string();
            }
        }
    }
    t.to_string()
}

struct B {
    key: String,
    start: i64,
    end: i64,
    active: i64,
    app: String,
    cat: Option<String>,
    project: Option<String>,
    titles: HashMap<String, i64>,
    url: Option<String>,
    ids: Vec<String>,
}

/// Mỗi URL là một lần ghi nhận riêng: chỉ nối các đoạn liên tiếp (cách nhau <= merge_gap)
/// của cùng ứng dụng + cùng URL + cùng nhóm. Đổi URL luôn tạo dòng mới, kể cả cùng website.
/// Cửa sổ không có URL (ứng dụng thường) được nối theo ứng dụng + tiêu đề.
pub fn build_blocks(segs: &[Seg], merge_gap_ms: i64, cats: &HashMap<String, Category>, clf: &Classifier) -> Vec<Block> {
    let mut bs: Vec<B> = Vec::new();
    for s in segs {
        let dur = s.end - s.start;
        let project = clf.project_for_activity(&s.app, &s.title, s.url.as_deref())
            .filter(|(_, topic)| s.cat.as_deref() == Some(*topic))
            .map(|(name, _)| name.to_string());
        let key = match &s.url {
            Some(u) => format!("u:{u}"),
            None => format!("t:{}", title_key(&s.title)),
        };
        let mut merged = false;
        if let Some(p) = bs.last_mut() {
            if p.app == s.app && p.cat == s.cat && p.project == project && p.key == key && s.start - p.end <= merge_gap_ms {
                p.end = p.end.max(s.end);
                p.active += dur;
                *p.titles.entry(s.title.clone()).or_insert(0) += dur;
                p.ids.push(s.id.clone());
                merged = true;
            }
        }
        if !merged {
            let mut titles = HashMap::new();
            titles.insert(s.title.clone(), dur);
            bs.push(B {
                key,
                start: s.start,
                end: s.end,
                active: dur,
                app: s.app.clone(),
                cat: s.cat.clone(),
                project,
                titles,
                url: s.url.clone(),
                ids: vec![s.id.clone()],
            });
        }
    }
    bs.into_iter()
        .map(|b| {
            let title = b
                .titles
                .iter()
                .max_by(|a, c| a.1.cmp(c.1).then_with(|| c.0.cmp(a.0)))
                .map(|(t, _)| t.clone())
                .unwrap_or_default();
            let domain = b.url.as_deref().and_then(urlutil::domain_of);
            let (name, color, kind) = cat_info(&b.cat, cats);
            Block {
                start_ms: b.start,
                end_ms: b.end,
                active_ms: b.active,
                app_name: b.app,
                title,
                url: b.url,
                domain,
                ids: b.ids,
                category_id: b.cat,
                category_name: name,
                project: b.project,
                color,
                kind,
            }
        })
        .collect()
}

fn cat_info(cat: &Option<String>, cats: &HashMap<String, Category>) -> (String, String, String) {
    match cat.as_ref().and_then(|id| cats.get(id)) {
        Some(c) => (c.name.clone(), c.color.clone(), c.kind.clone()),
        None => (UNCAT_NAME.to_string(), UNCAT_COLOR.to_string(), "neutral".to_string()),
    }
}

pub fn build_day(sh: &Shared, offset: i32) -> Day {
    let (from, to) = day_bounds(offset);
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let cat_list = load_categories(&conn);
    let cats: HashMap<String, Category> = cat_list.iter().map(|c| (c.id.clone(), c.clone())).collect();
    let ignore = &sh.settings.ignore_apps;

    let segs = load_segments(&conn, from, to, ignore, &clf);

    let mut sums: HashMap<Option<String>, i64> = HashMap::new();
    let mut total = 0;
    for s in &segs {
        let d = s.end - s.start;
        total += d;
        *sums.entry(s.cat.clone()).or_insert(0) += d;
    }
    let mut by_category: Vec<CatTotal> = sums
        .into_iter()
        .map(|(cid, ms)| {
            let (name, color, kind) = cat_info(&cid, &cats);
            CatTotal { category_id: cid, name, color, kind, ms }
        })
        .collect();
    by_category.sort_by(|a, b| b.ms.cmp(&a.ms));
    let mut activity_sums:HashMap<(Option<String>,Option<String>),i64>=HashMap::new();
    for s in &segs{
        let project=clf.project_for_activity(&s.app,&s.title,s.url.as_deref()).filter(|(_,topic)|s.cat.as_deref()==Some(*topic)).map(|(name,_)|name.to_string());
        *activity_sums.entry((project,s.cat.clone())).or_insert(0)+=s.end-s.start;
    }
    let mut activity_breakdown:Vec<ActivityTotal>=activity_sums.into_iter().map(|((project,category_id),ms)|{
        let (category_name,color,_)=cat_info(&category_id,&cats);
        ActivityTotal{project,category_id,category_name,color,ms}
    }).collect();
    activity_breakdown.sort_by(|a,b|b.ms.cmp(&a.ms).then_with(||a.category_name.cmp(&b.category_name)));

    // Website dùng nhiều nhất (theo tên miền), màu theo nhóm chiếm nhiều thời gian nhất của site đó.
    let mut sites: HashMap<String, (i64, HashMap<Option<String>, i64>)> = HashMap::new();
    for s in &segs {
        if let Some(d) = s.url.as_deref().and_then(urlutil::domain_of) {
            let e = sites.entry(d).or_insert_with(|| (0, HashMap::new()));
            let dur = s.end - s.start;
            e.0 += dur;
            *e.1.entry(s.cat.clone()).or_insert(0) += dur;
        }
    }
    let mut top_sites: Vec<SiteTotal> = sites
        .into_iter()
        .map(|(domain, (ms, by_cat))| {
            let top_cat = by_cat.into_iter().max_by_key(|(_, v)| *v).map(|(k, _)| k).unwrap_or(None);
            let (_, color, _) = cat_info(&top_cat, &cats);
            SiteTotal { domain, ms, color }
        })
        .collect();
    top_sites.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.domain.cmp(&b.domain)));
    top_sites.truncate(8);

    // So sánh với ngày trước: nếu đang xem hôm nay thì chỉ lấy tới cùng giờ trong ngày.
    let (prev_from, prev_full_end) = day_bounds(offset - 1);
    let prev_to = if offset == 0 {
        (prev_from + (db::now_ms() - from)).min(prev_full_end)
    } else {
        prev_full_end
    };
    let prev_total_ms = total_ms(&conn, prev_from, prev_to, ignore);

    let gap = (sh.settings.merge_gap_secs * 1000) as i64;
    let blocks = build_blocks(&segs, gap, &cats, &clf);
    let params = metric_params(&sh.settings);
    let metrics = metrics::compute(&blocks, from, &params);
    let prev_blocks = build_blocks(&load_segments(&conn, prev_from, prev_to, ignore, &clf), gap, &cats, &clf);
    let prev_metrics = metrics::compute(&prev_blocks, prev_from, &params);

    let date = planner::date_string(offset);
    let tasks = planner::list_tasks(&conn, &date);
    let planned_ms = tasks.iter().map(|t| t.est_minutes * 60_000).sum();
    let day_actual = project_totals(&segs, &clf);
    let week_actual = if planner::has_weekly(&conn, "windows") { week_project_totals(&conn, &clf, ignore, offset) } else { HashMap::new() };
    let day_category_actual: HashMap<Option<String>, i64> = by_category.iter().map(|c| (c.category_id.clone(), c.ms)).collect();
    let plan_vs_actual = plan_rows(&tasks, &day_category_actual, &cats);
    let goals = planner::project_goal_rows(&conn, &day_actual, &week_actual, "windows");
    let goal_percent = planner::goal_percent(&goals);

    Day {
        day_start_ms: from,
        day_end_ms: to,
        total_ms: total,
        prev_total_ms,
        by_category,
        activity_breakdown,
        top_sites,
        blocks,
        date,
        metrics,
        prev_metrics,
        tasks,
        planned_ms,
        plan_vs_actual,
        goals,
        goal_percent,
    }
}

/// Báo cáo nhiều ngày liên tiếp (kết thúc ở hôm nay), dùng cho trang Báo cáo.
pub fn build_report(sh: &Shared, days: i32) -> Vec<ReportDay> {
    let days = days.clamp(1, 90);
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let cats: HashMap<String, Category> = load_categories(&conn).into_iter().map(|c| (c.id.clone(), c)).collect();
    let ignore = &sh.settings.ignore_apps;
    let params = metric_params(&sh.settings);
    let gap = (sh.settings.merge_gap_secs * 1000) as i64;
    let mut out = Vec::new();
    for offset in (-(days - 1)..=0) {
        let (from, to) = day_bounds(offset);
        let segs = load_segments(&conn, from, to, ignore, &clf);
        let category_actual = totals_map(&segs);
        let actual = project_totals(&segs, &clf);
        let blocks = build_blocks(&segs, gap, &cats, &clf);
        let m = metrics::compute(&blocks, from, &params);
        let date = planner::date_string(offset);
        let tasks = planner::list_tasks(&conn, &date);
        let rows = planner::project_goal_rows(&conn, &actual, &HashMap::new(), "windows");
        out.push(ReportDay {
            date,
            day_start_ms: from,
            total_ms: m.total_ms,
            focus_ms: m.focus_ms,
            deep_ms: m.deep_ms,
            distraction_ms: m.distraction_ms,
            switches: m.switches,
            switches_per_hour: m.switches_per_hour,
            goal_percent: planner::goal_percent(&rows),
            planned_ms: tasks.iter().map(|t| t.est_minutes * 60_000).sum(),
            tasks_done: tasks.iter().filter(|t| t.done).count() as i64,
            tasks_total: tasks.len() as i64,
            by_category: cat_totals(&category_actual, &cats),
        });
    }
    out
}

/// Nhóm hiện tại của cửa sổ đang mở (cho thẻ "Đang làm").
pub fn current_category_name(sh: &Shared, app: &str, title: &str, url: Option<&str>) -> Option<String> {
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let id = clf.classify(app, title, url)?;
    let name=load_categories(&conn).into_iter().find(|c| c.id == id)?.name;
    Some(match clf.project_for_activity(app,title,url){Some((project,topic)) if topic==id=>format!("{project} · {name}"),_=>name})
}
