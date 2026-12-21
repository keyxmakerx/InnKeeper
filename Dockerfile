# syntax=docker/dockerfile:1

FROM rust:1.97-slim-trixie@sha256:8e8cf8f7fd54a2d23d5a743b3a03f56e26b6c774276c33fa0595111704ebb15c AS rust
WORKDIR /src
COPY rust-toolchain.toml ./
RUN rustup show active-toolchain || rustup toolchain install
# Keep in step with crates/inn-wasm/Cargo.toml. scripts/build-wasm.sh checks.
RUN cargo install wasm-bindgen-cli --version 0.2.130 --locked
COPY . .
RUN cargo build --release --locked -p innkeeper-server && scripts/build-wasm.sh
RUN mkdir --mode=700 /empty

FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts
COPY web ./
COPY --from=rust /src/web/src/wasm ./src/wasm
RUN npm run build

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
COPY --from=rust /src/target/release/innkeeper /usr/local/bin/innkeeper
COPY --from=web /src/web/dist /srv/web
COPY --from=rust --chown=nonroot:nonroot /empty /data
COPY --from=rust --chown=nonroot:nonroot /empty /secret
# /admin answers only on its own port, so a proxy that sends everything to 8080
# does not expose it by accident.
ENV INNKEEPER_BIND=0.0.0.0:8080 \
    INNKEEPER_ADMIN_BIND=0.0.0.0:8081 \
    INNKEEPER_DATA_DIR=/data \
    INNKEEPER_SECRET_FILE=/secret/server.secret \
    INNKEEPER_WEB_DIR=/srv/web
USER nonroot
VOLUME /data /secret
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["/usr/local/bin/innkeeper", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/innkeeper"]
