use inn_protocol::{ChatEvent, Private, RelayErrorCode};
use serde_json::Value;

/// Long enough to explain, short enough for a screen.
const DETAIL_CHARS: usize = 1000;

/// Turns a refused request into an event. `status` is the HTTP status and
/// `body` whatever came with it.
pub fn failure(status: u16, body: &[u8]) -> ChatEvent {
    from_json(status, serde_json::from_slice(body).as_ref().ok())
}

/// `status` is 0 when the error came inside a stream that began well.
pub(crate) fn from_json(status: u16, body: Option<&Value>) -> ChatEvent {
    let null = Value::Null;
    let body = body.unwrap_or(&null);
    // Google can wrap the object in a list.
    let body = body.get(0).unwrap_or(body);
    let error = body.get("error").unwrap_or(body);
    // Ollama and others answer `{"error": "text"}`.
    let message = error
        .as_str()
        .or_else(|| error["message"].as_str())
        .or_else(|| error["detail"].as_str())
        .unwrap_or_default();

    ChatEvent::Error {
        code: code(status, error, message),
        detail: (!message.is_empty())
            .then(|| Private::new(message.chars().take(DETAIL_CHARS).collect())),
    }
}

/// What services call it when they do not answer with 402. See "Errors" in
/// `docs/ai-services.md`.
const OUT_OF_CREDIT: [&str; 13] = [
    // OpenAI, with 429. RedPill and Lebrel use the first one too.
    "insufficient_quota",
    "credit_balance_exhausted",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
    // Anthropic, with 429.
    "enforced_spend_limit_reached",
    // OpenRouter, with 403.
    "openrouter_key_limit",
    "openrouter_workspace_budget",
    "openrouter_guardrail_budget",
    // NanoGPT, with 429.
    "api_key_usd_limit",
    "api_account_monthly_usd_limit",
    // Hemmingway, with 403: the membership has ended.
    "not_in_wise",
];

fn code(status: u16, error: &Value, message: &str) -> RelayErrorCode {
    // Each service names its errors in a different field.
    let google = error["details"].as_array().into_iter().flatten();
    let names: Vec<&str> = [
        &error["code"],
        &error["type"],
        &error["status"],
        &error["metadata"]["error_type"],
        &error["metadata"]["limit_source"],
        &error["details"]["error_code"],
    ]
    .into_iter()
    .chain(google.map(|detail| &detail["reason"]))
    .filter_map(Value::as_str)
    .collect();
    let named = |wanted: &[&str]| names.iter().any(|name| wanted.contains(name));

    if named(&["context_length_exceeded", "exceed_context_size_error"])
        || (matches!(status, 0 | 400 | 413 | 500) && says_too_long(message))
    {
        return RelayErrorCode::ContextTooLong;
    }
    if matches!(status, 0 | 400 | 404) && says_no_tools(message) {
        return RelayErrorCode::NoTools;
    }
    if named(&["authentication_error", "API_KEY_INVALID", "invalid_api_key"]) {
        return RelayErrorCode::BadCredentials;
    }
    // A flagged message says nothing about the key.
    if named(&[
        "content_filter",
        "content_policy_violation",
        "moderation_blocked",
        "refusal",
        "misalignment_policy_violation",
        // Hemmingway, with 403.
        "wise_refused",
    ]) || names_what_it_flagged(&error["metadata"])
    {
        return RelayErrorCode::Refused;
    }
    // Waiting does not help an empty account.
    if named(&OUT_OF_CREDIT) {
        return RelayErrorCode::OutOfCredit;
    }
    if named(&[
        "rate_limit_error",
        "rate_limit_exceeded",
        // OpenRouter, with 402: other requests of the moment hold the credit.
        "openrouter_in_flight_budget",
    ]) {
        return RelayErrorCode::RateLimited;
    }
    if named(&["timeout_error", "timeout", "DEADLINE_EXCEEDED"]) {
        return RelayErrorCode::TimedOut;
    }
    let status = match status {
        // OpenRouter and Google repeat the status inside the stream.
        0 => error["code"].as_u64().unwrap_or_default(),
        _ => status.into(),
    };
    match status {
        402 => RelayErrorCode::OutOfCredit,
        401 => RelayErrorCode::BadCredentials,
        // Whoever runs the server sees `NotAllowed`, so in doubt it is about the text.
        403 if says_flagged(message) => RelayErrorCode::Refused,
        403 => RelayErrorCode::NotAllowed,
        408 | 504 => RelayErrorCode::TimedOut,
        429 => RelayErrorCode::RateLimited,
        _ => RelayErrorCode::ServiceFailed,
    }
}

/// OpenRouter's answers of its moderation and its guardrails, which need not have
/// a name.
fn names_what_it_flagged(metadata: &Value) -> bool {
    ["reasons", "flagged_input", "patterns"]
        .iter()
        .any(|field| !metadata[field].is_null())
}

/// Too much rather than too little: a miss would tell the admin that somebody's text
/// was refused.
fn says_flagged(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    [
        "content",
        "moderat",
        "safety",
        "guideline",
        "policy",
        "policies",
        "flagged",
        "violat",
        "prohibited",
        "inappropriate",
        "harmful",
        "request blocked",
        "request was blocked",
    ]
    .iter()
    .any(|words| message.contains(words))
}

/// Anthropic, Google and vLLM have no code for this, only words. The words can
/// change: a miss shows the general error with the service's own explanation.
fn says_too_long(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    [
        "prompt is too long",
        "maximum context length",
        "context window",
        "available context size",
        "exceeds the maximum number of tokens",
        // llama.cpp, for a model that only decides.
        "is too large to process",
    ]
    .iter()
    .any(|words| message.contains(words))
}

/// Ollama, OpenRouter and OpenAI, in that order. They have no code for it.
fn says_no_tools(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    message.contains("does not support tools")
        || message.contains("support tool use")
        || (message.contains("function tools") && message.contains("not supported"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_service_s_errors_become_the_same_few_codes() {
        use RelayErrorCode::*;
        for (status, body, expected) in [
            (
                400,
                r#"{"error":{"message":"registry.ollama.ai/library/small:latest does not support tools"}}"#,
                NoTools,
            ),
            (
                404,
                r#"{"error":{"message":"No endpoints found that support tool use.","code":404}}"#,
                NoTools,
            ),
            (
                400,
                r#"{"error":{"message":"Function tools with reasoning_effort are not supported in /v1/chat/completions. Please use /v1/responses instead."}}"#,
                NoTools,
            ),
            (
                401,
                r#"{"error":{"message":"Incorrect API key provided","type":"invalid_request_error","code":"invalid_api_key"}}"#,
                BadCredentials,
            ),
            (
                400,
                r#"{"error":{"message":"Too many tokens","type":"invalid_request_error","code":"context_length_exceeded"}}"#,
                ContextTooLong,
            ),
            (
                429,
                r#"{"error":{"message":"Rate limit reached for requests","type":"requests","code":"rate_limit_exceeded"}}"#,
                RateLimited,
            ),
            (
                429,
                r#"{"error":{"message":"No credit","type":"insufficient_quota","code":"credit_balance_exhausted"}}"#,
                OutOfCredit,
            ),
            (
                401,
                r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#,
                BadCredentials,
            ),
            (
                400,
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens > 200000 maximum"}}"#,
                ContextTooLong,
            ),
            (
                400,
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"input (17507 tokens) is too large to process. increase the physical batch size"}}"#,
                ContextTooLong,
            ),
            (
                400,
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: Field required"}}"#,
                ServiceFailed,
            ),
            (
                529,
                r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#,
                ServiceFailed,
            ),
            (
                504,
                r#"{"type":"error","error":{"type":"timeout_error","message":"Timed out"}}"#,
                TimedOut,
            ),
            (
                400,
                r#"{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}"#,
                BadCredentials,
            ),
            (
                429,
                r#"[{"error":{"code":429,"message":"Slow down","status":"RESOURCE_EXHAUSTED"}}]"#,
                RateLimited,
            ),
            (
                403,
                r#"{"error":{"code":403,"message":"Flagged","metadata":{"error_type":"content_policy_violation"}}}"#,
                Refused,
            ),
            (
                403,
                r#"{"error":{"message":"Not allowed here","code":"wise_refused"}}"#,
                Refused,
            ),
            (
                402,
                r#"{"error":{"code":402,"message":"Insufficient credits"}}"#,
                OutOfCredit,
            ),
            (
                402,
                r#"{"error":{"code":402,"message":"Busy","metadata":{"error_type":"payment_required","limit_source":"openrouter_in_flight_budget"}}}"#,
                RateLimited,
            ),
            (
                403,
                r#"{"error":{"code":403,"message":"Limit","metadata":{"limit_source":"openrouter_key_limit"}}}"#,
                OutOfCredit,
            ),
            (
                429,
                r#"{"type":"error","error":{"type":"rate_limit_error","message":"Limit","details":{"error_code":"enforced_spend_limit_reached"}}}"#,
                OutOfCredit,
            ),
            (
                402,
                r#"[{"error":{"code":402,"message":"Prepaid credit","status":"RESOURCE_EXHAUSTED"}}]"#,
                OutOfCredit,
            ),
            (
                403,
                r#"{"error":{"message":"Membership","code":"not_in_wise"}}"#,
                OutOfCredit,
            ),
            (
                429,
                r#"{"error":{"message":"Used up for now","code":"allowance"}}"#,
                RateLimited,
            ),
            (
                400,
                r#"{"error":{"code":400,"message":"too big","type":"exceed_context_size_error"}}"#,
                ContextTooLong,
            ),
            (404, r#"{"error":"model 'x' not found"}"#, ServiceFailed),
            (502, "<html>Bad gateway</html>", ServiceFailed),
            (
                403,
                r#"{"error":{"code":403,"message":"No","metadata":{"reasons":["x"],"flagged_input":"tea"}}}"#,
                Refused,
            ),
            (
                403,
                r#"{"error":{"code":403,"message":"No","metadata":{"patterns":["tea"]}}}"#,
                Refused,
            ),
            (
                403,
                r#"{"error":"Content violates usage guidelines."}"#,
                Refused,
            ),
            (403, "", NotAllowed),
            (
                403,
                r#"{"error":{"message":"Not in your plan","code":"model_not_allowed"}}"#,
                NotAllowed,
            ),
        ] {
            let ChatEvent::Error { code, .. } = failure(status, body.as_bytes()) else {
                panic!("not an error");
            };
            assert_eq!(code, expected, "{status} {body}");
        }
    }

    #[test]
    fn the_service_s_words_are_kept_short_and_do_not_print() {
        let body = format!(r#"{{"error":"MARKER {}"}}"#, "é".repeat(5000));
        let event = failure(400, body.as_bytes());
        assert!(!format!("{event:?}").contains("MARKER"));
        let ChatEvent::Error { detail, .. } = event else {
            panic!("not an error");
        };
        let detail = detail.unwrap();
        assert!(detail.expose().starts_with("MARKER"));
        assert_eq!(detail.expose().chars().count(), DETAIL_CHARS);
    }
}
