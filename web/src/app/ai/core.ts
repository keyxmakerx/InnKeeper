import init, * as wasm from "../../wasm/inn_wasm";

/** The Rust side: the request and reply formats of the services. */
export async function core(): Promise<typeof wasm> {
  await init();
  return wasm;
}
