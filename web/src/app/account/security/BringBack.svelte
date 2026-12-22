<script lang="ts">
  import { onDestroy } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import { CopyReader, NotACopy } from "../../backup/file";
  import { OpenCopy, type Seen } from "../../backup/restore";
  import type { Data } from "../../data";
  import { dropUnlocker, type OpenVault, VaultError } from "../../vault";
  import { Sending } from "../form.svelte";
  import { Old } from "./old.svelte";
  import OldWay from "./OldWay.svelte";
  import { keyBefore } from "./proof.svelte";
  import { amount } from "./words";
  import { when } from "./when";

  type Props = { data: Data; vault: OpenVault; onclose: () => void };

  let { data, vault, onclose }: Props = $props();

  let step = $state<"file" | "open" | "found" | "done">("file");
  let reader: CopyReader | undefined;
  let copy: OpenCopy | undefined;
  let seen = $state.raw<Seen>();
  let mine = $state(false);
  let over = $state<"here" | "file">("here");
  let progress = $state("");
  let notOurs = $state(false);
  let result = $state.raw<Awaited<ReturnType<OpenCopy["bringBack"]>>>();
  const old = new Old();
  const gone = new AbortController();
  const sending = new Sending(() => ({
    wrong_unlock:
      old.by === "code"
        ? "This code does not open the file. Is it the one from the day you saved it?"
        : "That is not the password from the day you saved it.",
  }));

  async function choose(event: Event & { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    notOurs = false;
    try {
      reader = await CopyReader.open(file);
      old.copies = reader.head.copies;
      step = "open";
    } catch (error) {
      if (!(error instanceof NotACopy)) throw error;
      notOurs = true;
    }
  }

  async function open() {
    if (!reader) return;
    const unlockers = await old.unlockers();
    try {
      for (const unlocker of unlockers) {
        const got = await keyBefore(reader.head.copies, unlocker);
        if (!got) continue;
        copy = await OpenCopy.open(reader, got.key, vault);
        seen = await copy.look(data);
        old.text = "";
        step = "found";
        return;
      }
      throw new VaultError("wrong_unlock");
    } finally {
      unlockers.forEach(dropUnlocker);
    }
  }

  async function bringBack() {
    if (!copy || !seen) return;
    const services = mine ? seen.services.map(({ id }) => id) : [];
    const choice = { services, over: over === "file" };
    result = await copy.bringBack(
      data,
      choice,
      ({ records, pictures }) => {
        progress = `So far: ${amount(records, pictures)}`;
      },
      gone.signal,
    );
    copy = undefined;
    step = "done";
  }

  const many = (count: number | undefined, one: string, more: string) =>
    count ? [`${count.toLocaleString()} ${count === 1 ? one : more}`] : [];
  const what = $derived([
    ...many(seen?.counts.chat, "story", "stories"),
    ...many(seen?.counts.character, "character", "characters"),
    ...many(seen?.counts.lorebook, "lorebook", "lorebooks"),
  ]);

  onDestroy(() => {
    gone.abort();
    copy = undefined;
  });
</script>

{#if step === "file"}
  <div class="lines">
    {#if notOurs}
      <Notice look="problem">This is not a copy from InnKeeper, or it is damaged at the very start.</Notice>
    {/if}
    <label class="file">
      Choose your file
      <input type="file" accept=".innkeeper" onchange={choose} />
    </label>
    <p>Its name ends in .innkeeper. Nothing changes until you have seen what is in it.</p>
    <div><Button onclick={onclose}>Cancel</Button></div>
  </div>
{:else if step === "done" && result}
  <div class="lines">
    <p role="status">
      <b>It is back.</b>
      {amount(result.saved, result.pictures)} came from your file.
      {#if result.same > 0}{result.same.toLocaleString()} were here already.{/if}
      {#if result.kept > 0}{result.kept.toLocaleString()} are different here and stay as they are.{/if}
    </p>
    {#if result.alone > 0}
      <p>
        {result.alone.toLocaleString()} could not come back, because the story or lorebook they belong to
        is not in the file.
      </p>
    {/if}
    <div><Button look="main" onclick={onclose}>Done</Button></div>
  </div>
{:else}
  <form onsubmit={(event) => sending.run(event, step === "open" ? open : bringBack)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if step === "open"}
      <OldWay {old} of="from the day you saved it" />
    {:else if seen}
      <p>
        <b>It opens.</b>
        {what.length > 0 ? `${what.join(", ")}.` : "There are no stories or characters in it."}
        {#if seen.end}You saved it {when(seen.end.made / 1000)}.{/if}
      </p>
      {#if !seen.end}
        <Notice look="warning" title="This file is not whole">
          It was cut short, or somebody changed it. What still opens can come back all the same.
        </Notice>
      {/if}
      {#if seen.services.length > 0}
        <div>
          <p>These AI services are in it too:</p>
          <ul>
            {#each seen.services as { id, name, address } (id)}<li><b>{name}</b> {address}</li>{/each}
          </ul>
        </div>
        <Switch
          look="box"
          label="These are all mine, take them along"
          hint="Without this they stay in the file, and you can add yours again by hand."
          bind:checked={mine}
        />
      {/if}
      {#if seen.differ > 0}
        <p>
          {seen.differ === 1 ? "One thing is" : `${seen.differ.toLocaleString()} things are`} different
          here by now. Which one do you want?
        </p>
        <Segments
          label="Where something here is different from the file"
          options={[
            { value: "here", label: "Keep what is here" },
            { value: "file", label: "Take the file's" },
          ]}
          bind:value={over}
        />
      {/if}
      {#if over === "file"}
        <p>What you wrote since you saved the file is replaced where the file has the same thing.</p>
      {/if}
    {/if}
    <p role="status">{sending.busy ? progress : ""}</p>
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {#if step === "open"}
          {sending.busy ? "Opening…" : "Open"}
        {:else}
          {sending.busy ? "Bringing it back…" : "Bring it back"}
        {/if}
      </Button>
      <Button onclick={onclose}>Cancel</Button>
    </div>
  </form>
{/if}

<style>
  .lines {
    display: grid;
    gap: 14px;
    max-width: 560px;
  }
  .file {
    display: grid;
    gap: 6px;
    font-weight: 600;
  }
  input {
    min-height: 44px;
    max-width: 100%;
    font: inherit;
    font-weight: 400;
  }
  input::file-selector-button {
    min-height: 44px;
    margin-right: 12px;
    padding: 0 18px;
    border: 1px solid var(--edge);
    border-radius: var(--r);
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  ul {
    margin: 6px 0 0;
    padding-left: 20px;
  }
  li {
    overflow-wrap: anywhere;
  }
</style>
