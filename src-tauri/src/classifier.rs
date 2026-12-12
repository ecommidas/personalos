//! Rule Engine: đọc quy tắc từ SQLite và phân loại (ứng dụng, tiêu đề) vào nhóm công việc.
//! Quy tắc có độ ưu tiên nhỏ hơn được xét trước; quy tắc đầu tiên khớp sẽ thắng.
use regex::{Regex, RegexBuilder};
use rusqlite::Connection;
use crate::urlutil;
use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct Category {
    pub id: String,
    pub name: String,
    pub color: String,
    pub kind: String,
}

enum Matcher {
    Contains(String),
    Equals(String),
    Re(Regex),
}

struct Rule {
    field: String,
    matcher: Matcher,
    category_id: String,
}

pub struct Classifier {
    rules: Vec<Rule>,
}

impl Classifier {
    pub fn load(conn: &Connection) -> Self {
        let mut rules = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT match_field, match_type, pattern, category_id FROM classification_rules
             WHERE enabled=1 AND deleted=0 AND category_id IS NOT NULL
             ORDER BY priority ASC, created_at ASC, id ASC",
        ) {
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            });
            if let Ok(rows) = rows {
                for (field, kind, pattern, category_id) in rows.flatten() {
                    let matcher = match kind.as_str() {
                        "equals" => Matcher::Equals(pattern.to_lowercase()),
                        "regex" => match RegexBuilder::new(&pattern).case_insensitive(true).build() {
                            Ok(re) => Matcher::Re(re),
                            Err(_) => continue,
                        },
                        _ => Matcher::Contains(pattern.to_lowercase()),
                    };
                    rules.push(Rule { field, matcher, category_id });
                }
            }
        }
        Classifier { rules }
    }

    /// Trả về id nhóm công việc, hoặc None nếu chưa có quy tắc nào khớp.
    pub fn classify(&self, app: &str, title: &str, url: Option<&str>) -> Option<String> {
        let app_l = app.to_lowercase();
        let title_l = title.to_lowercase();
        let domain = url.and_then(urlutil::domain_of);
        for r in &self.rules {
            let hay: &str = match r.field.as_str() {
                "app" => &app_l,
                "title" => &title_l,
                "domain" => match &domain {
                    Some(d) => d,
                    None => continue,
                },
                _ => continue,
            };
            let hit = match &r.matcher {
                Matcher::Contains(p) => hay.contains(p.as_str()),
                // Với tên miền, "equals" khớp cả tên miền con (app.opensea.io khớp opensea.io).
                Matcher::Equals(p) if r.field == "domain" => hay == p.as_str() || hay.ends_with(&format!(".{p}")),
                Matcher::Equals(p) => hay == p.as_str(),
                Matcher::Re(re) => re.is_match(hay),
            };
            if hit {
                return Some(r.category_id.clone());
            }
        }
        None
    }
}

pub fn load_categories(conn: &Connection) -> Vec<Category> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, name, COALESCE(color,'#9aa7a3'), kind FROM work_categories WHERE deleted=0 ORDER BY sort_order, name",
    ) {
        let rows = stmt.query_map([], |r| {
            Ok(Category {
                id: r.get(0)?,
                name: r.get(1)?,
                color: r.get(2)?,
                kind: r.get(3)?,
            })
        });
        if let Ok(rows) = rows {
            out.extend(rows.flatten());
        }
    }
    out
}
