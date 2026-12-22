<script lang="ts">
  import type { AdminAccount } from "../../protocol/AdminAccount";
  import type { FirstAdmin } from "../../protocol/FirstAdmin";
  import * as api from "../api";
  import AccountForm from "../door/AccountForm.svelte";
  import Code from "./Code.svelte";

  type Props = {
    /** The one address where the setup can happen, if the settings name it. */
    only: string | null;
    done: (account: AdminAccount) => void;
  };
  let { only, done }: Props = $props();
  let steps = $state.raw<api.FirstSteps>();

  async function make(admin: FirstAdmin) {
    if (steps) done(await api.makeFirstAdmin(steps.token, admin));
  }
</script>

{#if steps}
  <AccountForm
    first
    started={steps.started}
    {make}
  />
{:else}
  <Code {only} begun={(begun) => (steps = begun)} />
{/if}
