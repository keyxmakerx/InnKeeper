<script lang="ts">
  import type { Allowance } from "../../protocol/Allowance";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import { inADay } from "../words";

  type Props = {
    now: Allowance;
    /** Whose. Without it, this is about everyone without a number of their own. */
    user?: UserInfo;
    onclose: () => void;
    saved: () => void;
  };

  let { now, user, onclose, saved }: Props = $props();
  const id = $props.id();
  // The dialog is made anew each time it opens, so the first values are enough.
  // svelte-ignore state_referenced_locally
  const own = now.own.find((one) => one.user === user?.id);
  // svelte-ignore state_referenced_locally
  const daily = user ? own?.daily : now.everyone;
  let open = $state(true);
  let choice = $state(daily === undefined ? "same" : daily === null ? "none" : "some");
  let tokens = $state(String(daily ?? 500_000));
  const options = $derived([
    ...(user ? [{ value: "same", label: `Like everyone: ${inADay(now.everyone)}` }] : []),
    { value: "none", label: "No limit" },
    { value: "some", label: user ? "A limit of their own" : "A limit for each person" },
  ]);
  const sending = new Sending({ bad_request: "Use a whole number, at most 4 billion." });

  async function save() {
    const set = { user: user?.id ?? null, daily: choice === "some" ? Number(tokens) : null };
    const work = () =>
      user && choice === "same" ? api.clearAllowance(user.id) : api.setAllowance(set);
    if (!(await desk.call(async () => (await work(), true)))) return;
    saved();
    open = false;
  }
</script>

<Dialog title="Daily limit for shared AI" bind:open {onclose}>
  <form {id} onsubmit={(event) => sending.run(event, save)}>
    {#if user}<p>For {user.email}.</p>{/if}
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <Select label="How much?" {options} bind:value={choice} />
    {#if choice === "some"}
      <TextField
        label="Tokens in a day"
        hint="A token is a bit shorter than a word. The AI reads the story again for each reply, so one reply in a long story can take 20,000 or more. With 0 they cannot use the shared models."
        inputmode="numeric"
        pattern="[0-9]+"
        autocomplete="off"
        required
        bind:value={tokens}
      />
    {/if}
  </form>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" type="submit" form={id} busy={sending.busy}>Save</Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 18px;
  }
</style>
