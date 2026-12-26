<script lang="ts">
  import { onMount } from "svelte";
  import type { AdminInfo } from "../../protocol/AdminInfo";
  import AccountName from "../../ui/AccountName.svelte";
  import Button from "../../ui/Button.svelte";
  import Part from "../Part.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import NewLink from "../NewLink.svelte";
  import Rows from "../Rows.svelte";
  import { day } from "../words";
  import Passkeys from "./Passkeys.svelte";

  let admins = $state.raw<AdminInfo[]>();
  let removing = $state.raw<AdminInfo>();
  let password = $state("");
  const loading = new Sending();
  const remove = new Sending({ not_found: "This account is already gone." });
  const change = new Sending({ bad_request: "Use at least 14 characters." });
  const ending = new Sending();

  const load = () =>
    loading.run(undefined, () => desk.call(async () => void (admins = await api.admins())));
  onMount(load);

  /** Closed first, because the question for proof is a dialog too. */
  async function removeThem() {
    const who = removing;
    removing = undefined;
    if (!who) return;
    const worked = await remove.run(undefined, async () => {
      const gone = await desk.call(async () => (await api.removeAdmin(who.id), true));
      if (gone) toast(`${who.email} is no longer an admin.`);
    });
    if (worked) await load();
  }

  const changePassword = async () => {
    const changed = await desk.call(async () => (await api.changePassword(password), true));
    if (!changed) return;
    password = "";
    toast("Password changed. Your other sessions have ended.");
  };

  const endOthers = async () => {
    const ended = await desk.call(async () => (await api.endOtherSessions(), true));
    if (ended) toast("You are now signed in only here.");
  };
</script>

<h1>Admins</h1>
<div class="cols">
  <div>
    <Part title="Who can open these pages">
      {#if loading.problem}
        <Notice look="problem">{loading.problem}</Notice>
        <p><Button icon="retry" onclick={load}>Try again</Button></p>
      {/if}
      {#if remove.problem}<Notice look="problem">{remove.problem}</Notice>{/if}
      {#if admins}
        <Rows label="Admins" icon="shield" items={admins}>
          {#snippet row(admin)}
            <span>{admin.email}{admin.you ? " (you)" : ""}</span>
            <span class="when">Since {day(admin.created_at)}</span>
            {#if !admin.you}
              <Button
                small
                look="danger"
                aria-label="Remove {admin.email}"
                busy={remove.busy}
                onclick={() => (removing = admin)}>Remove</Button
              >
            {/if}
          {/snippet}
        </Rows>
      {/if}
      <details>
        <summary>Add another admin</summary>
        <p>It takes a link that only whoever runs this server can get.</p>
        <NewLink />
      </details>
    </Part>

    <Part title="Signed in somewhere else?">
      <p>This signs you out everywhere but here.</p>
      {#if ending.problem}<Notice look="problem">{ending.problem}</Notice>{/if}
      <div>
        <Button icon="leave" busy={ending.busy} onclick={() => ending.run(undefined, endOthers)}>
          End other sessions
        </Button>
      </div>
    </Part>
  </div>
  <div>
    <Passkeys />

    <Part title="Your password">
      <form onsubmit={(event) => change.run(event, changePassword)}>
        {#if change.problem}<Notice look="problem">{change.problem}</Notice>{/if}
        {#if desk.place.at === "desk"}<AccountName email={desk.place.account.email} />{/if}
        <TextField
          label="New password"
          type="password"
          name="new-password"
          autocomplete="new-password"
          hint="At least 14 characters. Four or five unrelated words work well. Your passkeys above keep working, so remove any that is not yours."
          minlength={14}
          required
          bind:value={password}
        />
        <div><Button type="submit" busy={change.busy}>Change password</Button></div>
      </form>
    </Part>
  </div>
</div>

<Dialog
  title="Remove this admin?"
  open={removing !== undefined}
  onclose={() => (removing = undefined)}
>
  <p>
    {removing?.email} is signed out at once and can no longer open these pages. Look at the open
    invites too, because links they made still work.
  </p>
  {#snippet actions()}
    <Button onclick={() => (removing = undefined)}>Keep</Button>
    <Button look="danger" onclick={removeThem}>Remove</Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 14px;
  }
  form {
    max-width: 460px;
  }
  summary {
    cursor: pointer;
  }
  details p {
    margin: 10px 0;
  }
</style>
