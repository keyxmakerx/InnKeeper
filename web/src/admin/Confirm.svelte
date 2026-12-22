<script lang="ts">
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";
  import Notice from "../ui/Notice.svelte";
  import TextField from "../ui/TextField.svelte";
  import * as api from "./api";
  import CodeField from "./CodeField.svelte";
  import { desk } from "./desk.svelte";
  import { Sending } from "./form.svelte";
  import { NO_MATCH } from "./words";

  let password = $state("");
  let totp = $state("");
  const id = $props.id();
  const sending = new Sending({ forbidden: NO_MATCH, bad_request: NO_MATCH });

  async function confirm() {
    try {
      await api.confirm({ password, totp });
      desk.asking?.answer(true);
      password = "";
    } finally {
      totp = "";
    }
  }
</script>

<!-- Asked before a risky change, unless the person proved themselves within the
     last ten minutes. -->
<Dialog
  title="Is it you?"
  open={desk.asking !== undefined}
  onclose={() => {
    password = totp = "";
    sending.problem = undefined;
    desk.asking?.answer(false);
  }}
>
  <form {id} onsubmit={(event) => sending.run(event, confirm)}>
    <p>This change needs your password and a new code.</p>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <TextField
      label="Password"
      type="password"
      autocomplete="current-password"
      required
      bind:value={password}
    />
    <CodeField bind:value={totp} />
  </form>
  {#snippet actions()}
    <Button onclick={() => desk.asking?.answer(false)}>Cancel</Button>
    <Button look="main" type="submit" form={id} busy={sending.busy}>Continue</Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 18px;
  }
</style>
