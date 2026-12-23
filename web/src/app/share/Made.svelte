<script lang="ts">
  import type { ShareInfo } from "../../protocol/ShareInfo";
  import Button from "../../ui/Button.svelte";
  import Empty from "../../ui/Empty.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { ApiError, type Data } from "../data";
  import type { ShareApi } from "./api";
  import { dayText } from "./days";
  import { opened as read } from "./received";
  import { why } from "./words";

  let { data, api }: { data: Data; api: ShareApi } = $props();

  let made = $state.raw<(ShareInfo & { name?: string })[]>();
  let problem = $state("");
  let stopping = $state("");

  async function load() {
    const listed = await api.list();
    const names = new Map<string, string>();
    for (const item of await data.list("share")) {
      const kept = item.state === "open" ? read(item.content) : undefined;
      if (!kept || !("sent" in kept)) continue;
      const { id, name } = kept.sent;
      if (listed.some((one) => one.id === id)) names.set(id, name);
      // Its last day is over.
      else await data.remove(item.id);
    }
    made = listed.map((one) => ({ ...one, name: names.get(one.id) }));
  }
  const reload = () => load().catch((error: unknown) => (problem = why(error)));
  void reload();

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
</script>

<!-- The private links that the user made and that still work, or were opened. -->
{#if made?.length}
  <ul>
    {#each made as { id, name, last_day, opened } (id)}
      <li>
        <div>
          <strong>{name || "Something you shared"}</strong>
          <span>{opened ? "Somebody opened it" : `Waiting. Ends on ${dayText(last_day)}`}</span>
        </div>
        {#if !opened}
          <Button small busy={stopping === id} aria-label="Stop it: {name || 'something you shared'}" onclick={() => stop(id)}>
            Stop it
          </Button>
        {/if}
      </li>
    {/each}
  </ul>
{:else if made}
  <Empty icon="share" title="None." line="Open a character, a lorebook or a story to share it with one person." />
{:else if !problem}<p role="status">Asking the server…</p>{/if}
{#if problem}<Notice look="problem">{problem}</Notice>{/if}

<style>
  p {
    color: var(--mut);
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  li div {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  span {
    display: block;
    color: var(--mut);
    font-size: 15px;
  }
</style>
