<script lang="ts">
  import type { Health } from "../protocol/Health";
  import init, { coreVersion } from "../wasm/inn_wasm";

  // A placeholder until the first screens are designed. It proves that the
  // page, the shared Rust core and the server all work together.
  async function load() {
    const [response] = await Promise.all([fetch("/api/health"), init()]);
    if (!response.ok) throw new Error("The server did not answer");
    const health = (await response.json()) as Health;
    return { server: health.version, core: coreVersion() };
  }
</script>

<main>
  <h1>InnKeeper</h1>
  {#await load()}
    <p>Opening…</p>
  {:then version}
    <p>Server {version.server}, core {version.core}</p>
  {:catch}
    <p role="alert">InnKeeper could not start. Reload the page to try again.</p>
  {/await}
</main>
