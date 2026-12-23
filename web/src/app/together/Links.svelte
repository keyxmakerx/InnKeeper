<script lang="ts">
  import { tick, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import LinkTicket from "../../ui/LinkTicket.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import type { Accent } from "../../ui/theme";
  import { ApiError } from "../data";
  import { dayText, isOver } from "../share/days";
  import { joinLink } from "../vault/together";
  import type { OpenLink } from "./book";
  import type { HostRoom } from "./room.svelte";
  import { why } from "./words";

  type Props = {
    room: HostRoom;
    links: readonly OpenLink[];
    title: string;
    src?: string;
    cast: readonly { name: string; src?: string; accent?: Accent }[];
    onchange: () => void;
  };
  let { room, links, title, src, cast, onchange }: Props = $props();

  const open = $derived(links.filter(({ state, last_day }) => state === "open" && !isOver(last_day)));
  /** Those by which somebody waits at the door. */
  let used = $state.raw<ReadonlySet<string>>(new Set());
  let stopping = $state("");
  let problem = $state("");
  /** The browser would not copy it. */
  let byHand = $state<string>();
  let field = $state<HTMLElement>();
  const whole = ({ link }: OpenLink) => joinLink(location.origin, link);

  async function look() {
    try {
      used = await room.desk.usedLinks();
      onchange();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
    }
  }
  $effect(() => {
    void room.table.knocking;
    untrack(() => void look());
  });

  async function copy(one: OpenLink) {
    try {
      await navigator.clipboard.writeText(whole(one));
      toast("Link copied");
    } catch {
      byHand = one.id;
      await tick();
      field?.querySelector("input")?.select();
    }
  }
  async function stop({ id }: OpenLink) {
    stopping = id;
    problem = "";
    try {
      await room.desk.stopLink(id);
      toast("Stopped. The link leads nowhere now.");
    } catch (error) {
      problem = why(error);
    }
    stopping = "";
    onchange();
  }
</script>

<!-- The links by which nobody has come in yet. -->
{#each open as one (one.id)}
  <div class="one">
    {#if one.label}<p>For {one.label}</p>{/if}
    <LinkTicket
      {title}
      {src}
      {cast}
      link="{location.host}/#join={one.link.slice(0, 4)}…{one.link.slice(-4)}"
      ends="Ends on {dayText(one.last_day)}"
      used={used.has(one.id) ? "Somebody has used it. They wait for you to let them in." : undefined}
    >
      {#if !used.has(one.id)}
        <Button look="main" icon="copy" onclick={() => copy(one)}>Copy link</Button>
      {/if}
      <Button busy={stopping === one.id} onclick={() => stop(one)}>Stop it</Button>
    </LinkTicket>
    {#if byHand === one.id && !used.has(one.id)}
      <div bind:this={field}>
        <TextField label="Copy this link" readonly value={whole(one)} />
      </div>
    {/if}
  </div>
{/each}
{#if problem}<Notice look="problem">{problem}</Notice>{/if}

<style>
  .one {
    display: grid;
    gap: 8px;
    margin-bottom: 16px;
  }
  p {
    margin: 0;
    font-weight: 600;
  }
</style>
