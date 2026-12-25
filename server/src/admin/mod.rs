//! Everything under `/admin`. Admin handlers take
//! `auth::admin::CurrentAdmin`, or `ConfirmedAdmin` for risky actions, and never
//! a `CurrentUser`.

mod allowances;
mod backups;
mod director;
mod joining;
mod people;
mod reports;
mod services;
mod together;

use axum::{
    Router, middleware,
    routing::{any, get},
};

use inn_protocol::SetupState;

use crate::{AppState, api_not_found, auth, health, mail};

/// Routes below `/admin/api`.
pub fn api(state: &AppState) -> Router<AppState> {
    // Whatever is new belongs in here, behind the terms.
    let desk = Router::new()
        .merge(allowances::api())
        .merge(backups::api())
        .merge(director::api())
        .merge(joining::api())
        .merge(people::api())
        .merge(reports::api())
        .merge(services::api())
        .merge(together::api())
        .nest("/mail", mail::api())
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::terms::admin_gate,
        ));
    Router::new()
        .route("/health", get(health))
        .merge(auth::setup::state(SetupState {
            done: true,
            at: None,
        }))
        .nest("/auth", auth::admin::api())
        .merge(desk)
        .route("/{*rest}", any(api_not_found))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth::admin::identify,
        ))
}
