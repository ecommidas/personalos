//! Rule Engine: quy tắc đọc từ SQLite, mỗi quy tắc có 1 hoặc 2 điều kiện (VÀ).
//! Quy tắc có độ ưu tiên nhỏ hơn được xét trước; cùng ưu tiên thì quy tắc sửa gần nhất thắng.
//! Mỗi điều kiện nhận nhiều giá trị (mỗi dòng một giá trị, khớp một trong các giá trị).
use crate::urlutil;
use regex::{Regex, RegexBuilder};
use rusqlite::Connection;
use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct Category {
    pub id: String,
    pub name: String,
    pub color: String,
    pub kind: String,
}

pub const FIELDS: [&str; 4] = ["app", "title", "domain", "url"];
pub const TYPES: [&str; 4] = ["contains", "equals", "starts_with", "regex"];

enum Matcher {
    Contains(String),
    Equals(String),
    StartsWith(String),
    Re(Regex),
}

/// Một điều kiện có thể có nhiều giá trị (mỗi dòng một giá trị): khớp một trong các giá trị là đạt.
pub struct Cond {
    field: String,
    matchers: Vec<Matcher>,
}

/// Dữ liệu của một hoạt động, chuẩn bị sẵn để so khớp.
pub struct Ctx {
    app: String,
    title: String,
    url: Option<String>,
    domain: Option<String>,
}

impl Ctx {
    pub fn new(app: &str, title: &str, url: Option<&str>) -> Self {
        Ctx {
            app: app.to_lowercase(),
            title: title.to_lowercase(),
            url: url.map(|u| u.to_lowercase()),
            domain: url.and_then(urlutil::domain_of),
        }
    }
}

/// Người dùng hay dán nguyên URL: bỏ scheme, "www." và dấu "/" cuối cho nhất quán với dữ liệu đã lưu.
fn clean_url_pattern(p: &str) -> String {
    let p = p.trim().to_lowercase();
    let p = p.strip_prefix("https://").or_else(|| p.strip_prefix("http://")).unwrap_or(&p);
    let p = p.strip_prefix("www.").unwrap_or(p);
    p.trim_end_matches('/').to_string()
}

pub fn compile_cond(field: &str, mtype: &str, pattern: &str) -> Result<Cond, String> {
    if !FIELDS.contains(&field) {
        return Err(format!("Trường không hợp lệ: {field}"));
    }
    if !TYPES.contains(&mtype) {
        return Err(format!("Kiểu khớp không hợp lệ: {mtype}"));
    }
    let alts: Vec<&str> = pattern.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    if alts.is_empty() {
        return Err("Mẫu khớp không được để trống".into());
    }
    let mut matchers = Vec::new();
    for p in alts {
        let norm = match field {
            "url" => clean_url_pattern(p),
            "domain" => clean_url_pattern(p).split('/').next().unwrap_or("").to_string(),
            _ => p.to_lowercase(),
        };
        matchers.push(match mtype {
            "equals" => Matcher::Equals(norm),
            "starts_with" => Matcher::StartsWith(norm),
            "regex" => Matcher::Re(
                RegexBuilder::new(p)
                    .case_insensitive(true)
                    .build()
                    .map_err(|e| format!("Regex không hợp lệ ({p}): {e}"))?,
            ),
            _ => Matcher::Contains(norm),
        });
    }
    Ok(Cond { field: field.to_string(), matchers })
}

impl Cond {
    fn hit(&self, ctx: &Ctx) -> bool {
        let hay: &str = match self.field.as_str() {
            "app" => &ctx.app,
            "title" => &ctx.title,
            "domain" => match &ctx.domain {
                Some(d) => d,
                None => return false,
            },
            "url" => match &ctx.url {
                Some(u) => u,
                None => return false,
            },
            _ => return false,
        };
        self.matchers.iter().any(|m| match m {
            Matcher::Contains(p) => hay.contains(p.as_str()),
            // Với tên miền, "equals" khớp cả tên miền con (app.opensea.io khớp opensea.io).
            Matcher::Equals(p) if self.field == "domain" => hay == p.as_str() || hay.ends_with(&format!(".{p}")),
            Matcher::Equals(p) => hay == p.as_str(),
            Matcher::StartsWith(p) => hay.starts_with(p.as_str()),
            Matcher::Re(re) => re.is_match(hay),
        })
    }
}

pub struct CompiledRule {
    c1: Cond,
    c2: Option<Cond>,
}

impl CompiledRule {
    pub fn matches(&self, ctx: &Ctx) -> bool {
        self.c1.hit(ctx) && self.c2.as_ref().map(|c| c.hit(ctx)).unwrap_or(true)
    }
}

pub fn compile_rule(
    f1: &str,
    t1: &str,
    p1: &str,
    f2: Option<&str>,
    t2: Option<&str>,
    p2: Option<&str>,
) -> Result<CompiledRule, String> {
    let c1 = compile_cond(f1, t1, p1)?;
    let present = |s: Option<&str>| s.map(|x| !x.trim().is_empty()).unwrap_or(false);
    let c2 = if present(f2) || present(t2) || present(p2) {
        if !(present(f2) && present(t2) && present(p2)) {
            return Err("Điều kiện thứ hai chưa đủ trường, kiểu khớp và mẫu".into());
        }
        Some(compile_cond(f2.unwrap(), t2.unwrap(), p2.unwrap())?)
    } else {
        None
    };
    Ok(CompiledRule { c1, c2 })
}

pub struct Classifier {
    rules: Vec<(CompiledRule, String, Option<String>)>,
    projects:Vec<(usize,Regex,String,String)>,
}

impl Classifier {
    pub fn load(conn: &Connection) -> Self {
        let mut rules = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT match_field, match_type, pattern, match_field2, match_type2, pattern2, category_id, project_name
             FROM classification_rules
             WHERE enabled=1 AND deleted=0 AND category_id IS NOT NULL
             ORDER BY priority ASC, updated_at DESC, id ASC",
        ) {
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<String>>(7)?,
                ))
            });
            if let Ok(rows) = rows {
                for (f1, t1, p1, f2, t2, p2, cat, project) in rows.flatten() {
                    if let Ok(rule) = compile_rule(&f1, &t1, &p1, f2.as_deref(), t2.as_deref(), p2.as_deref()) {
                        rules.push((rule, cat, project));
                    }
                }
            }
        }
        let mut projects=Vec::new();
        if let Ok(links)=crate::planner::project_topics(conn){
            let categories:std::collections::HashSet<String>=load_categories(conn).into_iter().map(|c|c.id).collect();
            for (name,category) in links {
                if name.trim().is_empty()||!categories.contains(&category){continue;}
                // Short names only match the whole title to avoid accidental matches.
                let escaped=regex::escape(&name);
                let pattern=if name.chars().count()<3{format!("^{escaped}$")}else{format!(r"(?:^|[^\p{{L}}\p{{N}}_]){escaped}(?:$|[^\p{{L}}\p{{N}}_])")};
                if let Ok(re)=RegexBuilder::new(&pattern).case_insensitive(true).build(){
                    projects.push((name.chars().count(),re,name,category));
                }
            }
        }
        projects.sort_by(|a,b|b.0.cmp(&a.0));
        Classifier { rules,projects }
    }

    /// Trả về id nhóm công việc, hoặc None nếu chưa có quy tắc nào khớp.
    pub fn project_for_title(&self,title:&str)->Option<(&str,&str)>{
        let mut matches=self.projects.iter().filter(|(_,re,_,_)|re.is_match(title.trim()));
        let (length,_,name,category)=matches.next()?;
        if matches.any(|(n,_,other,_)|n==length&&other!=name){return None;}
        Some((name.as_str(),category.as_str()))
    }
    pub fn classify(&self, app: &str, title: &str, url: Option<&str>) -> Option<String> {
        let ctx = Ctx::new(app, title, url);
        if let Some((_, category, _))=self.rules.iter().find(|(r, _, _)|r.matches(&ctx)){return Some(category.clone());}
        self.project_for_title(title).map(|(_,category)|category.to_string())
    }
    pub fn project_for_activity(&self, app:&str, title:&str, url:Option<&str>)->Option<(&str,&str)> {
        let ctx=Ctx::new(app,title,url);
        if let Some((_,category,Some(project)))=self.rules.iter().find(|(rule,_,project)|project.is_some()&&rule.matches(&ctx)){
            return Some((project.as_str(),category.as_str()));
        }
        self.project_for_title(title)
    }
}

pub fn load_categories(conn: &Connection) -> Vec<Category> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, name, COALESCE(color,'#9aa7a3'), kind FROM work_categories WHERE deleted=0 ORDER BY sort_order, name",
    ) {
        let rows = stmt.query_map([], |r| {
            Ok(Category { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, kind: r.get(3)? })
        });
        if let Ok(rows) = rows {
            out.extend(rows.flatten());
        }
    }
    out
}

#[cfg(test)]
mod project_topic_tests {
    use super::*;
    #[test]
    fn linked_project_names_match_titles_without_domain_guessing(){
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT);
          CREATE TABLE classification_rules(id TEXT,match_field TEXT,match_type TEXT,pattern TEXT,match_field2 TEXT,match_type2 TEXT,pattern2 TEXT,category_id TEXT,project_name TEXT,enabled INTEGER,deleted INTEGER,priority INTEGER,updated_at INTEGER);
          CREATE TABLE work_categories(id TEXT,name TEXT,color TEXT,kind TEXT,sort_order INTEGER,deleted INTEGER);
          INSERT INTO work_categories VALUES('topic','Development','#123456','valuable',0,0);
          INSERT INTO classification_rules VALUES('r1','domain','equals','example.com',NULL,NULL,NULL,'topic','PersonalOS',1,0,10,1);
          INSERT INTO synced_settings VALUES('project_topics.v1','{\"PersonalOS\":\"topic\"}');").unwrap();
        let clf=Classifier::load(&conn);
        assert_eq!(clf.classify("editor","PersonalOS - editor",None).as_deref(),Some("topic"));
        assert_eq!(clf.project_for_activity("browser","Project dashboard",Some("https://example.com/home")).map(|x|x.0),Some("PersonalOS"));
        assert_eq!(clf.project_for_title("personalos: source").map(|x|x.0),Some("PersonalOS"));
        assert!(clf.project_for_title("otherpersonalos").is_none());
        assert!(clf.classify("browser","Other page",Some("https://personalos.example")).is_none());
    }
}
