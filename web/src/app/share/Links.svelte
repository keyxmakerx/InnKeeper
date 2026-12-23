<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import type { Data } from "../data";
  import { readShareLink } from "../vault";
  import { ShareApi } from "./api";
  import { dayText, isOver } from "./days";
  import { followed } from "./link.svelte";
  import Made from "./Made.svelte";
  import { opened, type Received } from "./received";
  import { why } from "./words";

  let { data, onclose }: { data: Data; onclose: () => void } = $props();

  const api = new ShareApi();
  let open = $state(true);
  let arrived = $state.raw<{ id: string; one: Received }[]>([]);
  let problem = $state("");
  let pasted = $state("");
  let wrong = $state(false);

  async function load() {
    for (const item of await data.list("share")) {
      const kept = item.state === "open" ? opened(item.content) : undefined;
      if (!kept || !("received" in kept)) continue;
      const { last_day, taken } = kept.received;
      // Kept for a report only, and the time for that is over.
      if (taken && last_day !== null && isOver(last_day)) await data.remove(item.id);
      else arrived = [...arrived, { id: item.id, one: kept.received }];
    }
  }
  load().catch((error: unknown) => (problem = why(error)));

  function paste(event: SubmitEvent) {
    event.preventDefault();
    const secret = readShareLink(pasted);
    wrong = !secret;
    if (secret) followed.secret = secret;
  }
</script>

<Dialog bind:open wide title="Private links" {onclose}>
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
      <h3>What you have shared</h3>
      <Made {data} {api} />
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
              <Button small aria-label="Look at it: opened on {day}" onclick={() => (followed.kept = id)}>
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
    font-size: 14px;
  }
</style>
