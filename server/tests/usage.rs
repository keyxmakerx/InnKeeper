//! What is written down about how much people use the global services, and who sees it.

#[allow(dead_code)]
mod common;

use common::{
    Browser, Inn, User, inn,
    service::{self, chat_body, offer, picture_body, request, request_to},
    set_up_admin, user,
};
use http_body_util::BodyExt;
use inn_protocol::{ModelPurpose, OfferedModel, ProviderKind};
use innkeeper_server::relay::usage;
use serde_json::{Value, json};
use tower::ServiceExt;

const REPLY: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"Tea.\"},\"finish_reason\":\"stop\"}],\
                     \"usage\":{\"prompt_tokens\":30,\"completion_tokens\":12}}\n\ndata: [DONE]\n\n";

/// The week that a day belongs to, as in the server.
const WEEK: &str = "(CAST(strftime('%s', 'now') AS INTEGER) / 86400 + 3) / 7";

async fn number(inn: &Inn, query: &'static str) -> i64 {
    sqlx::query_scalar(query).fetch_one(&inn.db).await.unwrap()
}

/// Asks, and waits until it was counted.
async fn say(inn: &Inn, user: &User, model: &OfferedModel) {
    let before = number(inn, "SELECT coalesce(sum(requests), 0) FROM service_totals").await;
    let asked = request(user, chat_body(model, "tea"));
    let response = inn.app.clone().oneshot(asked).await.unwrap();
    assert_eq!(response.status(), 200);
    response.into_body().collect().await.unwrap();
    for _ in 0..200 {
        if number(inn, "SELECT coalesce(sum(requests), 0) FROM service_totals").await > before {
            // The row for the user is written right after.
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    panic!("nothing was counted");
}

async fn own(inn: &Inn, user: &User) -> Value {
    let asked = axum::http::Request::get("/api/relay/usage")
        .header("cookie", &user.cookie)
        .body(axum::body::Body::empty())
        .unwrap();
    let response = inn.app.clone().oneshot(asked).await.unwrap();
    assert_eq!(response.status(), 200);
    let body = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&body).unwrap()
}

#[tokio::test]
async fn without_a_limit_nothing_says_who_used_something() {
    let inn = inn(false).await;
    let (ada, ben) = (&user(&inn).await, &user(&inn).await);
    let fake = service::start(200, REPLY.into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    say(&inn, ada, &model).await;
    let kind = ProviderKind::OpenaiCompatible;
    let painter = service::offer_for(&inn, ModelPurpose::Pictures, kind, &fake.address).await;
    let asked = request_to("/api/relay/picture", ada, picture_body(&painter, "tea"));
    let response = inn.app.clone().oneshot(asked).await.unwrap();
    response.into_body().collect().await.unwrap();
    let rows = "SELECT (SELECT count(*) FROM token_usage) + (SELECT count(*) FROM picture_usage)";
    assert_eq!(number(&inn, rows).await, 0);
    assert_eq!(
        own(&inn, ada).await,
        json!({ "tokens": null, "pictures": null })
    );

    // A limit for one person writes down that person alone, from then on.
    let mut db = inn.db.acquire().await.unwrap();
    usage::set_allowance(&mut db, Some(ada.id), Some(100))
        .await
        .unwrap();
    drop(db);
    say(&inn, ada, &model).await;
    say(&inn, ben, &model).await;
    assert_eq!(number(&inn, rows).await, 1);
    let tokens = json!({ "used": 42, "daily": 100 });
    assert_eq!(
        own(&inn, ada).await,
        json!({ "tokens": tokens, "pictures": null })
    );
    assert_eq!(own(&inn, ben).await["tokens"], Value::Null);
}

#[tokio::test]
async fn yesterday_is_deleted() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let fake = service::start(200, REPLY.into()).await;
    service::count_everyone(&inn).await;
    let model = offer(&inn, &fake, "sk-test").await;
    say(&inn, user, &model).await;
    for query in [
        "INSERT INTO token_usage SELECT user_id, day - 1, 1, 1 FROM token_usage",
        "INSERT INTO picture_usage SELECT user_id, day, 1 FROM token_usage",
        "INSERT INTO service_totals SELECT service_id, week - 4, 9, 0 FROM service_totals",
        "INSERT INTO service_totals SELECT service_id, week - 5, 9, 0 FROM service_totals WHERE requests = 1",
    ] {
        sqlx::query(query).execute(&inn.db).await.unwrap();
    }
    usage::purge(&inn.db).await.unwrap();
    for (query, left) in [
        ("SELECT count(*) FROM token_usage", 1),
        ("SELECT count(*) FROM picture_usage", 1),
        ("SELECT count(*) FROM service_totals", 2),
    ] {
        assert_eq!(number(&inn, query).await, left, "{query}");
    }
}

#[tokio::test]
async fn an_admin_sees_finished_weeks_of_everyone_together() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let user = &user(&inn).await;
    let fake = service::start(200, REPLY.into()).await;
    service::count_everyone(&inn).await;
    let model = offer(&inn, &fake, "sk-test").await;
    say(&inn, user, &model).await;
    for (ago, requests) in [(1, 11), (3, 1), (5, 70)] {
        let query = format!(
            "INSERT INTO service_totals SELECT id, {WEEK} - {ago}, {requests}, 0 FROM services"
        );
        sqlx::query(sqlx::AssertSqlSafe(query))
            .execute(&inn.db)
            .await
            .unwrap();
    }
    // With one person, everyone together is that person.
    let (status, services) = desk.get("/admin/api/services").await;
    assert_eq!((status, &services[0]["weeks"]), (200, &Value::Null));
    let others = [common::user(&inn).await.id, common::user(&inn).await.id];
    let mut weeks = async |change: &str| {
        let query = sqlx::AssertSqlSafe(change.to_owned());
        sqlx::query(query).execute(&inn.db).await.unwrap();
        desk.get("/admin/api/services").await.1[0]["weeks"].clone()
    };
    // The first moment of this week, in seconds.
    let begins = format!("(({WEEK}) * 7 - 3) * 86400");
    let joined = |ago: u32, at: &str| {
        format!("UPDATE users SET created_at = {begins} - {ago} * 604800 {at}")
    };
    assert_eq!(weeks(&joined(0, "- 1")).await, Value::Null);
    assert_eq!(weeks(&joined(1, "")).await, Value::Null);
    assert_eq!(weeks(&joined(1, "- 1")).await, json!([20]));
    assert_eq!(weeks(&joined(3, "- 1")).await, json!([10, 0, 20]));
    assert_eq!(weeks(&joined(9, "")).await, json!([0, 10, 0, 20]));
    // One who comes later hides nothing, and one who is switched off does not count.
    let one = |change: &str| {
        let id = others[0].simple();
        format!("UPDATE users SET {change} WHERE id = x'{id}'")
    };
    assert_eq!(weeks(&one("disabled = 1")).await, Value::Null);
    let back = format!("disabled = 0, created_at = {begins} - 604801");
    assert_eq!(weeks(&one(&back)).await, json!([20]));

    let ask = json!({ "id": services[0]["id"] });
    let (status, meter) = desk.post("/admin/api/services/usage", ask).await;
    assert_eq!((status, meter), (200, json!({ "type": "silent" })));

    // No page of the admin's has this week, or a person beside a number.
    let person = user.id.to_string();
    for path in ["services", "users", "allowances"] {
        let (status, body) = desk.get(&format!("/admin/api/{path}")).await;
        assert_eq!(status, 200, "{path}");
        let body = body.to_string();
        assert!(!body.contains("used"), "{path}: {body}");
        assert!(path != "services" || !body.contains(&person));
    }
}

#[tokio::test]
async fn a_limit_that_is_taken_away_takes_its_count_along() {
    let inn = inn(false).await;
    let (ada, ben) = (user(&inn).await.id, user(&inn).await.id);
    let mut db = inn.db.acquire().await.unwrap();
    usage::set_allowance(&mut db, None, Some(100))
        .await
        .unwrap();
    usage::set_picture_allowance(&mut db, None, Some(5))
        .await
        .unwrap();
    usage::set_allowance(&mut db, Some(ben), Some(50))
        .await
        .unwrap();
    for person in [ada, ben] {
        let day = "CAST(strftime('%s', 'now') AS INTEGER) / 86400";
        let tokens = format!("INSERT INTO token_usage VALUES (?, {day}, 3, 4)");
        let pictures = format!("INSERT INTO picture_usage VALUES (?, {day}, 1)");
        for insert in [tokens, pictures] {
            let insert = sqlx::query(sqlx::AssertSqlSafe(insert)).bind(person);
            insert.execute(&mut *db).await.unwrap();
        }
    }
    usage::set_allowance(&mut db, None, None).await.unwrap();
    assert_eq!(number(&inn, "SELECT count(*) FROM token_usage").await, 1);
    assert_eq!(number(&inn, "SELECT count(*) FROM picture_usage").await, 2);
    usage::clear_allowance(&mut db, ben).await.unwrap();
    usage::set_picture_allowance(&mut db, None, None)
        .await
        .unwrap();
    assert_eq!(number(&inn, "SELECT count(*) FROM token_usage").await, 0);
    assert_eq!(number(&inn, "SELECT count(*) FROM picture_usage").await, 0);
}

#[tokio::test]
async fn a_limit_holds_when_the_total_cannot_be_written() {
    let inn = inn(false).await;
    let ada = &user(&inn).await;
    let fake = service::start(200, REPLY.into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    let mut db = inn.db.acquire().await.unwrap();
    usage::set_allowance(&mut db, Some(ada.id), Some(40))
        .await
        .unwrap();
    sqlx::query("DROP TABLE service_totals")
        .execute(&mut *db)
        .await
        .unwrap();
    drop(db);
    let ask = async || {
        let asked = request(ada, chat_body(&model, "tea"));
        let response = inn.app.clone().oneshot(asked).await.unwrap();
        let status = response.status();
        response.into_body().collect().await.unwrap();
        status
    };
    assert_eq!(ask().await, 200);
    for _ in 0..200 {
        if number(&inn, "SELECT count(*) FROM token_usage").await > 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert_eq!(ask().await, 429);
}
