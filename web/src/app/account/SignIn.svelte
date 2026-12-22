<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { signIn } from "./account.svelte";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import { FORGOT, STAY_HINT, STAY_LABEL } from "./words";

  let email = $state("");
  let password = $state("");
  let trusted = $state(false);
  const sending = new Sending();
</script>

<Doorstep title="Sign in">
  <form onsubmit={(event) => sending.run(event, () => signIn(email, password, trusted))}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <TextField label="Email" type="email" autocomplete="username" required bind:value={email} />
    <TextField
      label="Password"
      type="password"
      autocomplete="current-password"
      required
      bind:value={password}
    />
    <Switch look="box" label={STAY_LABEL} hint={STAY_HINT} bind:checked={trusted} />
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {sending.busy ? "Signing in…" : "Sign in"}
      </Button>
    </div>
  </form>
  <p>{FORGOT}</p>
  <p>New here? You need an invite from whoever runs this server. Open its link to begin.</p>
</Doorstep>

<style>
  p {
    color: var(--mut);
  }
</style>
