# syntax=docker/dockerfile:1

FROM rust:1.100-slim-trixie@sha256:ad7ede69a91f2774ba938f9beeb7971568f056854f269b7be7b27cfb4d72062e AS rust
WORKDIR /src
COPY rust-toolchain.toml ./
RUN rustup show active-toolchain || rustup toolchain install
# Keep in step with crates/inn-wasm/Cargo.toml. scripts/build-wasm.sh checks.
RUN cargo install wasm-bindgen-cli --version 0.2.130 --locked
COPY . .
RUN cargo build --release --locked -p innkeeper-server && scripts/build-wasm.sh
# For the list of what others made. The next step needs their files too.
RUN mkdir /licences && cp -r "$(rustc --print sysroot)/share/doc/rust/licenses" /licences/rust \
 && cargo metadata --format-version 1 --locked \
    --filter-platform "$(rustc -vV | sed -n 's/^host: //p')" > /licences/server.json \
 && cargo metadata --format-version 1 --locked \
    --filter-platform wasm32-unknown-unknown > /licences/wasm.json
RUN mkdir --mode=700 /empty

FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts
COPY scripts/get-models.mjs ../scripts/
RUN node ../scripts/get-models.mjs
COPY web ./
# Where the pages say that their source code is. Whoever changes InnKeeper sets it.
ARG INNKEEPER_SOURCE=https://github.com/keyxmakerx/InnKeeper
COPY --from=rust /src/web/src/wasm ./src/wasm
COPY --from=rust /licences /licences
COPY --from=rust /usr/local/cargo/registry/src /usr/local/cargo/registry/src
COPY scripts/licences.mjs ../scripts/
COPY scripts/licences ../scripts/licences
RUN INNKEEPER_SOURCE="$INNKEEPER_SOURCE" npm run build \
 && node ../scripts/licences.mjs /licences/server.json /licences/wasm.json /licences/rust \
    > /licences/list.txt \
 && rm -r dist/*/.vite \
 && find dist/*/assets -type f ! -name "*.webp" ! -name "*.woff2" -exec gzip -9kn {} +

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
COPY --from=rust /src/target/release/innkeeper /usr/local/bin/innkeeper
COPY --from=web /src/web/dist /srv/web
COPY LICENSE /usr/share/doc/innkeeper/LICENSE
COPY --from=web /licences/list.txt /usr/share/doc/innkeeper/licences.txt
COPY --from=rust --chown=nonroot:nonroot /empty /data
COPY --from=rust --chown=nonroot:nonroot /empty /secret
COPY --from=rust --chown=nonroot:nonroot /empty /backups
ARG INNKEEPER_SOURCE=https://github.com/keyxmakerx/InnKeeper
LABEL org.opencontainers.image.title=InnKeeper \
      org.opencontainers.image.licenses=AGPL-3.0-only \
      org.opencontainers.image.source=https://github.com/keyxmakerx/InnKeeper \
      org.opencontainers.image.url="$INNKEEPER_SOURCE"
# With INNKEEPER_ADMIN_ORIGIN, /admin leaves port 8080 and answers only at 8081.
ENV INNKEEPER_BIND=0.0.0.0:8080 \
    INNKEEPER_DATA_DIR=/data \
    INNKEEPER_SECRET_FILE=/secret/server.secret \
    INNKEEPER_BACKUP_DIR=/backups \
    INNKEEPER_WEB_DIR=/srv/web
# Large pieces of memory go back to the system as soon as they are free. Without
# this, the server keeps what its busiest moment took, and takes twice as much.
ENV MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=262144 MALLOC_TRIM_THRESHOLD_=262144
# To undo a large change, SQLite first notes what it replaces in a temporary file. All else
# in the container is read-only, so without this large pictures, deletions and some saves
# fail. In memory the notes could take more than there is. The file goes away by itself.
ENV SQLITE_TMPDIR=/data
USER nonroot
VOLUME /data /secret /backups
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["/usr/local/bin/innkeeper", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/innkeeper"]
