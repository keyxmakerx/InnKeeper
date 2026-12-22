<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { Share } from "../../protocol/Share";
  import type { ShareStatement } from "../../protocol/ShareStatement";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import { openKind, openPiece } from "../../engine";
  import type { Data } from "../data";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { newPersona } from "../characters/personas";
  import { address } from "../shell/address";
  import { ShareApi } from "./api";
  import Contents from "./Contents.svelte";
  import { dayText, isOver } from "./days";
  import { SharePictures } from "./pictures.svelte";
  import { arrive, keep, look, received, type Received, report, take } from "./received";
  import { why } from "./words";

  type Props = {
    data: Data;
    /** From a link that has not been opened yet. */
    secret?: string;
    /** The record of one that was opened before. */
    kept?: string;
    onclose: () => void;
  };
  let { data, secret, kept, onclose }: Props = $props();

  const api = new ShareApi();
  let open = $state(true);
  // svelte-ignore state_referenced_locally
  let step = $state<"ask" | "says" | "all" | "report" | "away">("ask");
  let busy = $state(false);
  let problem = $state("");
  // svelte-ignore state_referenced_locally
  let id = $state(kept);
  let share = $state.raw<Share>();
  let says = $state.raw<ShareStatement>();
  let one = $state.raw<Received>();
  let pictures = $state.raw<SharePictures>();
  onDestroy(() => pictures?.close());

  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let top = $state<HTMLElement>();

  async function run(task: () => Promise<void>) {
    busy = true;
    problem = "";
    try {
      await task();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }

  async function go(to: typeof step) {
    step = to;
    problem = "";
    await tick();
    top?.focus();
  }

  const refresh = async () => {
    const item = await data.get(id!);
    one = item?.state === "open" ? received(item.content) : undefined;
  };

  const start = () =>
    run(async () => {
      id = id ? await arrive(data, api, id) : await take(data, api, secret!);
      await refresh();
      ({ share, says } = await look(data, id));
      await go("says");
    });
  // svelte-ignore state_referenced_locally
  if (kept) void start();

  const show = () =>
    run(async () => {
      pictures = new SharePictures(share!);
      personas = (await data.list("persona")).flatMap((item) =>
        item.state === "open" ? [openPiece(item.content)] : [],
      );
      persona = personas[0]?.id;
      await go("all");
    });

  async function addPersona(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  const keepIt = () =>
    run(async () => {
      const me = share!.play ? personas.find((one) => one.id === persona) : newPersona("Me", "");
      if (!me) {
        problem = "Pick who you are in this story first.";
        return;
      }
      const kinds = (await data.list("kind")).flatMap((item) =>
        item.state === "open" ? [openKind(item.content)] : [],
      );
      const { story, lost } = await keep(data, id!, share!, me, kinds);
      const saved = story ? "The story is yours now." : "It is in your collection now.";
      toast(lost ? `${saved} ${lost === 1 ? "A picture" : `${lost} pictures`} could not be saved.` : saved);
      close();
      location.hash = story ? address.write(story) : address.collection;
    });

  const send = () =>
    run(async () => {
      await report(data, api, id!);
      await refresh();
      await go("all");
    });

  const throwAway = () =>
    run(async () => {
      await data.remove(id!);
      close();
    });

  const canReport = $derived(!!one && !one.reported && (one.last_day === null || !isOver(one.last_day)));
  const close = () => (open = false);
  const titles = {
    ask: "Someone shared something with you",
    says: "Before you see it",
    all: "What was shared with you",
    report: "Report this copy",
    away: "Throw it away?",
  };
</script>

<Dialog bind:open wide={step === "all"} title={titles[step]} {onclose}>
  <div class="form">
    {#if step === "ask"}
      {#if kept}
        {#if !problem}<p role="status">Opening your copy…</p>{/if}
      {:else}
        <p>
          The link works once. If you open it, you get a copy of your own, and the link is used up.
        </p>
        <p>
          InnKeeper cannot tell who it is from. Open it only if you know who sent you the link.
        </p>
      {/if}
    {:else if step === "says" && says}
      <p tabindex="-1" bind:this={top}>Whoever shared it says:</p>
      <ul>
        <li>
          {#if says.explicit}<strong>It holds sexual content.</strong>
          {:else}It holds no sexual content.{/if}
        </li>
        {#if says.ages.length}
          <li>{says.ages.length === 1 ? "One person in it has a stated age" : "Stated ages"}: {says.ages.join(", ")}</li>
        {/if}
        {#if says.without_age}
          <li>{says.without_age === 1 ? "One person has" : `${says.without_age} people have`} no stated age</li>
        {/if}
        {#if says.messages}
          <li>
            {says.messages.toLocaleString()} {says.messages === 1 ? "message" : "messages"} of a story
            come with it. People who appear only in those are not counted here.
          </li>
        {/if}
      </ul>
      <p class="note">Nobody has checked this. If it is not true, you can report it.</p>
    {:else if step === "all" && share}
      <p tabindex="-1" bind:this={top}>
        Nothing in it is in your collection until you keep it. No AI has read it.
      </p>
      {#if one?.reported}
        <Notice>You reported this copy. Whoever runs this server can read it now.</Notice>
      {/if}
      {#if one?.taken}<Notice>You have kept it before. Keeping it again makes another copy.</Notice>{/if}
      <Contents {share} src={(number) => pictures?.get(number)} />
      {#if share.play}
        <div class="who">
          <h3>Who are you in this story?</h3>
          <PersonaPicker {personas} bind:value={persona} onadd={addPersona} />
        </div>
      {/if}
    {:else if step === "report"}
      <p tabindex="-1" bind:this={top}>
        This sends the whole copy to whoever runs this server, and they can read all of it from then
        on. Nothing else of yours goes along.
      </p>
      <ul>
        <li>Whoever shared it can probably guess that it was you.</li>
        <li>A backup of the server may keep the copy longer than the report.</li>
        {#if one?.last_day}<li>You can report it until {dayText(one.last_day)}.</li>{/if}
      </ul>
    {:else if step === "away"}
      <p tabindex="-1" bind:this={top}>
        The copy is deleted, and then you can neither open nor report it any more.
        {#if one?.taken}What you kept of it stays in your collection.{/if}
      </p>
    {/if}
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  </div>

  {#snippet actions()}
    {#if step === "ask"}
      <Button onclick={close}>{kept ? "Close" : "Not now"}</Button>
      {#if !kept || problem}
        <Button look="main" {busy} onclick={start}>{problem ? "Try again" : "Open it"}</Button>
      {/if}
    {:else if step === "says"}
      <Button onclick={() => go("away")}>Throw it away</Button>
      <Button look="main" {busy} onclick={show}>Show it</Button>
    {:else if step === "all"}
      <Button onclick={() => go("away")}>Throw it away</Button>
      {#if canReport}<Button onclick={() => go("report")}>Report</Button>{/if}
      <Button look="main" {busy} onclick={keepIt}>Keep it</Button>
    {:else if step === "report"}
      <Button onclick={() => go("all")}>Back</Button>
      <Button look="danger" {busy} onclick={send}>Send the report</Button>
    {:else}
      <Button onclick={() => go(pictures ? "all" : "says")}>Back</Button>
      <Button look="danger" {busy} onclick={throwAway}>Throw it away</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .form {
    display: grid;
    gap: 16px;
  }
  .form > * {
    min-width: 0;
  }
  p {
    margin: 0;
  }
  p:focus-visible {
    outline: 0;
  }
  .note {
    color: var(--mut);
    font-size: 14px;
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding-left: 20px;
  }
  .who {
    display: grid;
    gap: 12px;
    padding-top: 10px;
  }
  h3 {
    margin: 0;
  }
</style>
