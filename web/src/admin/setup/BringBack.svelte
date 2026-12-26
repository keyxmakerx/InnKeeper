<script lang="ts">
  import type { RestoreState } from "../../protocol/RestoreState";
  import type { RestoreTrouble } from "../../protocol/RestoreTrouble";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import { Sending } from "../form.svelte";
  import { moment } from "../words";
  import Road from "./Road.svelte";

  type Props = {
    token: string;
    back: () => void;
    /** The backup is in place and people can sign in. */
    done: () => void;
  };
  let { token, back, done }: Props = $props();
  // svelte-ignore state_referenced_locally
  const restoring = new api.Restoring(token);

  const TROUBLES: Record<RestoreTrouble, string> = {
    damaged: "This is not a backup of InnKeeper, or not all of it arrived. Try another copy.",
    newer: "A later version of InnKeeper made this backup. Update this server first.",
    no_room: "The disk of the server is full.",
  };

  const steps = ["Setup code", "Your backup", "Last look"];

  let files = $state<FileList>();
  let code = $state("");
  let sent = $state(0);
  /** This file has arrived whole, so a wrong code does not send it again. */
  let arrived = $state.raw<File>();
  let ready = $state.raw<Extract<RestoreState, { state: "ready" }>>();
  const file = $derived(files?.[0]);
  const looking = new Sending({
    bad_request: "This code does not open the file. Each backup needs the code from its own time.",
    storage_full: TROUBLES.no_room,
    not_found: "Too much time has passed. Reload the page and enter the setup code again.",
  });
  const using = new Sending();

  async function look() {
    if (!file) return;
    if (arrived !== file) {
      sent = 0;
      arrived = undefined;
      await restoring.send(file, (bytes) => (sent = bytes));
      arrived = file;
    }
    let state: RestoreState;
    try {
      state = await restoring.open(code);
    } catch (error) {
      const again = error instanceof api.ApiFailure && error.code === "bad_request";
      if (!again) arrived = undefined;
      throw error;
    }
    if (state.state === "ready") ready = state;
    else {
      arrived = undefined;
      looking.problem = TROUBLES[state.state === "failed" ? state.why : "damaged"];
    }
  }

  const other = () =>
    using.run(undefined, async () => {
      await restoring.cancel();
      ready = arrived = undefined;
      sent = 0;
    });
</script>

{#if ready}
  <Road step={2} {steps} title="Is this the one?">
    <dl>
      <dt>Made</dt>
      <dd>{moment(ready.made_at)}</dd>
      <dt>Admins</dt>
      <dd>
        <ul>
          {#each ready.admins as admin (admin)}<li>{admin}</li>{/each}
        </ul>
      </dd>
      <dt>People</dt>
      <dd>{ready.people.toLocaleString("en")}</dd>
    </dl>
    <Notice look="warning">
      Everything comes back as it was then. People you removed since are back too, and a password
      that was changed since is the old one again. Everybody signs in anew.
    </Notice>
    {#if ready.passkey_only}
      <Notice look="warning" title="Passkeys belong to an address">
        {ready.passkey_only === 1 ? "One person signs" : `${ready.passkey_only} people sign`} in
        only with a passkey. If the inn was not at <strong>{location.origin}</strong> before, passkeys
        no longer work, and those people need their recovery code.
      </Notice>
    {/if}
    {#if using.problem}<Notice look="problem">{using.problem}</Notice>{/if}
    <div class="on">
      <Button
        look="main"
        busy={using.busy}
        onclick={() => using.run(undefined, async () => (await restoring.use(), done()))}
      >
        {using.busy ? "Bringing it back…" : "Bring it back"}
      </Button>
      <Button onclick={other}>Choose another</Button>
    </div>
  </Road>
{:else}
  <Road step={1} {steps} title="Bring back a backup">
    <p>Accounts, locked stories and settings come back together. You see what is in the file first.</p>
    <form onsubmit={(event) => looking.run(event, look)}>
      <label class="file">
        <span>Backup file</span>
        <input type="file" required disabled={looking.busy} bind:files />
      </label>
      <TextField
        label="Restore code"
        hint="You wrote it down when you turned on backups. Without it nobody can open the file."
        autocomplete="off"
        autocapitalize="none"
        spellcheck={false}
        required
        bind:value={code}
      />
      {#if looking.busy && file}
        <div class="under-way" role="status">
          {#if arrived === file}
            <p>Checking the file…</p>
          {:else}
            <p>Sending the file…</p>
            <progress value={sent} max={file.size} aria-label="Sent"></progress>
          {/if}
        </div>
      {/if}
      {#if looking.problem}<Notice look="problem">{looking.problem}</Notice>{/if}
      <div class="on">
        <Button look="main" type="submit" busy={looking.busy}>Look into the file</Button>
        {#if !looking.busy}<Button onclick={back}>Back</Button>{/if}
      </div>
    </form>
  </Road>
{/if}

<style>
  .file,
  .under-way {
    display: grid;
    gap: 6px;
  }
  .file span,
  dt {
    font-weight: 600;
  }
  input::file-selector-button {
    min-height: 44px;
    margin-right: 12px;
    padding: 6px 18px;
    border: 1.5px solid transparent;
    border-radius: var(--r);
    background: var(--knob);
    color: var(--onknob);
    font: 600 16px var(--ui);
    cursor: pointer;
  }
  progress {
    width: 100%;
    accent-color: var(--acc);
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px 20px;
  }
  dd {
    overflow-wrap: anywhere;
  }
</style>
