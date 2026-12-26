<script lang="ts">
  import { onMount } from "svelte";
  import type { BackupCopy } from "../../protocol/BackupCopy";
  import type { Backups } from "../../protocol/Backups";
  import type { BackupSettings } from "../../protocol/BackupSettings";
  import type { BackupTrouble } from "../../protocol/BackupTrouble";
  import Button from "../../ui/Button.svelte";
  import Part from "../Part.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import NumberField from "../../ui/NumberField.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Rows from "../Rows.svelte";
  import { moment, size } from "../words";
  import NewCode from "./NewCode.svelte";

  const TROUBLES: Record<BackupTrouble, string> = {
    no_room: "The disk is full.",
    folder:
      "The folder for backups is missing, or InnKeeper may not write there. Look at its line in the compose file.",
    damaged:
      "The database itself is damaged. Keep the copies below, they may still be good, and look at the disk.",
    other: "Something went wrong. Try once more, and look at the container's log.",
  };
  const LOOK_EVERY = 2000;

  let found = $state.raw<Backups>();
  let nightly = $state(false);
  let hour = $state("3");
  let making = $state(false);
  let removing = $state.raw<BackupCopy>();
  const loading = new Sending();
  const saving = new Sending();
  const working = new Sending({
    conflict: "One is being made already.",
    rate_limited: "There are ten copies from the last 24 hours already. Delete one, or wait.",
  });
  const copies = $derived(found?.copies.map((copy) => ({ ...copy, id: copy.name })) ?? []);

  // The server counts in UTC. People choose by their own clock.
  const hours = Array.from({ length: 24 }, (_, utc) => {
    const at = new Date();
    at.setUTCHours(utc, 0, 0, 0);
    const label = at.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
    return { value: String(utc), label, local: at.getHours() };
  }).sort((a, b) => a.local - b.local);

  async function read() {
    const answer = await desk.call(api.backups);
    if (!answer) return;
    found = answer;
    nightly = answer.settings.nightly;
    hour = String(answer.settings.hour);
  }
  const load = () => loading.run(undefined, read);

  onMount(() => {
    void load();
    // While one is being made, until it is there.
    const looking = setInterval(() => {
      if (found?.working) void load();
    }, LOOK_EVERY);
    return () => clearInterval(looking);
  });

  // One after the other: `saving` turns away what comes while it is at work, and a
  // change made meanwhile would be lost although the page shows it.
  let last: Promise<unknown> = Promise.resolve();
  const save = (change: Partial<BackupSettings>) => (last = last.then(() => send(change)));
  const send = (change: Partial<BackupSettings>) =>
    saving.run(undefined, async () => {
      if (!found) return;
      const settings = { ...found.settings, ...change };
      try {
        if (await desk.call(async () => (await api.setBackups(settings), true))) toast("Saved.");
      } finally {
        // Shows what counts, also after a no.
        await read();
      }
    });

  const make = () =>
    working.run(undefined, async () => {
      if (await desk.call(async () => (await api.makeBackup(), true))) await read();
    });

  async function download(name: string) {
    if (!(await desk.prove())) return;
    const link = document.createElement("a");
    link.href = api.backupAddress(name);
    link.download = name;
    link.click();
  }

  /** Closed first, because the question for proof is a dialog too. */
  async function remove() {
    const copy = removing;
    removing = undefined;
    if (!copy) return;
    await working.run(undefined, async () => {
      if (await desk.call(async () => (await api.removeBackup(copy.name), true))) {
        toast("The backup is deleted.");
      }
      await read();
    });
  }

  /** The person came here to have backups, so the first code also turns them on. */
  async function confirmed() {
    making = false;
    const first = !found?.has_code;
    toast("Your restore code counts from now on.");
    if (first) await save({ nightly: true });
    else await load();
  }
</script>

<h1>Backups</h1>
<p class="quiet">
  A backup holds everything the inn needs to come back: accounts, settings and the stories, which
  stay locked for you too. The file itself is locked with a restore code.
</p>
{#if loading.problem}
  <Notice look="problem">{loading.problem}</Notice>
  <p><Button icon="retry" onclick={load}>Try again</Button></p>
{/if}
{#snippet back()}
  <Part title="Bringing one back">
    <p>
      That happens on a new, empty server: its setup page asks whether you have a backup. To go back
      on this server, stop the inn without deleting it, start a new one beside it under another name,
      and bring the copy back there. Delete the old one only once all is well.
    </p>
  </Part>
{/snippet}

{#if found}
  {#if !found.has_code}
    <Part title="Turn on backups">
      <p>
        First you get a restore code to write down. From then on InnKeeper makes a copy every night.
      </p>
      <div><Button look="main" icon="key" onclick={() => (making = true)}>Make a restore code</Button></div>
    </Part>
    {@render back()}
  {:else}
    {#if found.failed}
      <Notice look="problem" title="The last backup did not work ({moment(found.failed.at)})">
        {TROUBLES[found.failed.why]}
      </Notice>
    {/if}
    <div class="cols">
      <Part title="Your copies">
        {#if working.problem}<Notice look="problem">{working.problem}</Notice>{/if}
        <div role="status">{#if found.working}<p>A copy is being made…</p>{/if}</div>
        {#if copies.length}
          <Rows label="Copies" icon="box" items={copies}>
            {#snippet row(copy)}
              <span>{moment(copy.made_at)}</span>
              <span class="when">{size(copy.bytes)}</span>
              <Button
                small
                aria-label="Download the copy of {moment(copy.made_at)}"
                onclick={() => download(copy.name)}>Download</Button
              >
              <Button
                small
                look="danger"
                aria-label="Delete the copy of {moment(copy.made_at)}"
                onclick={() => (removing = copy)}>Delete</Button
              >
            {/snippet}
          </Rows>
        {:else if !found.working}
          <p>None yet.</p>
        {/if}
        <div><Button icon="box" busy={working.busy || found.working} onclick={make}>Make one now</Button></div>
        <Notice>
          These copies are on the same machine as the inn. Download one now and then and keep it
          somewhere else, in case the whole disk breaks.
        </Notice>
      </Part>
      <div>
        <Part title="Every night">
          {#if saving.problem}<Notice look="problem">{saving.problem}</Notice>{/if}
          <Switch
            label="Make a copy every night"
            bind:checked={nightly}
            disabled={saving.busy}
            onchange={() => save({ nightly })}
          />
          {#if found.settings.nightly}
            <Select
              label="At"
              options={hours}
              bind:value={hour}
              disabled={saving.busy}
              onchange={() => save({ hour: Number(hour) })}
            />
            <p class="keep">
              Keep each copy for
              <NumberField
                label="Days to keep a copy"
                value={found.settings.keep_days}
                max={365}
                onchange={(keep_days) => save({ keep_days })}
              />
              days
            </p>
          {/if}
        </Part>
        <Part title="Restore code">
          <p>
            Lost yours? It cannot be shown again, but you can make a new one. Copies made before still
            need the old code.
          </p>
          <div><Button icon="key" onclick={() => (making = true)}>Make a new restore code</Button></div>
        </Part>
        {@render back()}
      </div>
    </div>
  {/if}
{/if}

<NewCode bind:open={making} done={confirmed} />

<Dialog
  title="Delete this copy?"
  bind:open={() => removing !== undefined, (open) => { if (!open) removing = undefined; }}
>
  {#if removing}<p>The copy of {moment(removing.made_at)} is then gone for good.</p>{/if}
  {#snippet actions()}
    <Button onclick={() => (removing = undefined)}>Keep</Button>
    <Button look="danger" onclick={remove}>Delete</Button>
  {/snippet}
</Dialog>

<style>
  .quiet {
    max-width: 620px;
    color: var(--mut);
  }
  .keep {
    display: flex;
    align-items: center;
    gap: 10px;
  }
</style>
