//! Asks a service how much of its account was used, where it says so. The answers
//! hold numbers and the name of the plan, and nothing that anybody wrote.
//!
//! RedPill: <https://docs.redpill.ai/api-reference/usage/get-api-key-usage.md>,
//! NanoGPT: <https://docs.nano-gpt.com/api-reference/endpoint/subscription-usage>,
//! OpenRouter: <https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key.md>
//! (22 December 2026).

use inn_protocol::{
    DollarsSpent, LimitEvery, LimitOf, Moment, ProviderKind, ServiceUsage, UsageLimit,
};
use serde_json::Value;

use crate::{Caller, HttpCall, Method, Service};

/// Longer than any plan's name or any written time.
const LONGEST: usize = 60;
/// More than any plan has.
const MOST_LIMITS: usize = 10;

#[derive(Clone, Copy)]
enum Teller {
    RedPill,
    NanoGpt,
    OpenRouter,
}

fn teller(service: &Service) -> Option<Teller> {
    if service.kind != ProviderKind::OpenaiCompatible {
        return None;
    }
    [
        ("redpill.ai", Teller::RedPill),
        ("nano-gpt.com", Teller::NanoGpt),
        ("openrouter.ai", Teller::OpenRouter),
    ]
    .into_iter()
    .find_map(|(host, teller)| service.is_at(host).then_some(teller))
}

/// `None` for a service that does not say.
pub fn usage_call(service: &Service, caller: Caller) -> Option<HttpCall> {
    let url = match teller(service)? {
        Teller::RedPill => service.url("/usage"),
        Teller::NanoGpt => service.subscription_url("/usage"),
        Teller::OpenRouter => service.url("/key"),
    };
    Some(HttpCall {
        method: Method::Get,
        url,
        headers: service.headers(caller),
        body: None,
    })
}

/// Reads the answer to [`usage_call`]. `None` means it was something else.
pub fn read_usage(service: &Service, body: &[u8]) -> Option<ServiceUsage> {
    let body: Value = serde_json::from_slice(body).ok()?;
    match teller(service)? {
        Teller::RedPill => redpill(&body),
        Teller::NanoGpt => nanogpt(&body),
        Teller::OpenRouter => openrouter(&body["data"]),
    }
}

fn redpill(body: &Value) -> Option<ServiceUsage> {
    let active = body["isValid"].as_bool()?;
    let limits = body["rate_limits"].as_array().into_iter().flatten();
    Some(ServiceUsage {
        // Its word for a key without a plan.
        plan: text(&body["planName"]).filter(|name| name != "Balance"),
        active,
        limits: limits
            .filter(|limit| limit["window"] == "7d")
            .map(|limit| UsageLimit {
                of: LimitOf::All,
                every: LimitEvery::Week,
                used: share(&limit["used"], &limit["limit"]),
                starts_again: text(&limit["reset_at"]).map(Moment::Written),
            })
            .take(MOST_LIMITS)
            .collect(),
        dollars_left: number(&body["remaining"]).or_else(|| number(&body["balance"])),
        dollars_spent: None,
    })
}

fn nanogpt(body: &Value) -> Option<ServiceUsage> {
    let active = body["active"].as_bool()?;
    let limits = [
        ("dailyInputTokens", LimitOf::Reading, LimitEvery::Day),
        ("dailyImages", LimitOf::Pictures, LimitEvery::Day),
        ("weeklyInputTokens", LimitOf::Reading, LimitEvery::Week),
    ];
    Some(ServiceUsage {
        plan: None,
        active,
        limits: limits
            .into_iter()
            // Without a number there, the plan has no such limit.
            .filter(|(name, ..)| number(&body["limits"][name]).is_some())
            .map(|(name, of, every)| UsageLimit {
                of,
                every,
                used: number(&body[name]["percentUsed"])
                    .or_else(|| share(&body[name]["used"], &body["limits"][name])),
                starts_again: number(&body[name]["resetAt"]).map(Moment::Milliseconds),
            })
            .collect(),
        dollars_left: None,
        dollars_spent: None,
    })
}

fn openrouter(key: &Value) -> Option<ServiceUsage> {
    let spent = DollarsSpent {
        week: number(&key["usage_weekly"])?,
        month: number(&key["usage_monthly"])?,
    };
    Some(ServiceUsage {
        plan: None,
        active: true,
        limits: Vec::new(),
        // Only a key with a limit of its own has this. What the account holds takes
        // another kind of key.
        dollars_left: number(&key["limit_remaining"]).map(|left| left.max(0.0)),
        dollars_spent: Some(spent),
    })
}

fn text(value: &Value) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.len() <= LONGEST).then(|| text.to_owned())
}

/// A number that makes sense here. Less than nothing does not.
fn number(value: &Value) -> Option<f64> {
    value.as_f64().filter(|number| *number >= 0.0)
}

fn share(used: &Value, limit: &Value) -> Option<f64> {
    let limit = number(limit).filter(|limit| *limit > 0.0)?;
    Some(number(used)? / limit)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::service::service;

    const REDPILL: &str = "https://api.redpill.ai/v1";
    const NANOGPT: &str = "https://api.nano-gpt.com/api/v1";
    const OPENROUTER: &str = "https://openrouter.ai/api/v1";

    fn at(url: &str) -> Service {
        service(ProviderKind::OpenaiCompatible, url, "")
    }

    fn read(url: &str, body: Value) -> Option<ServiceUsage> {
        read_usage(&at(url), body.to_string().as_bytes())
    }

    #[test]
    fn only_those_that_say_are_asked() {
        let asked = |url: &str| {
            let call = usage_call(&at(url), Caller::Browser)?;
            assert!(call.body.is_none());
            assert_eq!(call.headers[0].0, "authorization");
            Some(call.url.expose().clone())
        };
        assert_eq!(asked(REDPILL).unwrap(), "https://api.redpill.ai/v1/usage");
        assert_eq!(
            asked(NANOGPT).unwrap(),
            "https://api.nano-gpt.com/api/subscription/v1/usage"
        );
        assert_eq!(
            asked(OPENROUTER).unwrap(),
            "https://openrouter.ai/api/v1/key"
        );
        assert_eq!(asked("https://api.arliai.com/v1"), None);
        assert_eq!(asked("http://localhost:11434/v1"), None);
        let other = service(ProviderKind::Anthropic, REDPILL, "");
        assert!(usage_call(&other, Caller::Server).is_none());
    }

    #[test]
    fn a_plan_and_a_balance_at_redpill() {
        let plan = json!({
            "mode": "quota_limited", "isValid": true, "status": "active", "planName": "Lite",
            "quota": { "limit": 100, "used": 34, "remaining": 66, "unit": "%" },
            "rate_limits": [{
                "window": "7d", "limit": 100, "used": 34, "remaining": 66,
                "reset_at": "2026-12-28T09:00:00Z",
            }],
        });
        let plan = read(REDPILL, plan).unwrap();
        assert_eq!((plan.plan.as_deref(), plan.active), (Some("Lite"), true));
        assert_eq!(
            plan.limits,
            [UsageLimit {
                of: LimitOf::All,
                every: LimitEvery::Week,
                used: Some(0.34),
                starts_again: Some(Moment::Written("2026-12-28T09:00:00Z".into())),
            }]
        );
        assert_eq!(plan.dollars_left, None);
        let many = vec![json!({ "window": "7d" }); 5000];
        let many = json!({ "isValid": true, "rate_limits": many });
        assert_eq!(read(REDPILL, many).unwrap().limits.len(), MOST_LIMITS);

        let balance = json!({
            "mode": "quota_limited", "isValid": true, "status": "active", "planName": "Balance",
            "unit": "USD", "remaining": 7.42,
        });
        let balance = read(REDPILL, balance).unwrap();
        assert_eq!((balance.plan, balance.dollars_left), (None, Some(7.42)));
        assert_eq!(balance.limits, []);
    }

    #[test]
    fn nanogpt_has_several_limits_and_may_not_know_one() {
        let usage = json!({
            "active": true, "state": "active",
            "limits": { "dailyInputTokens": null, "weeklyInputTokens": 60_000_000, "dailyImages": 100 },
            "dailyInputTokens": null,
            "weeklyInputTokens": { "used": 66_000_000, "remaining": 0, "percentUsed": 1.1, "resetAt": 1_798_416_000_000_i64 },
            "dailyImages": null,
        });
        let usage = read(NANOGPT, usage).unwrap();
        let limits: Vec<_> = usage
            .limits
            .iter()
            .map(|one| (one.of, one.every, one.used))
            .collect();
        assert_eq!(
            limits,
            [
                (LimitOf::Pictures, LimitEvery::Day, None),
                (LimitOf::Reading, LimitEvery::Week, Some(1.1)),
            ]
        );
        assert_eq!(
            usage.limits[1].starts_again,
            Some(Moment::Milliseconds(1_798_416_000_000.0))
        );
    }

    #[test]
    fn openrouter_says_what_was_spent_and_nothing_else_comes_along() {
        let key = json!({ "data": {
            "label": "sk-or-MARKER", "creator_user_id": "MARKER", "limit": 20, "limit_remaining": 12.5,
            "usage": 7.5, "usage_daily": 0.5, "usage_weekly": 2, "usage_monthly": 7.5,
        } });
        let usage = read(OPENROUTER, key).unwrap();
        assert_eq!(usage.dollars_left, Some(12.5));
        assert_eq!(usage.dollars_spent.unwrap().week, 2.0);
        assert!(!serde_json::to_string(&usage).unwrap().contains("MARKER"));
    }

    #[test]
    fn an_answer_of_another_shape_is_none() {
        for url in [REDPILL, NANOGPT, OPENROUTER] {
            for body in [json!({}), json!([]), json!({ "data": 3 }), json!("text")] {
                assert_eq!(read(url, body), None, "{url}");
            }
        }
        let odd = json!({ "isValid": true, "planName": "x".repeat(500), "remaining": -3 });
        let odd = read(REDPILL, odd).unwrap();
        assert_eq!((odd.plan, odd.dollars_left), (None, None));
    }
}
