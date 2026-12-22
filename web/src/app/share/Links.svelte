<script lang="ts">
  import type { KeptShare } from "../../protocol/KeptShare";
  import { EngineError, openKeptShare } from "../../engine";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { ApiError, type Data } from "../data";
  import { readShareLink } from "../vault";
  import { type ListedShare, ShareApi } from "./api";
  import { dayText, isOver } from "./days";
  import type { Received } from "./received";
  import { why } from "./words";

  type Props = {
    data: Data;
    onclose: () => void;
    /** Opens a pasted link, or a copy that arrived before. */
    onopen: (what: { secret: string } | { kept: string }) => void;
  };
  let { data, onclose, onopen }: Props = $props();

  const api = new ShareApi();
  let open = $state(true);
  let sent = $state.raw<(ListedShare & { name?: string })[]>();
  let arrived = $state.raw<{ id: string; one: Received }[]>([]);
  let problem = $state("");
  let stopping = $state("");
  let pasted = $state("");
  let wrong = $state(false);

  async function load() {
    const records = (await data.list("share")).flatMap((item) => {
      const kept = item.state === "open" ? opened(item.content) : undefined;
      return kept ? [{ record: item.id, kept }] : [];
    });
    arrived = [];
    for (const { record, kept } of records) {
      if (!("received" in kept)) continue;
      const { last_day, taken } = kept.received;
      // Kept for a report only, and the time for that is over.
      if (taken && last_day !== null && isOver(last_day)) await data.remove(record);
      else arrived = [...arrived, { id: record, one: kept.received }];
    }
    const listed = await api.list();
    const names = new Map<string, string>();
    for (const { record, kept } of records) {
      if (!("sent" in kept)) continue;
      if (listed.some(({ id }) => id === kept.sent.id)) names.set(kept.sent.id, kept.sent.name);
      else await data.remove(record);
    }
    sent = listed.map((one) => ({ ...one, name: names.get(one.id) }));
  }
  const reload = () => load().catch((error: unknown) => (problem = why(error)));
  void reload();

  /** Undefined if a newer version of the app wrote it. */
  function opened(content: unknown): KeptShare | undefined {
    try {
      return openKeptShare(content);
    } catch (error) {
      if (error instanceof EngineError) return undefined;
      throw error;
    }
  }

  async function stop(id: string) {
    stopping = id;
    problem = "";
    try {
      await api.stop(id);
    } catch (error) {
      problem =
        error instanceof ApiError && error.code === "conflict"
          ? "Somebody opened it in the meantime, so it cannot be stopped any more."
          : why(error);
    }
    stopping = "";
    await reload();
  }

  const opening = (what: Parameters<typeof onopen>[0]) => {
    then = () => onopen(what);
    open = false;
  };
  /** Only after the dialog has closed, because that moves the focus. */
  let then: (() => void) | undefined;
  function closed() {
    onclose();
    then?.();
  }

  function paste(event: SubmitEvent) {
    event.preventDefault();
    const secret = readShareLink(pasted);
    wrong = !secret;
    if (secret) opening({ secret });
  }
</script>

<Dialog bind:open wide title="Private links" onclose={closed}>
  <div class="all">
    <form onsubmit={paste}>
      <TextField
        label="Open a link that somebody sent you"
        placeholder="Paste it here"
        autocomplete="off"
        error={wrong ? "This is not a whole private link." : undefined}
        bind:value={pasted}
      />
      <Button type="submit">Open</Button>
    </form>

    <section>
      <h3>Links you made</h3>
      {#if sent?.length}
        <ul>
          {#each sent as { id, name, last_day, opened } (id)}
            <li>
              <div>
                <strong>{name || "Something you shared"}</strong>
                <span>{opened ? "Somebody opened it" : `Not opened yet. Works until ${dayText(last_day)}`}</span>
              </div>
              {#if !opened}
                <Button small busy={stopping === id} aria-label="Stop it: {name || 'something you shared'}" onclick={() => stop(id)}>
                  Stop it
                </Button>
              {/if}
            </li>
          {/each}
        </ul>
      {:else if sent}<p>None. Open a character, a lorebook or a story to share it with one person.</p>
      {:else if !problem}<p role="status">Asking the server…</p>{/if}
    </section>

    {#if arrived.length}
      <section>
        <h3>Copies you opened</h3>
        <ul>
          {#each arrived as { id, one } (id)}
            {const day = $derived(dayText(Math.floor(one.opened / 1000)))}
            <li>
              <div>
                <strong>Opened on {day}</strong>
                <span>
                  {one.taken ? "You kept it." : "You have not kept it yet."}
                  {#if one.reported}You reported it.
                  {:else if one.last_day !== null && !isOver(one.last_day)}You can report it until {dayText(one.last_day)}.{/if}
                </span>
              </div>
              <Button small aria-label="Look at it: opened on {day}" onclick={() => opening({ kept: id })}>
                Look at it
              </Button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  </div>
  {#snippet actions()}<Button look="main" onclick={() => (open = false)}>Done</Button>{/snippet}
</Dialog>

<style>
  .all {
    display: grid;
    gap: 24px;
  }
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
    gap: 10px;
  }
  form:has(:global([aria-invalid="true"])) {
    align-items: center;
  }
  h3 {
    margin: 0 0 4px;
  }
  p {
    margin: 0;
    color: var(--mut);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 10px 0;
    border-bottom: 1px solid var(--edge);
  }
  li div {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  span {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
</style>
