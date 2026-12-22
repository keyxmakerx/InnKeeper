<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Segments from "../../ui/Segments.svelte";
  import { here, lock, signOut } from "../account";
  import { address } from "./address";
  import type { Inside } from "./screens";
  import { chooseTheme, savedTheme } from "./theme";

  let { account }: Inside = $props();

  const themes = [
    { value: "system", label: "Same as device" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ] as const;
  let theme = $state(savedTheme());
  let leaving = $state(false);

  async function leave() {
    leaving = true;
    await signOut();
    // Whoever signs in next begins at the start. Without a connection the
    // person stays signed in, and here.
    if (here.place.at === "out") history.replaceState(null, "", address.start);
  }
</script>

<div class="settings">
  <h1>Settings</h1>

  <section aria-labelledby="look">
    <h2 id="look">Look</h2>
    <div>
      <Segments label="Light or dark" options={themes} bind:value={theme} onchange={chooseTheme} />
    </div>
    <p class="mut">Only for this device.</p>
  </section>

  <section aria-labelledby="account">
    <h2 id="account">Account</h2>
    <p>Signed in as <b>{account.email}</b></p>
    <div class="row">
      <Button icon="lock" onclick={lock}>Lock</Button>
      <Button icon="leave" busy={leaving} onclick={leave}>Sign out</Button>
    </div>
    <p class="mut">
      Both close your stories in every tab. After locking, your password opens them again.
    </p>
  </section>
</div>

<style>
  .settings {
    display: grid;
    gap: 34px;
    max-width: 640px;
  }
  section {
    display: grid;
    gap: 10px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  b {
    overflow-wrap: anywhere;
  }
</style>
