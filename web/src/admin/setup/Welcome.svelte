<script lang="ts">
  import type { AdminAccount } from "../../protocol/AdminAccount";
  import type { FirstAdmin } from "../../protocol/FirstAdmin";
  import * as api from "../api";
  import AccountForm from "../door/AccountForm.svelte";
  import BringBack from "./BringBack.svelte";
  import Code from "./Code.svelte";

  type Props = {
    /** The one address where the setup can happen, if the settings name it. */
    only: string | null;
    done: (account: AdminAccount) => void;
    /** A backup is in place of a new account. */
    restored: () => void;
  };
  let { only, done, restored }: Props = $props();
  let steps = $state.raw<api.FirstSteps>();
  let restoring = $state(false);
  /** Which page "Back" leads to. */
  let fromAccount = $state(false);

  async function make(admin: FirstAdmin) {
    if (steps) done(await api.makeFirstAdmin(steps.token, admin));
  }
</script>

{#if steps && restoring}
  <BringBack token={steps.token} back={() => {
      if (!fromAccount) steps = undefined;
      restoring = fromAccount = false;
    }} done={restored} />
{:else if steps}
  <AccountForm
    first
    started={steps.started}
    {make}
    restore={() => (restoring = fromAccount = true)}
  />
{:else}
  <Code {only} begun={(begun, restore) => ((steps = begun), (restoring = restore))} />
{/if}
