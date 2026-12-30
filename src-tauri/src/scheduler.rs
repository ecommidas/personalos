//! Deterministic, preview-only Auto Scheduler. No writes are performed here.
use crate::{agent::{lock_db, Shared}, daily_events, planner, routines};
use chrono::{Datelike, Timelike, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
pub struct PreviewInput { pub day: String, #[serde(default)] pub context: Option<String>, #[serde(default)] pub choices: Vec<SlotChoice> }
#[derive(Clone, Serialize, Deserialize)]
pub struct SlotChoice { pub start_time:String, pub end_time:String, pub context:String }
#[derive(Clone, Serialize)]
pub struct TaskAllocation { pub task_id: String, pub title: String, pub minutes: i64, pub section:String }
#[derive(Serialize)]
pub struct ProposedSession {
    pub start_time: String, pub end_time: String, pub duration_minutes: i64,
    pub availability_type: String, pub work_category: String, pub title: String,
    pub tasks: Vec<TaskAllocation>,
}
#[derive(Serialize)]
pub struct UnscheduledTask {
    pub task_id: String, pub title: String, pub requested_minutes: i64,
    pub scheduled_minutes: i64, pub remaining_minutes: i64, pub reason: String,
}
#[derive(Serialize)]
pub struct PreviewSummary {
    pub available_minutes: i64, pub allocated_minutes: i64, pub remaining_minutes: i64,
    pub fixed_minutes: i64, pub scheduled_tasks: usize, pub unscheduled_tasks: usize,
}
#[derive(Serialize)]
pub struct PreviewWindow {
    pub start_time:String, pub end_time:String, pub kind:String,
    pub available_minutes:i64, pub capacity_minutes:i64,
    pub allowed_task_types:Vec<String>,
}
#[derive(Serialize)]
pub struct TypeCapacity { pub proactive:i64, pub preactive:i64, pub reactive:i64, pub active:i64 }
#[derive(Serialize)]
pub struct PreviewResult {
    pub day: String, pub context: Option<String>, pub sessions: Vec<ProposedSession>,
    pub choices: Vec<SlotChoice>,
    pub windows: Vec<PreviewWindow>,
    pub capacity_by_type: TypeCapacity,
    pub unscheduled: Vec<UnscheduledTask>, pub warnings: Vec<String>, pub summary: PreviewSummary,
}
#[derive(Clone)]
struct Task {
    id: String, title: String, estimate: i64, work_category:String, project_rank:i64,
    min_session: i64, max_session: i64, max_per_day: i64, section:String, start_date: String, due_date: String, sort_order: i64, created_at: i64,
}
#[derive(Clone)]
struct Window { start: i64, end: i64, kind: String, allowed: Vec<String>, capacity: i64 }
#[derive(Clone)]
struct Slot { start: i64, end: i64, window: usize }

fn parse_time(s: &str) -> Option<i64> {
    // Availability windows may end at midnight of the selected day.
    if s == "24:00" { return Some(1440); }
    let mut p=s.split(':'); let h=p.next()?.parse::<i64>().ok()?; let m=p.next()?.parse::<i64>().ok()?;
    if p.next().is_some() || !(0..24).contains(&h) || !(0..60).contains(&m) { return None; }
    Some(h*60+m)
}
fn fmt_time(v:i64)->String { format!("{:02}:{:02}",v/60,v%60) }
fn s<'a>(v:&'a Value,k:&str,d:&'a str)->&'a str { v.get(k).and_then(Value::as_str).unwrap_or(d) }
fn strings(v:&Value,k:&str)->Vec<String> {
    v.get(k).and_then(Value::as_array).map(|a|a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}
fn context_matches(condition:&str,context:Option<&str>)->bool { condition=="any" || context==Some(condition) }
fn condition_applies(condition:&str,context:Option<&str>,locked:bool)->bool { context_matches(condition,context)||(context.is_none()&&locked) }
fn slot_context<'a>(start:i64,end:i64,choices:&'a [SlotChoice],fallback:Option<&'a str>)->Option<&'a str> {
    choices.iter().find(|c|matches!((parse_time(&c.start_time),parse_time(&c.end_time)),(Some(a),Some(b)) if a<=start&&end<=b))
        .map(|c|c.context.as_str()).or(fallback)
}
fn context_ranges(start:i64,end:i64,condition:&str,locked:bool,choices:&[SlotChoice],fallback:Option<&str>)->Vec<(i64,i64)> {
    if condition=="any"{return vec![(start,end)];}
    let mut points=vec![start,end];
    for c in choices {
        if let (Some(a),Some(b))=(parse_time(&c.start_time),parse_time(&c.end_time)){
            if start<a&&a<end{points.push(a);} if start<b&&b<end{points.push(b);}
        }
    }
    points.sort_unstable();points.dedup();
    points.windows(2).filter_map(|p|if condition_applies(condition,slot_context(p[0],p[1],choices,fallback),locked){Some((p[0],p[1]))}else{None}).collect()
}
fn selected_windows(w:&Window,ranges:&[(i64,i64)])->Vec<Window>{
    let mut left=w.capacity;
    ranges.iter().map(|&(start,end)|{let capacity=left.min(end-start);left-=capacity;
        Window{start,end,kind:w.kind.clone(),allowed:w.allowed.clone(),capacity}}).collect()
}
fn minimum_session(t:&Task)->i64 { t.min_session.clamp(5,180) }
fn window_fit_rank(t:&Task,w:&Window)->i32 {
    let rank=match t.work_category.as_str() {
        "proactive"=>["deep_work","flexible","low_focus","passive","micro"],
        "preactive"=>["flexible","deep_work","passive","low_focus","micro"],
        "reactive"=>["flexible","deep_work","low_focus","micro","passive"],
        "active"=>["micro","low_focus","passive","flexible","deep_work"],
        _=>["","","","",""],
    };
    rank.iter().position(|kind|*kind==w.kind.as_str()).unwrap_or(9) as i32
}
fn flexible_take(left:i64,room:i64,min:i64)->i64 {
    if left<=0||room<min||left<min{return 0;}
    if left<=room{return left;}
    let remainder=left-room;
    if remainder>0&&remainder<min {
        let adjusted=room-(min-remainder);
        if adjusted>=min {adjusted} else {0}
    } else {room}
}
fn validate_sessions(sessions:&[ProposedSession])->Result<(),String>{
    let mut ranges=Vec::with_capacity(sessions.len());
    for session in sessions{
        let start=parse_time(&session.start_time).ok_or("Scheduler tạo giờ bắt đầu không hợp lệ")?;
        let end=parse_time(&session.end_time).ok_or("Scheduler tạo giờ kết thúc không hợp lệ")?;
        if end<=start||end-start!=session.duration_minutes{
            return Err("Scheduler tạo phiên có thời lượng không nhất quán".into());
        }
        let allocated:i64=session.tasks.iter().map(|t|t.minutes).sum();
        if allocated!=session.duration_minutes{
            return Err("Tổng phút của Project Task không khớp thời lượng phiên".into());
        }
        ranges.push((start,end));
    }
    ranges.sort();
    for pair in ranges.windows(2){
        if pair[1].0<pair[0].1{return Err("Scheduler tạo các phiên bị chồng giờ".into());}
    }
    Ok(())
}
fn category_fits(category:&str,w:&Window)->bool { w.kind!="locked"&&w.allowed.iter().any(|x|x==category) }
fn task_fits(t:&Task,w:&Window)->bool { category_fits(&t.work_category,w) }
fn subtract(slots:&mut Vec<(i64,i64)>,start:i64,end:i64) {
    if end<=start{return;} let mut out=Vec::new();
    for (a,b) in slots.drain(..) {
        if end<=a || start>=b {out.push((a,b));}
        else {if a<start{out.push((a,start));} if end<b{out.push((end,b));}}
    }
    *slots=out;
}
fn window(v:&Value)->Option<Window> {
    let start=parse_time(s(v,"start_time",""))?; let end=parse_time(s(v,"end_time",""))?;
    if end<=start{return None;}
    let legacy_kind=s(v,"availability_type","micro");
    let kind=match legacy_kind{"flexible"|"low_focus"=>"micro",other=>other};
    if !["deep_work","passive","micro","locked"].contains(&kind){return None;}
    let legacy_to_categories=|kind:&str|->Vec<&'static str>{match kind {
        "deep_work"=>vec!["proactive","preactive"],"flexible"=>vec!["reactive"],"micro"=>vec!["active"],_=>vec![]
    }};
    let mut allowed=Vec::new();
    for value in strings(v,"allowed_task_types") {
        if ["proactive","reactive","active","preactive"].contains(&value.as_str()) {
            if !allowed.contains(&value){allowed.push(value);}
        } else {for category in legacy_to_categories(&value){if !allowed.iter().any(|x|x==category){allowed.push(category.to_string());}}}
    }
    let cap=v.get("capacity_minutes").and_then(Value::as_i64).unwrap_or(end-start).clamp(0,end-start);
    Some(Window{start,end,kind:kind.into(),allowed,capacity:cap})
}
fn add_window(windows:&mut Vec<Window>,w:Window) {
    let mut free=vec![(w.start,w.end)];
    for x in windows.iter(){subtract(&mut free,x.start,x.end);}
    let mut cap_left=w.capacity;
    for (a,b) in free {
        if b>a {
            let cap=cap_left.min(b-a);
            cap_left-=cap;
            windows.push(Window{start:a,end:b,kind:w.kind.clone(),allowed:w.allowed.clone(),capacity:cap});
        }
    }
}
fn replace_window(windows:&mut Vec<Window>,start:i64,end:i64) {
    let mut out=Vec::new();
    for w in windows.drain(..) {
        if end<=w.start || start>=w.end {out.push(w);continue;}
        let mut cap_left=w.capacity;
        if w.start<start {
            let e=start.min(w.end);let cap=cap_left.min(e-w.start);cap_left-=cap;
            out.push(Window{start:w.start,end:e,kind:w.kind.clone(),allowed:w.allowed.clone(),capacity:cap});
        }
        if end<w.end {
            let a=end.max(w.start);let cap=cap_left.min(w.end-a);
            out.push(Window{start:a,end:w.end,kind:w.kind,allowed:w.allowed,capacity:cap});
        }
    }
    *windows=out;
}

pub fn preview(sh:&Shared,input:PreviewInput)->Result<PreviewResult,String>{
    preview_with_reserved(sh,input,None)
}
fn preview_with_reserved(sh:&Shared,input:PreviewInput,reserved:Option<&HashMap<String,i64>>)->Result<PreviewResult,String>{
    let date=NaiveDate::parse_from_str(&input.day,"%Y-%m-%d").map_err(|_|"Ngày lập lịch không hợp lệ")?;
    if input.day < planner::date_string(0) { return Err("Auto Scheduler chỉ lập kế hoạch từ hôm nay trở đi; không thay đổi ngày trong quá khứ.".into()); }
    if let Some(c)=input.context.as_deref(){if !["home","outside"].contains(&c){return Err("Ngữ cảnh phải là home hoặc outside".into());}}
    if input.choices.len()>500{return Err("Quá nhiều lựa chọn ngữ cảnh".into());}
    let mut choice_ranges=HashSet::new();
    for c in &input.choices {
        let (Some(a),Some(b))=(parse_time(&c.start_time),parse_time(&c.end_time)) else{return Err("Khung giờ ngữ cảnh không hợp lệ".into());};
        if a>=b||!["home","outside"].contains(&c.context.as_str())||!choice_ranges.insert((a,b)){
            return Err("Lựa chọn ngữ cảnh không hợp lệ hoặc trùng giờ".into());
        }
    }
    let mut ordered:Vec<_>=choice_ranges.iter().copied().collect();ordered.sort_unstable();
    if ordered.windows(2).any(|p|p[0].1>p[1].0){return Err("Các lựa chọn ngữ cảnh bị chồng giờ".into());}
    let weekday=date.weekday().num_days_from_monday() as i64+1;
    let cutoff=if input.day==planner::date_string(0){chrono::Local::now().format("%H:%M").to_string()}else{"00:00".to_string()};
        let (config,tasks)={
        let conn=lock_db(sh);
        let raw=conn.query_row("SELECT value FROM synced_settings WHERE key='availability.v1'",[],|r|r.get::<_,String>(0))
            .unwrap_or_else(|_|r#"{"templates":[],"exceptions":[]}"#.to_string());
        let config:Value=serde_json::from_str(&raw).unwrap_or_else(|_|serde_json::json!({"templates":[],"exceptions":[]}));
        // Expired, unchecked sessions remain in the calendar as history but do not
        // consume the task's remaining work. Completed sessions always count.
        let active_filter=" AND (ss.done=1 OR ss.day>date('now','localtime') OR (ss.day=date('now','localtime') AND ss.end_time>strftime('%H:%M','now','localtime')))";
        let allocated_filter=if reserved.is_some(){
            format!("{active_filter} AND (?1 IS NOT NULL AND ?2 IS NOT NULL)")
        }else{
            format!("{active_filter} AND (ss.day<>?1 OR ss.start_time<=?2 OR ss.source<>'scheduler' OR ss.locked=1)")
        };
        let ranks=planner::project_ranks(&conn)?;
        let mut st=conn.prepare(&format!("SELECT t.id,t.title,MAX(0,t.est_minutes-COALESCE((SELECT SUM(sst.minutes) FROM schedule_session_tasks sst JOIN schedule_sessions ss ON ss.id=sst.session_id WHERE sst.task_id=t.id AND ss.deleted=0{allocated_filter}),0)),t.work_category,t.min_session_minutes,t.start_date,t.due_date,t.sort_order,t.created_at,t.max_session_minutes,t.max_sessions_per_day,t.section
          FROM tasks t WHERE t.deleted=0 AND t.done=0 AND t.status<>'done' AND t.execution_mode='scheduled'
            AND (t.planned_date='' OR t.planned_date=?1 OR (t.start_date<>'' AND t.due_date<>'' AND t.start_date<=?1 AND t.due_date>=?1))
            AND (t.start_date='' OR t.start_date<=?1) AND (t.due_date='' OR t.due_date>=?1)
            AND (t.est_minutes<=0 OR t.est_minutes>COALESCE((SELECT SUM(sst.minutes) FROM schedule_session_tasks sst JOIN schedule_sessions ss ON ss.id=sst.session_id WHERE sst.task_id=t.id AND ss.deleted=0{allocated_filter}),0))
          ORDER BY t.sort_order, t.created_at, t.id")).map_err(|e|e.to_string())?;
        let rows=st.query_map(rusqlite::params![input.day,cutoff],|r|{let section:String=r.get(11)?;Ok(Task{id:r.get(0)?,title:r.get(1)?,estimate:r.get(2)?,work_category:r.get(3)?,
          min_session:r.get(4)?,start_date:r.get(5)?,due_date:r.get(6)?,sort_order:r.get(7)?,created_at:r.get(8)?,max_session:r.get(9)?,max_per_day:r.get(10)?,project_rank:*ranks.get(&section).unwrap_or(&5),section})}).map_err(|e|e.to_string())?;
        let mut ts=Vec::new();for row in rows{let mut t=row.map_err(|e|e.to_string())?;
            if let Some(r)=reserved{t.estimate=(t.estimate-r.get(&t.id).copied().unwrap_or(0)).max(0);}
            if t.estimate>0{ts.push(t);}
        }
        (config,ts)
    };
    let mut windows=Vec::new();
    let mut blockers=Vec::new();
    if let Some(ts)=config.get("templates").and_then(Value::as_array){
        for t in ts{
            if t.get("enabled").and_then(Value::as_bool)==Some(false){continue;}
            let days=t.get("weekdays").and_then(Value::as_array).map(|a|a.iter().filter_map(Value::as_i64).collect::<Vec<_>>()).unwrap_or_default();
            if !days.contains(&weekday){continue;}
            let from=s(t,"active_from","");let until=s(t,"active_until","");
            if (!from.is_empty()&&from>input.day.as_str())||(!until.is_empty()&&until<input.day.as_str()){continue;}
            let kind=s(t,"availability_type","micro");
            if let Some(w)=window(t){
                let ranges=context_ranges(w.start,w.end,s(t,"condition","any"),kind=="locked",&input.choices,input.context.as_deref());
                if w.kind=="locked"{blockers.extend(ranges);}else{for part in selected_windows(&w,&ranges){add_window(&mut windows,part);}}
            }
        }
    }
    if let Some(es)=config.get("exceptions").and_then(Value::as_array){
        for e in es{
            if s(e,"day","")!=input.day{continue;}
            let action=s(e,"action","lock");
            let condition=s(e,"condition","any");
            let start=if s(e,"start_time","").is_empty(){0}else{parse_time(s(e,"start_time","")).unwrap_or(0)};
            let end=if s(e,"end_time","").is_empty(){1440}else{parse_time(s(e,"end_time","")).unwrap_or(1440)};
            if end<=start{continue;}
            let ranges=context_ranges(start,end,condition,action=="lock",&input.choices,input.context.as_deref());
            match action{
                "lock"=>blockers.extend(ranges),
                "replace"=>{for &(a,b) in &ranges{replace_window(&mut windows,a,b);}if let Some(w)=window(e){if w.kind!="locked"{for part in selected_windows(&w,&ranges){add_window(&mut windows,part);}}}},
                "add"=>{if let Some(w)=window(e){if w.kind!="locked"{for part in selected_windows(&w,&ranges){add_window(&mut windows,part);}}}},
                _=>{}
            }
        }
    }
    for r in routines::list_day(sh,&input.day)?{if let Some(a)=parse_time(&r.start_time){blockers.push((a,(a+r.duration_minutes).min(1440)));}}
    {
        let conn=lock_db(sh);
        let mut st=conn.prepare("SELECT start_time,end_time FROM schedule_sessions WHERE day=?1 AND deleted=0 AND (?3=1 OR source<>'scheduler' OR locked=1 OR start_time<=?2)").map_err(|e|e.to_string())?;
        let rows=st.query_map(rusqlite::params![input.day,cutoff,reserved.is_some() as i64],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
        for row in rows { let (a,b)=row.map_err(|e|e.to_string())?; if let (Some(a),Some(b))=(parse_time(&a),parse_time(&b)){blockers.push((a,b));} }
    }
    for e in daily_events::list_day(sh,&input.day)?{if daily_events::is_availability_event(&e){continue;} if let (Some(a),Some(b))=(parse_time(&e.start_time),parse_time(&e.end_time)){blockers.push((a,b));}}
    blockers.sort();let mut merged:Vec<(i64,i64)>=Vec::new();
    for (a,b) in blockers{if b<=a{continue;}if let Some(last)=merged.last_mut(){if a<=last.1{last.1=last.1.max(b);continue;}}merged.push((a,b));}
    let fixed_minutes:i64=windows.iter().map(|w|merged.iter().map(|(a,b)|(w.end.min(*b)-w.start.max(*a)).max(0)).sum::<i64>()).sum();
    let mut slots=Vec::new();
    for (i,w) in windows.iter().enumerate(){let mut pieces=vec![(w.start,w.end)];for (a,b) in &merged{subtract(&mut pieces,*a,*b);}
        for (a,b) in pieces{if b>a{slots.push(Slot{start:a,end:b,window:i});}}}
    if input.day==planner::date_string(0) {
        let now=chrono::Local::now(); let current=now.hour() as i64*60+now.minute() as i64;
        for slot in &mut slots { slot.start=slot.start.max(current); }
        slots.retain(|slot|slot.end>slot.start);
    }
    slots.sort_by_key(|x|(x.start,x.end,x.window));
    // Calculate capacity only after clipping elapsed time for today.
    let mut free_by_window=vec![0_i64;windows.len()];
    for slot in &slots{free_by_window[slot.window]+=slot.end-slot.start;}
    let available_minutes:i64=free_by_window.iter().enumerate().map(|(i,n)|(*n).min(windows[i].capacity)).sum();
    let preview_windows:Vec<PreviewWindow>=windows.iter().enumerate().map(|(i,w)|PreviewWindow{
        start_time:fmt_time(w.start),end_time:fmt_time(w.end),kind:w.kind.clone(),
        available_minutes:free_by_window[i].min(w.capacity),capacity_minutes:w.capacity,allowed_task_types:w.allowed.clone()
    }).collect();
    let capacity_for=|category:&str|windows.iter().enumerate().filter(|(_,w)|category_fits(category,w))
        .map(|(i,w)|free_by_window[i].min(w.capacity)).sum::<i64>();
    let capacity_by_type=TypeCapacity{proactive:capacity_for("proactive"),preactive:capacity_for("preactive"),reactive:capacity_for("reactive"),active:capacity_for("active")};
    let mut capacity:Vec<i64>=windows.iter().map(|w|w.capacity).collect();
    let mut sessions=Vec::new();let mut allocated:HashMap<String,i64>=HashMap::new();let mut reasons:HashMap<String,String>=HashMap::new();
    let mut eligible=Vec::new();
    let mut excluded=Vec::new();
    for t in tasks{
        if reserved.is_some() && !t.due_date.is_empty() && t.due_date<input.day {
            excluded.push(UnscheduledTask{task_id:t.id,title:t.title,requested_minutes:t.estimate,scheduled_minutes:0,remaining_minutes:t.estimate,reason:"past_deadline".into()});
            continue;
        }
        if t.estimate<=0{
            excluded.push(UnscheduledTask{task_id:t.id,title:t.title,requested_minutes:t.estimate.max(0),scheduled_minutes:0,remaining_minutes:t.estimate.max(0),reason:"missing_estimate".into()});
            continue;
        }
        if !t.start_date.is_empty()&&t.start_date>input.day{
            excluded.push(UnscheduledTask{task_id:t.id,title:t.title,requested_minutes:t.estimate,scheduled_minutes:0,remaining_minutes:t.estimate,reason:"starts_later".into()});
            continue;
        }
        eligible.push(t);
    }
    eligible.sort_by(|a,b|{
        task_order(a,b)
    });
    let mut daily_counts:HashMap<String,i64>={
        let conn=lock_db(sh);
        let mut st=conn.prepare("SELECT sst.task_id,COUNT(*) FROM schedule_session_tasks sst JOIN schedule_sessions ss ON ss.id=sst.session_id WHERE ss.day=?1 AND ss.deleted=0 AND (?3=1 OR ss.source<>'scheduler' OR ss.locked=1 OR ss.start_time<=?2) GROUP BY sst.task_id").map_err(|e|e.to_string())?;
        let rows=st.query_map(rusqlite::params![input.day,cutoff,reserved.is_some() as i64],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?;
        let mut counts=HashMap::new();for row in rows{let (id,n)=row.map_err(|e|e.to_string())?;counts.insert(id,n);} counts
    };
    for category in ["proactive","preactive","reactive","active"]{
        for t in eligible.iter().filter(|t|t.work_category==category){
            let mut left=t.estimate;let min=minimum_session(t);let mut compatible=false;
            let mut order:Vec<usize>=(0..slots.len()).collect();
            order.sort_by_key(|si|{
                let slot=&slots[*si];let w=&windows[slot.window];
                (window_fit_rank(t,w),slot.start,slot.end-slot.start)
            });
            for si in order{
                if left<=0 || (t.max_per_day>0 && daily_counts.get(&t.id).copied().unwrap_or(0)>=t.max_per_day){break;}let slot=slots[si].clone();let w=&windows[slot.window];
                if !task_fits(t,w){continue;}compatible=true;
                let room=(slot.end-slot.start).min(capacity[slot.window]).min(t.max_session.clamp(5,180));
                let take=flexible_take(left,room,min);
                if take<=0{continue;}
                let end=slot.start+take;
                sessions.push(ProposedSession{start_time:fmt_time(slot.start),end_time:fmt_time(end),duration_minutes:take,
                  availability_type:w.kind.clone(),work_category:category.into(),title:t.title.clone(),
                  tasks:vec![TaskAllocation{task_id:t.id.clone(),title:t.title.clone(),minutes:take,section:t.section.clone()}]});
                *allocated.entry(t.id.clone()).or_insert(0)+=take;*daily_counts.entry(t.id.clone()).or_insert(0)+=1;left-=take;capacity[slot.window]-=take;
                // Five-minute transition buffer is kept outside the work session.
                slots[si].start=(end+5).min(slots[si].end);
            }
            if left>0{
                let reason=if !compatible{"no_compatible_window"}else if left==t.estimate&&t.estimate<min{"below_minimum_session"}else{"capacity_or_min_session"};
                reasons.insert(t.id.clone(),reason.into());
            }
        }
    }
    sessions.sort_by(|a,b|a.start_time.cmp(&b.start_time));
    validate_sessions(&sessions)?;
    let mut unscheduled=excluded;let mut scheduled_ids=HashSet::new();
    for t in &eligible{let done=*allocated.get(&t.id).unwrap_or(&0);if done>0{scheduled_ids.insert(t.id.clone());}
        if done<t.estimate{unscheduled.push(UnscheduledTask{task_id:t.id.clone(),title:t.title.clone(),requested_minutes:t.estimate,
          scheduled_minutes:done,remaining_minutes:t.estimate-done,reason:reasons.get(&t.id).cloned().unwrap_or_else(||"capacity_or_no_compatible_window".into())});}}
    let allocated_minutes:i64=sessions.iter().map(|x|x.duration_minutes).sum();
    let remaining_minutes=(available_minutes-allocated_minutes).max(0);
    let unscheduled_count=unscheduled.len();
    let mut warnings=Vec::new();
    if windows.is_empty(){warnings.push("Chưa có khoảng thời gian khả dụng phù hợp với ngày và ngữ cảnh đã chọn.".into());}
    if eligible.iter().any(|t|!t.due_date.is_empty()&&t.due_date<input.day){
        warnings.push("Có công việc đã quá hạn; Preview chỉ đề xuất thời gian còn khả dụng.".into());
    }
    if unscheduled.iter().any(|t| {
        eligible.iter().any(|task|task.id==t.task_id&&!task.due_date.is_empty()&&task.due_date<=input.day)
    }) {
        warnings.push("Có công việc đến hạn trong hoặc trước ngày này vẫn còn thời lượng chưa được xếp.".into());
    }
    if sessions.iter().any(|session|session.tasks.iter().any(|allocation|{
        eligible.iter().any(|task|task.id==allocation.task_id&&session.duration_minutes<minimum_session(task))
    })) {
        warnings.push("Một số phiên ngắn hơn mức tối thiểu vì phần việc còn lại nhỏ hơn mức đó.".into());
    }
    Ok(PreviewResult{day:input.day,context:input.context,choices:input.choices,windows:preview_windows,capacity_by_type,sessions,unscheduled,warnings,
      summary:PreviewSummary{available_minutes,allocated_minutes,remaining_minutes,fixed_minutes,scheduled_tasks:scheduled_ids.len(),
        unscheduled_tasks:unscheduled_count}})
}
fn work_category_rank(category:&str)->i32 { match category {"proactive"=>0,"preactive"=>1,"reactive"=>2,"active"=>3,_=>2} }
fn task_order(a:&Task,b:&Task)->std::cmp::Ordering {
    let ad=if a.due_date.is_empty(){"9999-99-99"}else{&a.due_date};
    let bd=if b.due_date.is_empty(){"9999-99-99"}else{&b.due_date};
    work_category_rank(&a.work_category).cmp(&work_category_rank(&b.work_category))
        .then(a.project_rank.cmp(&b.project_rank)).then(ad.cmp(bd))
        .then(a.sort_order.cmp(&b.sort_order)).then(a.created_at.cmp(&b.created_at)).then(a.id.cmp(&b.id))
}


#[derive(Deserialize)]
pub struct ApplyInput { pub day: String, #[serde(default)] pub context: Option<String>, #[serde(default)] pub choices: Vec<SlotChoice> }
#[derive(Deserialize)]
pub struct HorizonInput { pub day:String, pub days:u32, #[serde(default)] pub context:Option<String> }
#[derive(Serialize)]
pub struct HorizonResult {
    pub day:String, pub days:u32, pub context:Option<String>, pub previews:Vec<PreviewResult>,
    pub remaining:Vec<UnscheduledTask>,
}

/// Plan one day at a time, reserving proposed minutes in memory. Existing sessions stay intact.
pub fn preview_horizon(sh:&Shared,input:HorizonInput)->Result<HorizonResult,String>{
    if !(1..=31).contains(&input.days){return Err("Khoảng lập lịch phải từ 1 đến 31 ngày".into());}
    let start=NaiveDate::parse_from_str(&input.day,"%Y-%m-%d").map_err(|_|"Ngày lập lịch không hợp lệ")?;
    let mut reserved:HashMap<String,i64>=HashMap::new();
    let mut requested:HashMap<String,(String,i64,String)>=HashMap::new();
    let mut previews=Vec::new();
    for offset in 0..input.days {
        let day=start.checked_add_signed(chrono::Duration::days(offset as i64)).ok_or("Ngày vượt giới hạn")?.format("%Y-%m-%d").to_string();
        let preview=preview_with_reserved(sh,PreviewInput{day,context:input.context.clone(),choices:vec![]},Some(&reserved))?;
        if offset==0 {
            for t in &preview.unscheduled {requested.insert(t.task_id.clone(),(t.title.clone(),t.requested_minutes,t.reason.clone()));}
            for session in &preview.sessions {for t in &session.tasks {
                let entry=requested.entry(t.task_id.clone()).or_insert((t.title.clone(),0,"capacity_or_min_session".into()));
                entry.1+=t.minutes;
            }}
            // A partly scheduled task already has its full requested amount in unscheduled.
            for t in &preview.unscheduled {requested.insert(t.task_id.clone(),(t.title.clone(),t.requested_minutes,t.reason.clone()));}
        }
        for session in &preview.sessions {for t in &session.tasks {*reserved.entry(t.task_id.clone()).or_insert(0)+=t.minutes;}}
        previews.push(preview);
    }
    let mut remaining:Vec<_>=requested.into_iter().filter_map(|(id,(title,total,reason))|{
        let scheduled=reserved.get(&id).copied().unwrap_or(0);
        if scheduled>=total && total>0 {None} else {Some(UnscheduledTask{task_id:id,title,requested_minutes:total,scheduled_minutes:scheduled,remaining_minutes:(total-scheduled).max(0),reason})}
    }).collect();
    remaining.sort_by(|a,b|a.title.cmp(&b.title).then(a.task_id.cmp(&b.task_id)));
    Ok(HorizonResult{day:input.day,days:input.days,context:input.context,previews,remaining})
}

/// Add only the previewed new sessions. Manual, locked and existing scheduled sessions are preserved.
pub fn apply_horizon(sh:&Shared,input:HorizonInput)->Result<AppliedResult,String>{
    let proposal=preview_horizon(sh,input)?;
    let conn=lock_db(sh);
    let tx=conn.unchecked_transaction().map_err(|e|e.to_string())?;
    let run_id=uuid::Uuid::new_v4().to_string();
    let now=crate::db::now_ms();
    tx.execute("INSERT INTO schedule_runs(id,day,context,algorithm_version,applied_at) VALUES(?1,?2,?3,2,?4)",
        rusqlite::params![run_id,proposal.day,proposal.context,now]).map_err(|e|e.to_string())?;
    let mut sessions_created=0;
    let mut task_links_created=0;
    for day in proposal.previews {
        for session in day.sessions {
            let id=uuid::Uuid::new_v4().to_string();
            let first=session.tasks.first().map(|t|t.task_id.clone());
            tx.execute("INSERT INTO schedule_sessions(id,task_id,day,start_time,end_time,duration_minutes,source,locked,deleted,created_at,updated_at,run_id) VALUES(?1,?2,?3,?4,?5,?6,'scheduler',1,0,?7,?7,?8)",
                rusqlite::params![id,first,day.day,session.start_time,session.end_time,session.duration_minutes,now,run_id]).map_err(|e|e.to_string())?;
            for t in session.tasks {
                tx.execute("INSERT INTO schedule_session_tasks(session_id,task_id,minutes) VALUES(?1,?2,?3)",
                    rusqlite::params![id,t.task_id,t.minutes]).map_err(|e|e.to_string())?;
                task_links_created+=1;
            }
            sessions_created+=1;
        }
    }
    tx.commit().map_err(|e|e.to_string())?;
    Ok(AppliedResult{run_id,day:proposal.day,sessions_created,task_links_created,preserved_sessions:0})
}
#[derive(Serialize)]
pub struct AppliedResult { pub run_id: String, pub day: String, pub sessions_created: usize, pub task_links_created: usize, pub preserved_sessions: usize }
#[derive(Serialize)]
pub struct StoredSession {
    pub id:String, pub task_id:Option<String>, pub title:String, pub day:String,
    pub start_time:String, pub end_time:String, pub duration_minutes:i64,
    pub source:String, pub locked:bool, pub done:bool, pub outcome:String, pub notes:String,
    pub followup_task_id:Option<String>, pub reminder_time:String, pub repeat_time:bool, pub tasks:Vec<TaskAllocation>
}
pub fn create_manual_session(sh:&Shared,task_id:&str,day:&str,start_time:&str,end_time:&str,repeat:&str)->Result<Vec<String>,String>{
    let first=NaiveDate::parse_from_str(day,"%Y-%m-%d").map_err(|_|"Ngày không hợp lệ")?;
    if !["none","daily","weekly","monthly"].contains(&repeat){return Err("Chế độ lặp không hợp lệ".into());}
    let due:Option<String>={let conn=lock_db(sh);conn.query_row("SELECT due_date FROM tasks WHERE id=?1 AND deleted=0 AND done=0 AND section<>''",[task_id],|r|r.get(0)).map_err(|_|"Hãy chọn task còn mở trong một Project")?};
    let last=if repeat=="none"{first}else{let raw=due.ok_or("Để lặp Daily, hãy đặt Hoàn thành trước trong Project")?;let d=NaiveDate::parse_from_str(&raw,"%Y-%m-%d").map_err(|_|"Task cần có ngày Hoàn thành trước để lặp")?;if d<first{return Err("Ngày Hoàn thành trước đã qua ngày đang chọn".into());}d};
    let mut dates=Vec::new();let mut cursor=first;
    loop { if cursor>last {break;} dates.push(cursor); if repeat=="none"{break;} cursor=match repeat {"daily"=>cursor+chrono::Duration::days(1),"weekly"=>cursor+chrono::Duration::days(7),"monthly"=>{let dom=cursor.day();let mut next=cursor.checked_add_months(chrono::Months::new(1)).ok_or("Không thể tính tháng lặp tiếp theo")?;if next.day()!=dom{while next.day()>dom{next=next.pred_opt().ok_or("Ngày tháng không hợp lệ")?;}}next},_=>cursor}; }
    if dates.len()>370{return Err("Lịch lặp vượt quá 370 phiên; hãy rút ngắn khoảng ngày".into());}
    let mut made=Vec::new();
    for occurrence in dates {let occurrence=occurrence.format("%Y-%m-%d").to_string();match create_manual_session_with_id(sh,task_id,&occurrence,start_time,end_time,None){Ok(id)=>made.push(id),Err(e)=>{for id in &made{let _=lock_db(sh).execute("UPDATE schedule_sessions SET deleted=1,updated_at=?1 WHERE id=?2",rusqlite::params![crate::db::now_ms(),id]);}return Err(format!("Không tạo được chuỗi lặp: {e}"));}}}
    lock_db(sh).execute("UPDATE tasks SET remind_time='',updated_at=?1 WHERE id=?2 AND remind_time<>''",rusqlite::params![crate::db::now_ms(),task_id]).map_err(|e|e.to_string())?;
    Ok(made)
}
fn create_manual_session_with_id(sh:&Shared,task_id:&str,day:&str,start_time:&str,end_time:&str,id_override:Option<&str>)->Result<String,String>{
    let _date=NaiveDate::parse_from_str(day,"%Y-%m-%d").map_err(|_|"Ngày không hợp lệ")?;
    let start=clock_minutes(start_time).ok_or("Giờ bắt đầu không hợp lệ")?;
    let end=clock_minutes(end_time).ok_or("Giờ kết thúc không hợp lệ")?;
    let duration=end-start;
    if duration<5||duration>720{return Err("Thời lượng phiên phải từ 5 đến 720 phút".into());}
    let today=planner::date_string(0);let now=chrono::Local::now().format("%H:%M").to_string();
    if day<today.as_str()||(day==today&&start_time<=now.as_str()){return Err("Giờ bắt đầu phải nằm trong tương lai".into());}
    let title:String={let conn=lock_db(sh);conn.query_row("SELECT title FROM tasks WHERE id=?1 AND deleted=0 AND done=0 AND section<>''",[task_id],|r|r.get(0)).map_err(|_|"Hãy chọn task còn mở trong một Project")?};
    if is_locked_interval(sh,day,start,end)?{return Err("Khung giờ nằm trong vùng Locked".into());}
    for r in routines::list_day(sh,day)?{let a=clock_minutes(&r.start_time).unwrap_or(0);let b=a+r.duration_minutes;if start<b&&end>a{return Err(format!("Trùng Routine: {}",r.title));}}
    for e in daily_events::list_day(sh,day)?{if daily_events::is_availability_event(&e){continue;}let a=clock_minutes(&e.start_time).unwrap_or(0);let b=clock_minutes(&e.end_time).unwrap_or(0);if start<b&&end>a{return Err(format!("Trùng Daily Event: {}",e.title));}}
    let conn=lock_db(sh);
    let collision:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM schedule_sessions WHERE day=?1 AND deleted=0 AND start_time<?2 AND end_time>?3)",rusqlite::params![day,end_time,start_time],|r|r.get(0)).map_err(|e|e.to_string())?;
    if collision{return Err("Khung giờ bị trùng với một phiên lịch khác".into());}
    let id=id_override.map(str::to_string).unwrap_or_else(||uuid::Uuid::new_v4().to_string());let now=crate::db::now_ms();
    let tx=conn.unchecked_transaction().map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO schedule_sessions(id,task_id,day,start_time,end_time,duration_minutes,source,locked,deleted,created_at,updated_at,reminder_time,repeat_time) VALUES(?1,?2,?3,?4,?5,?6,'manual',1,0,?7,?7,'',0)",rusqlite::params![id,task_id,day,start_time,end_time,duration,now]).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO schedule_session_tasks(session_id,task_id,minutes) VALUES(?1,?2,?3)",rusqlite::params![id,task_id,duration]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e|e.to_string())?;
    let _=title;
    Ok(id)
}
pub fn apply(sh:&Shared,input:ApplyInput)->Result<AppliedResult,String>{
    let proposal=preview(sh,PreviewInput{day:input.day.clone(),context:input.context.clone(),choices:input.choices.clone()})?;
    let now=chrono::Local::now();
    let cutoff=if input.day==planner::date_string(0){now.format("%H:%M").to_string()}else{"00:00".to_string()};
    let conn=lock_db(sh);
    let tx=conn.unchecked_transaction().map_err(|e|e.to_string())?;
    let run_id=uuid::Uuid::new_v4().to_string();
    let now_ms=crate::db::now_ms();
    tx.execute("INSERT INTO schedule_runs(id,day,context,algorithm_version,applied_at) VALUES(?1,?2,?3,1,?4)",
        rusqlite::params![run_id,input.day,input.context,now_ms]).map_err(|e|e.to_string())?;
    let preserved_sessions:usize=tx.query_row(
        "SELECT COUNT(*) FROM schedule_sessions WHERE day=?1 AND deleted=0 AND (source<>'scheduler' OR locked=1 OR start_time<=?2 OR outcome<>'' OR notes<>'' OR followup_task_id IS NOT NULL)",
        rusqlite::params![input.day,cutoff],|r|r.get(0)).map_err(|e|e.to_string())?;
    tx.execute("UPDATE schedule_sessions SET deleted=1,updated_at=?2 WHERE day=?1 AND deleted=0 AND source='scheduler' AND locked=0 AND start_time>?3 AND outcome='' AND notes='' AND followup_task_id IS NULL",
        rusqlite::params![input.day,now_ms,cutoff]).map_err(|e|e.to_string())?;
    let mut sessions_created=0usize;let mut task_links_created=0usize;
    for s in proposal.sessions {
        let sid=uuid::Uuid::new_v4().to_string();
        let first=s.tasks.first().map(|t|t.task_id.clone());
        tx.execute("INSERT INTO schedule_sessions(id,task_id,day,start_time,end_time,duration_minutes,source,locked,deleted,created_at,updated_at,run_id) VALUES(?1,?2,?3,?4,?5,?6,'scheduler',0,0,?7,?7,?8)",
            rusqlite::params![sid,first,input.day,s.start_time,s.end_time,s.duration_minutes,now_ms,run_id]).map_err(|e|e.to_string())?;
        for t in s.tasks {
            tx.execute("INSERT INTO schedule_session_tasks(session_id,task_id,minutes) VALUES(?1,?2,?3)",
                rusqlite::params![sid,t.task_id,t.minutes]).map_err(|e|e.to_string())?;
            task_links_created+=1;
        }
        sessions_created+=1;
    }
    tx.commit().map_err(|e|e.to_string())?;
    Ok(AppliedResult{run_id,day:input.day,sessions_created,task_links_created,preserved_sessions})
}
pub fn set_session_locked(sh:&Shared,id:&str,locked:bool)->Result<(),String>{
    let changed=lock_db(sh).execute("UPDATE schedule_sessions SET locked=?1,updated_at=?2 WHERE id=?3 AND deleted=0 AND (done=0 OR ?1=1)",
        rusqlite::params![if locked{1}else{0},crate::db::now_ms(),id]).map_err(|e|e.to_string())?;
    if changed==0{return Err("Không tìm thấy phiên hoặc phiên đã hoàn thành".into());}
    Ok(())
}
pub fn set_session_done(sh:&Shared,id:&str,done:bool)->Result<(),String>{
    let conn=lock_db(sh);
    let changed=conn.execute("UPDATE schedule_sessions SET done=?1,locked=CASE WHEN ?1=1 THEN 1 ELSE locked END,updated_at=?2 WHERE id=?3 AND deleted=0",
        rusqlite::params![done as i64,crate::db::now_ms(),id]).map_err(|e|e.to_string())?;
    if changed==0{return Err("Không tìm thấy phiên lịch".into());}
    if done {
        let (day,source):(String,String)=conn.query_row("SELECT day,source FROM schedule_sessions WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?;
        let mut st=conn.prepare("SELECT DISTINCT task_id FROM schedule_session_tasks WHERE session_id=?1").map_err(|e|e.to_string())?;
        let ids=st.query_map([id],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;drop(st);
        let ready:Vec<String>=if source!="scheduler"{Vec::new()}else{ids.into_iter().filter(|task|{
            conn.query_row("SELECT EXISTS(SELECT 1 FROM schedule_session_tasks st JOIN schedule_sessions ss ON ss.id=st.session_id WHERE st.task_id=?1 AND ss.day=?2 AND ss.deleted=0) AND NOT EXISTS(SELECT 1 FROM schedule_session_tasks st JOIN schedule_sessions ss ON ss.id=st.session_id WHERE st.task_id=?1 AND ss.day=?2 AND ss.deleted=0 AND ss.done=0)",rusqlite::params![task,day],|r|r.get::<_,bool>(0)).unwrap_or(false)
        }).collect()};
        drop(conn);
        for task in ready {
            planner::set_task_done(sh,&task,true)?;
        }
    }
    Ok(())
}
pub fn set_session_reminder(sh:&Shared,id:&str,time:&str)->Result<(),String>{
 if !time.is_empty()&&!valid_session_reminder(time){return Err("Giờ nhắc không hợp lệ".into());}
 let changed=lock_db(sh).execute("UPDATE schedule_sessions SET reminder_time=?1,updated_at=?2 WHERE id=?3 AND deleted=0",rusqlite::params![time,crate::db::now_ms(),id]).map_err(|e|e.to_string())?;
 if changed==0{return Err("Không tìm thấy phiên lịch".into());}Ok(())
}
fn valid_session_reminder(time:&str)->bool{
    if clock_minutes(time).is_some(){return true;}
    time.strip_prefix("before:").and_then(|v|v.parse::<i64>().ok()).is_some_and(|v|(1..=720).contains(&v))
}
fn clock_minutes(value:&str)->Option<i64>{
 let mut parts=value.split(':');
 let h=parts.next()?.parse::<i64>().ok()?;
 let m=parts.next()?.parse::<i64>().ok()?;
 if parts.next().is_some()||h<0||h>23||m<0||m>59{return None;}
 Some(h*60+m)
}
fn overlaps(a:i64,b:i64,start:i64,end:i64)->bool { start<b&&end>a }
fn is_locked_interval(sh:&Shared,day:&str,start:i64,end:i64)->Result<bool,String>{
 let date=NaiveDate::parse_from_str(day,"%Y-%m-%d").map_err(|_|"Ngày không hợp lệ")?;
 let weekday=date.weekday().num_days_from_monday() as i64+1;
 let raw={let conn=lock_db(sh);conn.query_row("SELECT value FROM synced_settings WHERE key='availability.v1'",[],|r|r.get::<_,String>(0)).unwrap_or_else(|_|r#"{"templates":[],"exceptions":[]}"#.to_string())};
 let config:Value=serde_json::from_str(&raw).map_err(|e|format!("Không đọc được Availability: {e}"))?;
 if let Some(templates)=config.get("templates").and_then(Value::as_array){
  for t in templates{
   if t.get("enabled").and_then(Value::as_bool)==Some(false)||s(t,"availability_type","")!="locked"{continue;}
   let days=t.get("weekdays").and_then(Value::as_array).map(|a|a.iter().filter_map(Value::as_i64).collect::<Vec<_>>()).unwrap_or_default();
   if !days.contains(&weekday){continue;}
   let from=s(t,"active_from","");let until=s(t,"active_until","");
   if (!from.is_empty()&&from>day)||(!until.is_empty()&&until<day){continue;}
   if let (Some(a),Some(b))=(parse_time(s(t,"start_time","")),parse_time(s(t,"end_time",""))){
    if overlaps(a,b,start,end){return Ok(true);}
   }
  }
 }
 if let Some(exceptions)=config.get("exceptions").and_then(Value::as_array){
  for e in exceptions{
   if s(e,"day","")!=day{continue;}
   let action=s(e,"action","");let kind=s(e,"availability_type","");
   if action!="lock"&&!(action=="replace"&&kind=="locked"){continue;}
   let a=if s(e,"start_time","").is_empty(){0}else{parse_time(s(e,"start_time","")).unwrap_or(0)};
   let b=if s(e,"end_time","").is_empty(){1440}else{parse_time(s(e,"end_time","")).unwrap_or(1440)};
   if overlaps(a,b,start,end){return Ok(true);}
  }
 }
 Ok(false)
}
pub fn update_session_time(sh:&Shared,id:&str,start_time:&str,end_time:&str)->Result<(),String>{
 let start=clock_minutes(start_time).ok_or("Giờ bắt đầu không hợp lệ")?;
 let end=clock_minutes(end_time).ok_or("Giờ kết thúc không hợp lệ")?;
 if end<=start{return Err("Giờ kết thúc phải sau giờ bắt đầu".into());}
 let duration=end-start;
 if duration<5||duration>720{return Err("Thời lượng phiên phải từ 5 đến 720 phút".into());}
 let (day,old_start):(String,String)={
  let conn=lock_db(sh);
  conn.query_row("SELECT day,start_time FROM schedule_sessions WHERE id=?1 AND deleted=0",[id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"Không tìm thấy phiên lịch")?
 };
 let today=planner::date_string(0);
 let now=chrono::Local::now().format("%H:%M").to_string();
 if day<today||(day==today&&old_start<=now){return Err("Không thể chỉnh sửa phiên đã bắt đầu hoặc thuộc ngày trong quá khứ".into());}
 if day==today&&start_time<=now.as_str(){return Err("Giờ bắt đầu mới phải nằm trong tương lai".into());}
 if is_locked_interval(sh,&day,start,end)?{return Err("Không thể đặt Schedule Session vào khoảng thời gian Locked".into());}
 let routines=routines::list_day(sh,&day)?;
 for r in routines{
  let a=clock_minutes(&r.start_time).unwrap_or(0);
  let b=a+r.duration_minutes;
  if start<b&&end>a{return Err(format!("Trùng Routine: {}",r.title));}
 }
 let events=daily_events::list_day(sh,&day)?;
 for e in events{
  if daily_events::is_availability_event(&e){continue;}
  let a=clock_minutes(&e.start_time).unwrap_or(0);
  let b=clock_minutes(&e.end_time).unwrap_or(0);
  if start<b&&end>a{return Err(format!("Trùng Daily Event: {}",e.title));}
 }
 let conn=lock_db(sh);
 let collision:bool=conn.query_row(
  "SELECT EXISTS(SELECT 1 FROM schedule_sessions WHERE day=?1 AND id<>?2 AND deleted=0 AND start_time<?3 AND end_time>?4)",
  rusqlite::params![day,id,end_time,start_time],|r|r.get(0)).map_err(|e|e.to_string())?;
 if collision{return Err("Khung giờ bị trùng với một Schedule Session khác".into());}
 let tx=conn.unchecked_transaction().map_err(|e|e.to_string())?;
 let mut st=tx.prepare("SELECT task_id,minutes FROM schedule_session_tasks WHERE session_id=?1 ORDER BY task_id").map_err(|e|e.to_string())?;
 let allocations:Vec<(String,i64)>=st.query_map([id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?
  .map(|r|r.map_err(|e|e.to_string())).collect::<Result<_,_>>()?;
 drop(st);
 if allocations.is_empty(){return Err("Phiên lịch không có Project Task liên kết".into());}
 if duration<(allocations.len() as i64){return Err("Thời lượng quá ngắn cho số Micro Task trong phiên".into());}
 let total=allocations.iter().map(|x|x.1.max(0)).sum::<i64>().max(1);
 let mut next:Vec<i64>=allocations.iter().map(|x|(x.1.max(0)*duration)/total).collect();
 for value in &mut next{*value=(*value).max(1);}
 let mut sum=next.iter().sum::<i64>();
 if sum>duration{
  let mut i=next.len();
  while sum>duration&&i>0{i-=1;if next[i]>1{next[i]-=1;sum-=1;}}
 }
 if sum<duration{next[0]+=duration-sum;}
 for ((task_id,_),minutes) in allocations.iter().zip(next.iter()){
  tx.execute("UPDATE schedule_session_tasks SET minutes=?1 WHERE session_id=?2 AND task_id=?3",
   rusqlite::params![minutes,id,task_id]).map_err(|e|e.to_string())?;
 }
 let now=crate::db::now_ms();
 let changed=tx.execute("UPDATE schedule_sessions SET start_time=?1,end_time=?2,duration_minutes=?3,source='manual',locked=1,updated_at=?4 WHERE id=?5 AND deleted=0",
  rusqlite::params![start_time,end_time,duration,now,id]).map_err(|e|e.to_string())?;
 if changed==0{return Err("Không tìm thấy phiên lịch".into());}
 tx.commit().map_err(|e|e.to_string())?;
 Ok(())
}
pub fn delete_session(sh:&Shared,id:&str)->Result<(),String>{
 let (day,start):(String,String)={let conn=lock_db(sh);conn.query_row("SELECT day,start_time FROM schedule_sessions WHERE id=?1 AND deleted=0",[id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"Không tìm thấy phiên lịch")?};
 let today=planner::date_string(0);let now=chrono::Local::now().format("%H:%M").to_string();
 if day<today||(day==today&&start<=now){return Err("Không thể xóa phiên đã bắt đầu hoặc thuộc ngày trong quá khứ".into());}
 let conn=lock_db(sh);
 let changed=conn.execute("UPDATE schedule_sessions SET deleted=1,source='manual',locked=1,updated_at=?1 WHERE id=?2 AND deleted=0",
  rusqlite::params![crate::db::now_ms(),id]).map_err(|e|e.to_string())?;
 if changed==0{return Err("Không tìm thấy phiên lịch".into());}
 Ok(())
}

pub fn update_session_notes(sh:&Shared,id:&str,outcome:&str,notes:&str,followup_task_id:Option<&str>)->Result<(),String>{
    if outcome.len()>4000 || notes.len()>8000 { return Err("Kết quả hoặc ghi chú quá dài".into()); }
    let conn=lock_db(sh);
    let project:String=conn.query_row(
        "SELECT COALESCE(t.section,'') FROM schedule_sessions ss JOIN schedule_session_tasks st ON st.session_id=ss.id JOIN tasks t ON t.id=st.task_id WHERE ss.id=?1 AND ss.deleted=0 LIMIT 1",
        [id],|r|r.get(0)).map_err(|_|"Không tìm thấy phiên lịch có task Project")?;
    if let Some(next_id)=followup_task_id.filter(|v|!v.is_empty()){
        let next_project:String=conn.query_row("SELECT section FROM tasks WHERE id=?1 AND deleted=0",[next_id],|r|r.get(0)).map_err(|_|"Không tìm thấy task liên kết")?;
        if project.is_empty() || next_project!=project { return Err("Task liên kết phải nằm trong cùng Project".into()); }
    }
    let changed=conn.execute("UPDATE schedule_sessions SET outcome=?1,notes=?2,followup_task_id=?3,updated_at=?4 WHERE id=?5 AND deleted=0",
        rusqlite::params![outcome.trim(),notes.trim(),followup_task_id.filter(|v|!v.is_empty()),crate::db::now_ms(),id]).map_err(|e|e.to_string())?;
    if changed==0{return Err("Không tìm thấy phiên lịch".into());}
    Ok(())
}

pub fn list_sessions(sh:&Shared,day:&str)->Result<Vec<StoredSession>,String>{
    NaiveDate::parse_from_str(day,"%Y-%m-%d").map_err(|_|"Ngày không hợp lệ")?;
    let conn=lock_db(sh);
    let mut st=conn.prepare("SELECT ss.id,ss.task_id,COALESCE(t.title,''),ss.day,ss.start_time,ss.end_time,ss.duration_minutes,ss.source,ss.locked,ss.done,ss.outcome,ss.notes,ss.followup_task_id,ss.reminder_time,ss.repeat_time FROM schedule_sessions ss LEFT JOIN tasks t ON t.id=ss.task_id WHERE ss.day=?1 AND ss.deleted=0 ORDER BY ss.start_time,ss.id").map_err(|e|e.to_string())?;
    let rows=st.query_map([day],|r|Ok((r.get::<_,String>(0)?,r.get::<_,Option<String>>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,i64>(6)?,r.get::<_,String>(7)?,r.get::<_,i64>(8)?,r.get::<_,i64>(9)?,r.get::<_,String>(10)?,r.get::<_,String>(11)?,r.get::<_,Option<String>>(12)?,r.get::<_,String>(13)?,r.get::<_,i64>(14)?))).map_err(|e|e.to_string())?;
    let mut out=Vec::new();
    for row in rows {
        let (id,task_id,title,day,start_time,end_time,duration_minutes,source,locked,done,outcome,notes,followup_task_id,reminder_time,repeat_time)=row.map_err(|e|e.to_string())?;
        let mut links=conn.prepare("SELECT sst.task_id,t.title,sst.minutes,t.section FROM schedule_session_tasks sst JOIN tasks t ON t.id=sst.task_id WHERE sst.session_id=?1 ORDER BY t.title").map_err(|e|e.to_string())?;
        let task_rows=links.query_map([&id],|r|Ok(TaskAllocation{task_id:r.get(0)?,title:r.get(1)?,minutes:r.get(2)?,section:r.get(3)?})).map_err(|e|e.to_string())?;
        let tasks=task_rows.map(|r|r.map_err(|e|e.to_string())).collect::<Result<Vec<_>,_>>()?;
        out.push(StoredSession{id,task_id,title,day,start_time,end_time,duration_minutes,source,locked:locked!=0,done:done!=0,outcome,notes,followup_task_id,reminder_time,repeat_time:repeat_time!=0,tasks});
    }
    Ok(out)
}

#[cfg(test)]
mod tests{
 use super::*;
 fn task(category:&str,rank:i64,due:&str,id:&str)->Task{Task{id:id.into(),title:id.into(),estimate:30,work_category:category.into(),project_rank:rank,min_session:25,max_session:60,max_per_day:1,section:String::new(),start_date:String::new(),due_date:due.into(),sort_order:0,created_at:0}}
 #[test]fn task_order_prefers_impact_then_project_rank_then_deadline(){
  let mut tasks=vec![task("reactive",1,"2026-12-26","reactive"),task("proactive",8,"2026-12-30","project-low"),task("proactive",2,"2026-12-30","project-high"),task("proactive",2,"2026-12-27","deadline")];
  tasks.sort_by(task_order);
  assert_eq!(tasks.iter().map(|t|t.id.as_str()).collect::<Vec<_>>(),vec!["deadline","project-high","project-low","reactive"]);
 }
 #[test]fn per_slot_context_overrides_default_and_preserves_conservative_locks(){
  let choices=vec![SlotChoice{start_time:"09:00".into(),end_time:"10:30".into(),context:"outside".into()}];
  assert_eq!(context_ranges(540,630,"home",false,&choices,Some("home")),vec![]);
  assert_eq!(context_ranges(540,630,"outside",false,&choices,Some("home")),vec![(540,630)]);
  assert_eq!(context_ranges(480,660,"home",true,&choices,None),vec![(480,540),(630,660)]);
  assert_eq!(context_ranges(480,660,"any",false,&choices,None),vec![(480,660)]);
 }
 #[test]fn clock_parser_rejects_invalid_and_accepts_valid_times(){assert_eq!(clock_minutes("09:30"),Some(570));assert_eq!(clock_minutes("23:59"),Some(1439));assert_eq!(clock_minutes("24:00"),None);assert_eq!(clock_minutes("9:60"),None);assert_eq!(clock_minutes("09:30:00"),None);assert!(valid_session_reminder("before:60"));assert!(valid_session_reminder("before:15"));assert!(valid_session_reminder("before:5"));assert!(!valid_session_reminder("before:999"));}
 #[test]fn subtract_splits_slot(){let mut v=vec![(480,720)];subtract(&mut v,540,600);assert_eq!(v,vec![(480,540),(600,720)]);}
 #[test]fn time_validation(){assert_eq!(parse_time("25:00"),None);assert_eq!(parse_time("10:30"),Some(630));}
 #[test]fn replacement_preserves_original_capacity(){
  let mut v=vec![Window{start:540,end:720,kind:"flexible".into(),allowed:vec!["flexible".into()],capacity:90}];
  replace_window(&mut v,600,660);
  assert_eq!(v.iter().map(|w|w.capacity).sum::<i64>(),90);
  assert_eq!(v.len(),2);
 }
 #[test]fn category_permission_is_independent_of_window_focus_type(){
  let t=Task{id:"1".into(),title:"x".into(),estimate:60,work_category:"reactive".into(),project_rank:5,min_session:25,max_session:180,max_per_day:0,section:String::new(),start_date:String::new(),due_date:String::new(),sort_order:0,created_at:0};
  let w=Window{start:480,end:600,kind:"passive".into(),allowed:vec!["proactive".into()],capacity:120};
  assert!(!task_fits(&t,&w));
 }
 #[test]fn availability_types_are_four_and_old_values_map_to_micro(){
  for kind in ["deep_work","micro","passive","locked"]{
   let w=window(&serde_json::json!({"start_time":"09:00","end_time":"10:00","availability_type":kind,"allowed_task_types":["active"]})).unwrap();
   assert_eq!(w.kind,kind);
  }
  for legacy in ["flexible","low_focus"]{
   let w=window(&serde_json::json!({"start_time":"09:00","end_time":"10:00","availability_type":legacy,"allowed_task_types":["active"]})).unwrap();
   assert_eq!(w.kind,"micro");
  }
 }
 #[test]fn flexible_minimum_session_respects_user_value(){
  let t=Task{id:"1".into(),title:"x".into(),estimate:20,work_category:"reactive".into(),project_rank:5,min_session:10,max_session:180,max_per_day:0,section:String::new(),start_date:String::new(),due_date:String::new(),sort_order:0,created_at:0};
  assert_eq!(minimum_session(&t),10);
 }
 #[test]fn flexible_work_never_creates_a_short_final_fragment(){
  assert_eq!(flexible_take(60,45,25),35);
  assert_eq!(60-flexible_take(60,45,25),25);
  assert_eq!(flexible_take(20,60,25),0);
  assert_eq!(flexible_take(60,20,25),0);
  assert_eq!(flexible_take(60,60,25),60);
 }
 #[test]fn active_work_prefers_micro_windows(){
  let t=Task{id:"1".into(),title:"x".into(),estimate:15,work_category:"active".into(),project_rank:5,min_session:5,max_session:180,max_per_day:0,section:String::new(),start_date:String::new(),due_date:String::new(),sort_order:0,created_at:0};
  let micro=Window{start:600,end:720,kind:"micro".into(),allowed:vec!["active".into()],capacity:120};
  let flex=Window{start:480,end:600,kind:"flexible".into(),allowed:vec!["active".into()],capacity:120};
  assert!(window_fit_rank(&t,&micro)<window_fit_rank(&t,&flex));
 }
  #[test]fn proposal_validation_rejects_overlaps_and_bad_task_allocations(){
  let make=|start:&str,end:&str,minutes:i64|ProposedSession{start_time:start.into(),end_time:end.into(),duration_minutes:minutes,availability_type:"deep_work".into(),work_category:"proactive".into(),title:"x".into(),tasks:vec![TaskAllocation{task_id:"1".into(),title:"x".into(),minutes,section:String::new()}]};
  assert!(validate_sessions(&[make("09:00","10:00",60),make("09:30","10:30",60)]).is_err());
  assert!(validate_sessions(&[make("09:00","10:00",50)]).is_err());
  assert!(validate_sessions(&[make("09:00","10:00",60)]).is_ok());
 }
 #[test]fn conditional_locks_apply_when_context_is_unknown(){assert!(condition_applies("home",None,true));assert!(!condition_applies("home",None,false));assert!(!condition_applies("home",Some("outside"),true));}
 #[test]fn conditional_windows_require_an_explicit_matching_context(){
  assert!(context_matches("any",None));
  assert!(!context_matches("home",None));
  assert!(context_matches("home",Some("home")));
  assert!(!context_matches("outside",Some("home")));
 }
 #[test]fn legacy_availability_task_types_map_to_work_categories(){
  let w=window(&serde_json::json!({"start_time":"09:00","end_time":"12:00","availability_type":"deep_work","allowed_task_types":["deep_work","micro"]})).unwrap();
  assert!(category_fits("proactive",&w));
  assert!(category_fits("preactive",&w));
  assert!(category_fits("active",&w));
  assert!(!category_fits("reactive",&w));
 }
 #[test]fn locked_windows_never_accept_tasks(){
  let t=Task{id:"1".into(),title:"x".into(),estimate:60,work_category:"reactive".into(),project_rank:5,min_session:25,max_session:180,max_per_day:0,section:String::new(),start_date:String::new(),due_date:String::new(),sort_order:0,created_at:0};
  let w=Window{start:480,end:600,kind:"locked".into(),allowed:vec!["reactive".into()],capacity:120};
  assert!(!task_fits(&t,&w));
 }
  #[test]fn flexible_prefers_flexible_windows_over_premium_focus_windows(){
  let t=Task{id:"1".into(),title:"x".into(),estimate:30,work_category:"reactive".into(),project_rank:5,min_session:25,max_session:180,max_per_day:0,section:String::new(),start_date:String::new(),due_date:String::new(),sort_order:0,created_at:0};
  let deep=Window{start:480,end:600,kind:"deep_work".into(),allowed:vec!["reactive".into()],capacity:120};
  let flex=Window{start:600,end:720,kind:"flexible".into(),allowed:vec!["reactive".into()],capacity:120};
  assert!(task_fits(&t,&deep)&&task_fits(&t,&flex));
  assert!(window_fit_rank(&t,&flex)<window_fit_rank(&t,&deep));
 }
 #[test]fn minimum_session_is_clamped_to_valid_range(){
  let mut t=Task{id:"1".into(),title:"x".into(),estimate:20,work_category:"reactive".into(),project_rank:5,min_session:1,max_session:180,max_per_day:0,section:String::new(),start_date:String::new(),due_date:String::new(),sort_order:0,created_at:0};
  assert_eq!(minimum_session(&t),5); t.min_session=999; assert_eq!(minimum_session(&t),180);
 }
}

#[cfg(test)]
mod horizon_tests {
    use super::*;
    use std::sync::{Mutex,atomic::{AtomicBool,AtomicU8,AtomicU64},Arc};
    fn shared_with_config(config:serde_json::Value)->Shared{
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute("INSERT INTO synced_settings(key,value,updated_at) VALUES('availability.v1',?1,1)",[config.to_string()]).unwrap();
        Shared{state:AtomicU8::new(0),shutdown:AtomicBool::new(false),live:Mutex::new(Default::default()),
            db:Mutex::new(conn),device_id:"test".into(),settings:Default::default(),url_ok:Arc::new(AtomicU64::new(0)),
            url_fail:Arc::new(AtomicU64::new(0)),started_at_ms:0,data_dir:String::new(),config_dir:String::new(),handle:Mutex::new(None)}
    }
    #[test]
    fn includes_tasks_whose_date_window_covers_selected_day(){
        let config=serde_json::json!({"templates":[{"enabled":true,"weekdays":[1,2,3,4,5,6,7],
            "start_time":"09:00","end_time":"12:00","availability_type":"deep_work",
            "allowed_task_types":["proactive"],"condition":"any"}],"exceptions":[]});
        let sh=shared_with_config(config);
        let selected=planner::date_string(1);
        let day_before=planner::date_string(0);
        let day_after=planner::date_string(2);
        let later=planner::date_string(4);
        let db=lock_db(&sh);
        for (id,planned,start,due) in [
            ("range",later.as_str(),day_before.as_str(),day_after.as_str()),
            ("planned_today",selected.as_str(),"",""),
            ("outside_range",later.as_str(),day_after.as_str(),later.as_str()),
        ]{
            db.execute("INSERT INTO tasks(id,device_id,title,est_minutes,planned_date,start_date,due_date,work_category,min_session_minutes,max_session_minutes,max_sessions_per_day,section,created_at,updated_at)
                VALUES(?1,'test',?1,30,?2,?3,?4,'proactive',5,30,0,'',1,1)",rusqlite::params![id,planned,start,due]).unwrap();
        }
        drop(db);
        let result=preview(&sh,PreviewInput{day:selected,context:None,choices:vec![]}).unwrap();
        let ids=result.sessions.iter().flat_map(|s|s.tasks.iter().map(|t|t.task_id.as_str())).collect::<Vec<_>>();
        assert!(ids.contains(&"range"));
        assert!(ids.contains(&"planned_today"));
        assert!(!ids.contains(&"outside_range"));
    }
    #[test]
    fn fixed_thirty_minutes_spans_five_days_without_duplicates(){
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let config=serde_json::json!({"templates":[{"enabled":true,"weekdays":[1,2,3,4,5,6,7],
            "start_time":"09:00","end_time":"11:00","availability_type":"deep_work",
            "allowed_task_types":["proactive"],"condition":"any"}],"exceptions":[]});
        conn.execute("INSERT INTO synced_settings(key,value,updated_at) VALUES('availability.v1',?1,1)",[config.to_string()]).unwrap();
        conn.execute("INSERT INTO tasks(id,device_id,title,est_minutes,planned_date,min_session_minutes,max_session_minutes,max_sessions_per_day,work_category,created_at,updated_at)
            VALUES('book','test','Read',150,'',30,30,1,'proactive',1,1)",[]).unwrap();
        let sh=Shared{state:AtomicU8::new(0),shutdown:AtomicBool::new(false),live:Mutex::new(Default::default()),
            db:Mutex::new(conn),device_id:"test".into(),settings:Default::default(),url_ok:Arc::new(AtomicU64::new(0)),
            url_fail:Arc::new(AtomicU64::new(0)),started_at_ms:0,data_dir:String::new(),config_dir:String::new(),handle:Mutex::new(None)};
        let input=||HorizonInput{day:planner::date_string(1),days:5,context:None};
        let p=preview_horizon(&sh,input()).unwrap();
        assert!(p.remaining.is_empty());
        for day in p.previews{assert_eq!(day.sessions.len(),1);assert_eq!(day.sessions[0].duration_minutes,30);}
        assert_eq!(apply_horizon(&sh,input()).unwrap().sessions_created,5);
        assert_eq!(apply_horizon(&sh,input()).unwrap().sessions_created,0);
        let id:String=lock_db(&sh).query_row("SELECT id FROM schedule_sessions LIMIT 1",[],|r|r.get(0)).unwrap();
        set_session_done(&sh,&id,true).unwrap();
        let completed:i64=lock_db(&sh).query_row("SELECT SUM(t.minutes) FROM schedule_session_tasks t JOIN schedule_sessions s ON s.id=t.session_id WHERE s.done=1",[],|r|r.get(0)).unwrap();
        assert_eq!(completed,30);
        lock_db(&sh).execute("UPDATE schedule_sessions SET day=?1,done=0 WHERE id=?2",
            rusqlite::params![planner::date_string(-1),id]).unwrap();
        lock_db(&sh).execute("UPDATE tasks SET done=0,status='todo' WHERE id='book'", []).unwrap();
        assert_eq!(apply_horizon(&sh,input()).unwrap().sessions_created,1);
    }
}

#[cfg(test)]
mod daily_repeat_tests {
    use super::*;
    use std::sync::{atomic::{AtomicBool,AtomicU8,AtomicU64},Arc,Mutex};

    #[test]
    fn daily_repeat_precreates_occurrences_through_project_due_date_and_logs_comments(){
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let first=(chrono::Local::now().date_naive()+chrono::Duration::days(2)).format("%Y-%m-%d").to_string();
        let due=(chrono::Local::now().date_naive()+chrono::Duration::days(4)).format("%Y-%m-%d").to_string();
        conn.execute("INSERT INTO tasks(id,device_id,title,planned_date,section,due_date,created_at,updated_at) VALUES('repeat-task','test','Study','', 'English',?1,1,1)",[&due]).unwrap();
        let sh=Shared{state:AtomicU8::new(0),shutdown:AtomicBool::new(false),live:Mutex::new(Default::default()),db:Mutex::new(conn),device_id:"test".into(),settings:Default::default(),url_ok:Arc::new(AtomicU64::new(0)),url_fail:Arc::new(AtomicU64::new(0)),started_at_ms:0,data_dir:String::new(),config_dir:String::new(),handle:Mutex::new(None)};
        let ids=create_manual_session(&sh,"repeat-task",&first,"10:00","10:30","daily").unwrap();
        assert_eq!(ids.len(),3);
        update_session_notes(&sh,&ids[0],"Completed chapter","Review examples",None).unwrap();
        set_session_done(&sh,&ids[0],true).unwrap();
        let conn=lock_db(&sh);
        let done:i64=conn.query_row("SELECT done FROM tasks WHERE id='repeat-task'",[],|r|r.get(0)).unwrap();
        assert_eq!(done,0,"a Daily occurrence must not close its Project task");
        let (comment_day,comment_time,comment):(String,String,String)=conn.query_row("SELECT day,start_time,outcome FROM schedule_sessions WHERE id=?1",[&ids[0]],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!(comment_day,first);
        assert_eq!(comment_time,"10:00");
        assert_eq!(comment,"Completed chapter");
        assert!(comment.contains("Completed chapter"));
        let open_sessions:i64=conn.query_row("SELECT COUNT(*) FROM schedule_sessions WHERE task_id='repeat-task' AND deleted=0 AND done=0",[],|r|r.get(0)).unwrap();
        assert_eq!(open_sessions,2,"future occurrences exist before today's session is completed");
    }
}
