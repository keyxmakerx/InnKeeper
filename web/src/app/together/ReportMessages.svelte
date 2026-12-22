<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { ApiError } from "../data";
  import { MOST_REPORTED, type Reportable, reportable, reportThese } from "./report";
  import type { Room } from "./room.svelte";
  import { why } from "./words";

  type Props = {
    room: Room;
    /** Messages that are covered for this person now. They are not shown here either. */
    covered?: (id: string) => boolean;
    open: boolean;
  };
  let { room, covered = () => false, open = $bindable() }: Props = $props();

  const STEP = 20;
  const LONGEST = 220;
  const UNCLEAR = "This message could not be read. The admin sees everything that was sent in it.";

  let all = $state.raw<Reportable[]>([]);
  let hidden = $state(0);
  let shown = $state(STEP);
  let picked = $state.raw<ReadonlySet<string>>(new Set());
  let report = "";
  let busy = $state(false);
  let problem = $state("");

  // What arrives while somebody picks would move the list under their finger.
  function begin() {
    const found = reportable(room.shared);
    all = found.filter(({ id }) => !covered(id));
    hidden = found.length - all.length;
    shown = STEP;
    picked = new Set();
    report = crypto.randomUUID();
    problem = "";
  }
  $effect(() => {
    if (open) untrack(begin);
  });

  const lines = $derived(all.slice(-shown));
  const excerpt = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text);

  function pick(id: string, on: boolean) {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    picked = next;
  }

  async function send() {
    busy = true;
    problem = "";
    try {
      await reportThese(room.shared, report, picked);
      open = false;
      toast("Reported. Thank you.");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      problem =
        code === "rate_limited"
          ? "Whoever runs this server has many reports waiting. Try again in a few days."
          : code === "not_found"
            ? "One of these messages can no longer be reported."
            : why(error);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog title="Report messages" bind:open>
  {#if all.length}
    <p>Tick the messages that whoever runs this server should look at. They can read those, with their pictures, and nothing else of the story. The place and the lines of the Ledger do not go along.</p>
    {#if all.length > lines.length}
      <div class="more"><Button small onclick={() => (shown += STEP)}>Show earlier ones</Button></div>
    {/if}
    <ul>
      {#each lines as { id, name, text, picture } (id)}
        <li>
          <Switch
            look="box"
            label={name}
            hint={text === undefined ? UNCLEAR : excerpt(text) || (picture ? "A picture" : "")}
            disabled={!picked.has(id) && picked.size >= MOST_REPORTED}
            bind:checked={() => picked.has(id), (on) => pick(id, on)}
          />
        </li>
      {/each}
    </ul>
  {:else}
    <p>Nobody else has written anything here that you could report.</p>
  {/if}
  {#if hidden}
    <p class="mut">
      {hidden === 1 ? "One message is" : `${hidden} messages are`} covered and not listed. Read it in the story
      first if you want to report it.
    </p>
  {/if}
  {#if all.length}
    <Notice>
      The admin sees these messages together and the day, but not who reported them. They and the other person
      can probably guess. The messages stay readable for the admin until the report is closed, and backups may
      keep a copy longer.
    </Notice>
  {/if}
  {#if problem}<div class="gap"><Notice look="problem">{problem}</Notice></div>{/if}
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" {busy} disabled={picked.size === 0} onclick={send}>Report {picked.size || ""}</Button>
  {/snippet}
</Dialog>

<style>
  ul {
    display: grid;
    margin: 8px 0;
    padding: 0;
    list-style: none;
  }
  li {
    overflow-wrap: anywhere;
  }
  .more {
    margin-top: 12px;
  }
  .mut {
    margin: 0 0 12px;
    color: var(--mut);
    font-size: 15px;
  }
  .gap {
    margin-top: 12px;
  }
</style>
