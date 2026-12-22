<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Code from "../../ui/Code.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import Shown from "../characters/Shown.svelte";
  import { ApiError } from "../data";
  import type { Knock, Since } from "./desk";
  import { StillWaits } from "./host";
  import type { HostRoom } from "./room.svelte";
  import { LONGEST_SO_FAR, why } from "./words";

  type Props = { room: HostRoom; /** Somebody came in, or a link was used. */ onchange: () => void };
  let { room, onchange }: Props = $props();

  let knocks = $state.raw<Knock[]>([]);
  /** The player who has told the host the same code. */
  let same = $state<string>();
  /** The host has picked "Everything" when they opened it. */
  const isAll = untrack(() => room.book.now.from === null);
  let soFar = $state(untrack(() => room.book.now.so_far));
  let busy = $state(false);
  let problem = $state("");

  /** Nobody else has been in it yet, so nobody has read any of it. */
  let isFirst = $state(untrack(() => room.book.now.people.length === 0));
  let since = $state<Since>(untrack(() => (isFirst && isAll ? "from the beginning" : "from here on")));

  async function look() {
    try {
      const now = await room.desk.knocks();
      // It stands at the top of the page, which may be out of sight.
      for (const { name, member } of now) {
        if (!knocks.some((one) => one.member.player === member.player)) toast(`${name} asks to join`);
      }
      knocks = now;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
    }
  }
  $effect(() => {
    void room.table.knocking;
    void look();
  });

  async function letIn(who: Knock) {
    busy = true;
    problem = "";
    try {
      if (isFirst && since === "from here on") await room.store.startHere(soFar.trim());
      await room.desk.letIn(who, since, () => room.store.sendWaiting());
      toast(`${who.name} is in the story`);
      await room.store.meet();
    } catch (error) {
      problem =
        error instanceof ApiError && error.code === "forbidden"
          ? `${who.name} has not said that they are 18 or older. Send them a new link.`
          : error instanceof StillWaits
            ? `The others do not have the newest messages yet, and ${who.name} would get them too. Look at the story, and then let them in.`
            : why(error);
    }
    await done(who);
  }
  async function refuse(who: Knock) {
    busy = true;
    problem = "";
    try {
      await room.desk.refuse(who);
      toast("Not let in. The link is used up.");
    } catch (error) {
      problem = why(error);
    }
    await done(who);
  }
  async function done({ member }: Knock) {
    // The host may have ticked the next one meanwhile.
    if (same === member.player) same = undefined;
    isFirst = room.book.now.people.length === 0;
    since = "from here on";
    await look();
    busy = false;
    onchange();
  }
</script>

{#each knocks as who (who.member.player)}
  <Panel title="{who.name} asks to join" icon="door">
    <div class="ask">
      <p class="big">Somebody who calls themselves <b><Shown text={who.name} /></b> would like to play.</p>
      {#if who.label}<p class="mut">They came by the link that you made for “{who.label}”.</p>{/if}
      <p>
        Ask them for their code, by phone or in person. Not in the same place where you sent the link.
        Whoever has the same code is the one who has your link.
      </p>
      <Code letters={who.code.replaceAll("-", "")} />
      <Switch
        look="box"
        label="They told me the same code"
        bind:checked={() => same === who.member.player, (on) => (same = on ? who.member.player : undefined)}
      />
      <h3>What do they see of the past?</h3>
      <Segments
        label="What do they see of the past?"
        options={[
          { value: "from here on", label: "From here on" },
          { value: "from the beginning", label: isAll ? "Everything" : "Since you opened it" },
        ]}
        bind:value={since}
      />
      {#if since === "from the beginning"}
        <p class="mut">They can read all that you share of this story, from its start.</p>
      {:else if isFirst}
        <TextArea
          label="What happened so far"
          hint="They read this in place of everything until now. Read it over: it may tell nothing that they should not know yet."
          maxlength={LONGEST_SO_FAR}
          rows={4}
          bind:value={soFar}
        />
      {:else}
        <p class="mut">They get nothing of what was written before.</p>
      {/if}
      <div class="row">
        <Button look="main" disabled={same !== who.member.player} {busy} onclick={() => letIn(who)}>Let them in</Button>
        <Button disabled={busy} onclick={() => refuse(who)}>Don’t</Button>
      </div>
    </div>
  </Panel>
{/each}
{#if problem}<Notice look="problem">{problem}</Notice>{/if}

<style>
  .ask {
    display: grid;
    gap: 12px;
    justify-items: start;
  }
  .ask > :global(*) {
    max-width: 100%;
    margin: 0;
  }
  .big {
    font-size: 18px;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  h3 {
    font: 700 19px/1.3 var(--head);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
