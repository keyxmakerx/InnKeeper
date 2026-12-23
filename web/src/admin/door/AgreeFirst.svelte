<script lang="ts">
  import type { AdminAccount } from "../../protocol/AdminAccount";
  import Agree from "../../ui/Agree.svelte";
  import Button from "../../ui/Button.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Doorway from "./Doorway.svelte";

  /** For an admin from before there were terms, or from before they changed. */
  let { account }: { account: AdminAccount } = $props();
  const sending = new Sending();

  async function yes() {
    const done = await desk.call(async () => (await api.agree(), true));
    if (done) desk.enter({ ...account, agreed: true });
  }
</script>

<Doorway title="Before you go on">
  <p>Everybody on this server agrees to these terms once, and so do its admins.</p>
  <Agree
    host
    label="Agree and go on"
    busy={sending.busy}
    problem={sending.problem}
    onagree={(event) => sending.run(event, yes)}
  >
    <Button disabled={sending.busy} onclick={() => sending.run(undefined, () => desk.leave())}>Sign out</Button>
  </Agree>
</Doorway>
