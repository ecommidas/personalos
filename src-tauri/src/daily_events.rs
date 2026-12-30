//! Daily Event: hoạt động một lần, độc lập với Routine và Project Task.
use crate::{agent::{lock_db, Shared}, db};
use chrono::NaiveDate;
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub struct DailyEventDto {
    pub id: String, pub day: String, pub start_time: String, pub end_time: String,
    pub title: String, pub details: String, pub project_task_id: Option<String>,
    pub color_key: String, pub done: bool,
}
#[derive(Deserialize, Clone)]
pub struct DailyEventInput {
    pub id: Option<String>, pub day: String, pub start_time: String, pub end_time: String,
    pub title: String, pub details: Option<String>, pub project_task_id: Option<String>,
    pub color_key: Option<String>, pub done: Option<bool>,
}
pub fn is_availability_event(e:&DailyEventDto)->bool {
    e.id.starts_with(&format!("av:{}:",e.day)) && e.details.starts_with("personalos:availability:v1:")
}
fn valid_time(s:&str)->bool {
    let p:Vec<&str>=s.split(':').collect();
    p.len()==2 && p[0].parse::<u8>().map_or(false,|h|h<24) && p[1].parse::<u8>().map_or(false,|m|m<60)
}
fn validate(x:&DailyEventInput)->Result<(),String>{
    if NaiveDate::parse_from_str(&x.day,"%Y-%m-%d").is_err(){return Err("Ngày không hợp lệ".into());}
    if !valid_time(&x.start_time)||!(valid_time(&x.end_time)||x.end_time=="24:00")||x.start_time>=x.end_time{return Err("Khung giờ không hợp lệ (giờ kết thúc phải sau giờ bắt đầu)".into());}
    if x.title.trim().is_empty()||x.title.chars().count()>160{return Err("Tên công việc phải từ 1 đến 160 ký tự".into());}
    if x.details.as_deref().unwrap_or("").chars().count()>10000{return Err("Chi tiết quá dài".into());}
    if !["","blue","red","green","white","yellow"].contains(&x.color_key.as_deref().unwrap_or("")){return Err("Nhóm màu không hợp lệ".into());}
    Ok(())
}
pub fn list_day(sh:&Shared,day:&str)->Result<Vec<DailyEventDto>,String>{
    if NaiveDate::parse_from_str(day,"%Y-%m-%d").is_err(){return Err("Ngày không hợp lệ".into());}
    let conn=lock_db(sh);
    let mut st=conn.prepare("SELECT id,day,start_time,end_time,title,details,project_task_id,color_key,done FROM daily_events WHERE day=?1 AND deleted=0 ORDER BY start_time,title").map_err(|e|e.to_string())?;
    let rows=st.query_map([day],|r|Ok(DailyEventDto{id:r.get(0)?,day:r.get(1)?,start_time:r.get(2)?,end_time:r.get(3)?,title:r.get(4)?,details:r.get(5)?,project_task_id:r.get(6)?,color_key:r.get(7)?,done:r.get::<_,i64>(8)?!=0})).map_err(|e|e.to_string())?;
    rows.map(|r|r.map_err(|e|e.to_string())).collect()
}
pub fn save_many(sh:&Shared,items:Vec<DailyEventInput>)->Result<usize,String>{
    save_items(sh,items,None)
}
pub fn sync_availability(sh:&Shared,day:&str,items:Vec<DailyEventInput>)->Result<usize,String>{
    if NaiveDate::parse_from_str(day,"%Y-%m-%d").is_err(){return Err("Ngày không hợp lệ".into());}
    let prefix=format!("av:{day}:");
    let mut ids=std::collections::HashSet::new();
    for x in &items {
        let id=x.id.as_deref().unwrap_or("");
        if x.day!=day||!id.starts_with(&prefix)||id.len()<=prefix.len()||!ids.insert(id.to_string()) {
            return Err("Mã lịch sinh hoạt không hợp lệ".into());
        }
    }
    save_items(sh,items,Some((day,prefix)))
}
fn save_items(sh:&Shared,mut items:Vec<DailyEventInput>,source:Option<(&str,String)>)->Result<usize,String>{
    if items.is_empty()&&source.is_none(){return Ok(0);}
    if items.len()>500{return Err("Mỗi lần import tối đa 500 dòng".into());}
    for x in &items{validate(x)?;}
    let conn=lock_db(sh);
    let tx=conn.unchecked_transaction().map_err(|e|e.to_string())?;
    let now=db::now_ms();
    if let Some((day,prefix))=&source {
        let mut statement=tx.prepare("SELECT id,done FROM daily_events WHERE day=?1 AND substr(id,1,length(?2))=?2 AND deleted=0").map_err(|e|e.to_string())?;
        let existing:Vec<(String,bool)>=statement.query_map(params![day,prefix],|r|Ok((r.get(0)?,r.get::<_,i64>(1)?!=0)))
            .map_err(|e|e.to_string())?.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
        drop(statement);
        for (id,done) in existing {
            if let Some(item)=items.iter_mut().find(|x|x.id.as_deref()==Some(id.as_str())) {item.done=Some(done);}
            else {tx.execute("UPDATE daily_events SET deleted=1,updated_at=?1 WHERE id=?2",params![now,id]).map_err(|e|e.to_string())?;}
        }
        // Adopt older manually imported copies only when both title and time match.
        for item in &mut items {
            let mut legacy=tx.prepare("SELECT id,done FROM daily_events WHERE day=?1 AND start_time=?2 AND end_time=?3 AND title=?4 AND deleted=0 AND substr(id,1,length(?5))<>?5")
                .map_err(|e|e.to_string())?;
            let copies:Vec<(String,bool)>=legacy.query_map(params![day,item.start_time,item.end_time,item.title.trim(),prefix],
                |r|Ok((r.get(0)?,r.get::<_,i64>(1)?!=0))).map_err(|e|e.to_string())?
                .collect::<Result<_,_>>().map_err(|e|e.to_string())?;
            drop(legacy);
            for (id,done) in copies {
                if item.done.is_none(){item.done=Some(done);}
                tx.execute("UPDATE daily_events SET deleted=1,updated_at=?1 WHERE id=?2",params![now,id]).map_err(|e|e.to_string())?;
            }
        }
    }
    for x in &items{
        if let Some(task)=&x.project_task_id{
            let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE id=?1 AND deleted=0)",[task],|r|r.get(0)).map_err(|e|e.to_string())?;
            if !exists{return Err(format!("Không tìm thấy Project Task liên kết: {task}"));}
        }
        let id=x.id.clone().filter(|s|!s.is_empty()).unwrap_or_else(||uuid::Uuid::new_v4().to_string());
        tx.execute("INSERT INTO daily_events(id,device_id,day,start_time,end_time,title,details,project_task_id,color_key,done,done_at,deleted,created_at,updated_at)
          VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,CASE WHEN ?10=1 THEN ?11 ELSE NULL END,0,?11,?11)
          ON CONFLICT(id) DO UPDATE SET day=excluded.day,start_time=excluded.start_time,end_time=excluded.end_time,title=excluded.title,details=excluded.details,project_task_id=excluded.project_task_id,color_key=excluded.color_key,done=excluded.done,done_at=excluded.done_at,deleted=0,updated_at=excluded.updated_at",
          params![id,sh.device_id,x.day,x.start_time,x.end_time,x.title.trim(),x.details.as_deref().unwrap_or(""),x.project_task_id.as_deref(),x.color_key.as_deref().unwrap_or(""),x.done.unwrap_or(false) as i64,now]).map_err(|e|e.to_string())?;
    }
    tx.commit().map_err(|e|e.to_string())?;
    Ok(items.len())
}
pub fn set_done(sh:&Shared,id:&str,done:bool)->Result<(),String>{
    let conn=lock_db(sh);let now=db::now_ms();
    let n=conn.execute("UPDATE daily_events SET done=?1,done_at=CASE WHEN ?1=1 THEN ?2 ELSE NULL END,updated_at=?2 WHERE id=?3 AND deleted=0",params![done as i64,now,id]).map_err(|e|e.to_string())?;
    if n==0{return Err("Daily Event không tồn tại".into());} Ok(())
}
pub fn delete(sh:&Shared,id:&str)->Result<(),String>{
    let conn=lock_db(sh);conn.execute("UPDATE daily_events SET deleted=1,updated_at=?1 WHERE id=?2",params![db::now_ms(),id]).map_err(|e|e.to_string())?;Ok(())
}
