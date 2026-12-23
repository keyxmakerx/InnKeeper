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
  import { inADay, type Shared } from "../words";

  type Props = {
    of: Shared;
    now: Allowance;
    /** Whose number they have without one of their own, such as "everyone". */
    like?: string;
    /** Whose. Without it, this is about everyone without a number of their own. */
    user?: UserInfo;
    onclose: () => void;
    saved: () => void;
  };

  let { of, now, like = "everyone", user, onclose, saved }: Props = $props();
  const id = $props.id();
  const HINTS = {
    tokens:
      "A token is a bit shorter than a word. The AI reads the story again for each reply, so one reply in a long story can take 20,000 or more. With 0 they cannot use the shared models that write.",
    pictures: "With 0 they cannot use the shared services that make pictures.",
  };
  // The dialog is made anew each time it opens, so the first values are enough.
  // svelte-ignore state_referenced_locally
  const own = now.own.find((one) => one.user === user?.id);
  // svelte-ignore state_referenced_locally
  const daily = user ? own?.daily : now.everyone;
  let open = $state(true);
  let choice = $state(daily === undefined ? "same" : daily === null ? "none" : "some");
  // svelte-ignore state_referenced_locally
  let number = $state(String(daily ?? { tokens: 500_000, pictures: 20 }[of]));
  const options = $derived([
    ...(user ? [{ value: "same", label: `Like ${like}: ${inADay(now.everyone, of)}` }] : []),
    { value: "none", label: "No limit" },
    { value: "some", label: user ? "A limit of their own" : "A limit for each person" },
  ]);
  const sending = new Sending({ bad_request: "Use a whole number, at most 4 billion." });

  async function save() {
    const set = { user: user?.id ?? null, daily: choice === "some" ? Number(number) : null };
    const work = () =>
      user && choice === "same" ? api.clearAllowance(of, user.id) : api.setAllowance(of, set);
    if (!(await desk.call(async () => (await work(), true)))) return;
    saved();
    open = false;
  }
</script>

<Dialog title={of === "tokens" ? "Daily limit for text" : "Daily limit for pictures"} bind:open {onclose}>
  <form {id} onsubmit={(event) => sending.run(event, save)}>
    {#if user}<p>For {user.email}.</p>{/if}
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <Select label="How much?" {options} bind:value={choice} />
    {#if choice === "some"}
      <TextField
        label={of === "tokens" ? "Tokens in a day" : "Pictures in a day"}
        hint={HINTS[of]}
        inputmode="numeric"
        pattern="[0-9]+"
        autocomplete="off"
        required
        bind:value={number}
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
