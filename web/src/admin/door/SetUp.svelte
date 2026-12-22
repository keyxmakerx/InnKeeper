<script lang="ts">
  import type { AdminAccount } from "../../protocol/AdminAccount";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import * as api from "../api";
  import Command from "../Command.svelte";
  import { ADMIN_CODE, words } from "../words";
  import AccountForm from "./AccountForm.svelte";
  import Doorway from "./Doorway.svelte";

  let { code, done }: { code: string; done: (account: AdminAccount) => void } = $props();

  // Once for each time the page opens: every start makes a new secret, and only
  // the last one counts.
  // svelte-ignore state_referenced_locally
  const started = api.startSetup(code);
</script>

{#await started}
  <Doorway title="Set up an admin account"><p>Opening…</p></Doorway>
{:then started}
  <AccountForm
    {started}
    make={async (admin) => done(await api.finishSetup({ code, ...admin }))}
  />
{:catch error}
  <Doorway title="This link does not work">
    <Notice look="problem">
      {words(error, {
        not_found: "It works once and for one day, and a newer link replaces it.",
        bad_request: "Part of it may be missing. Copy the whole link.",
      })}
    </Notice>
    <p>To get a new link, run this on the machine that InnKeeper runs on:</p>
    <Command text={ADMIN_CODE} />
    <p><Button href="#">Go to sign-in</Button></p>
  </Doorway>
{/await}
