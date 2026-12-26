<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { Share } from "../../protocol/Share";
  import type { ShareStatement } from "../../protocol/ShareStatement";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Icon from "../../ui/Icon.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import { openKind, openPiece } from "../../engine";
  import { ApiError, type Data } from "../data";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { newPersona } from "../characters/personas";
  import { readable } from "../characters/records";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import { ShareApi } from "./api";
  import { contentsOf, nameOf } from "./contents";
  import Contents from "./Contents.svelte";
  import { dayText, isOver } from "./days";
  import { SharePictures } from "./pictures.svelte";
  import { arrive, isRefused, keep, look, received, type Received, report, take } from "./received";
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
  let step = $state<"ask" | "says" | "all">("ask");
  /** It has arrived, and did not pass the check. Nothing of it shows. */
  let failed = $state(false);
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
    top?.closest("main")?.scrollTo(0, 0);
    top?.focus({ preventScroll: true });
  }
  onMount(() => top?.focus({ preventScroll: true }));

  const refresh = async () => {
    const item = await data.get(id!);
    one = item?.state === "open" ? received(item.content) : undefined;
  };

  const start = () =>
    run(async () => {
      id = id ? await arrive(data, api, id) : await take(data, api, secret!);
      await refresh();
      try {
        ({ share, says } = await look(data, id));
      } catch (error) {
        failed = isRefused(error);
        throw error;
      }
      await go("says");
    });
  // svelte-ignore state_referenced_locally
  if (kept) void start();

  const show = () =>
    run(async () => {
      pictures = new SharePictures(share!);
      personas = readable(await data.list("persona"), openPiece);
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
      const kinds = readable(await data.list("kind"), openKind);
      const { story, lost } = await keep(data, id!, share!, me, kinds);
      const saved = story ? "The story is yours now." : "It is in your collection now.";
      toast(lost ? `${saved} ${lost === 1 ? "A picture" : `${lost} pictures`} could not be saved.` : saved);
      onclose();
      location.hash = story ? address.write(story) : address.collection;
    });

  // Reporting it, or throwing it away

  let reporting = $state(false);
  let leaving = $state(false);
  let agreed = $state(false);
  /** Shown in the dialog that is open. */
  let refused = $state("");

  async function send() {
    busy = true;
    refused = "";
    try {
      await report(data, api, id!);
      await refresh();
      reporting = false;
      toast("Reported");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      // Nothing about who else reported something.
      refused =
        code === "rate_limited"
          ? "Whoever runs this server has many reports waiting. Try again in a few days."
          : code === "not_found"
            ? "This copy can no longer be reported."
            : why(error);
    } finally {
      busy = false;
    }
  }

  async function throwAway() {
    busy = true;
    refused = "";
    try {
      await data.remove(id!);
      leaving = false;
      toast("Thrown away");
      onclose();
    } catch (error) {
      refused = why(error);
    } finally {
      busy = false;
    }
  }

  const canReport = $derived(!!one && !one.reported && (one.last_day === null || !isOver(one.last_day)));
  const what = $derived(share && contentsOf(share).groups[0]);
  const cover = $derived(what?.pictures[0]);
  const inside = $derived.by(() => {
    if (!share || !says) return "";
    const { body, books } = share.story;
    const entries = books.reduce((sum, { pieces }) => sum + pieces.length, 0);
    const count = (many: number, one: string) => `${many.toLocaleString()} ${many === 1 ? one : `${one}s`}`;
    if (body === "lorebook") return `A lorebook with ${entries === 1 ? "1 entry" : `${entries} entries`}`;
    if ("character" in body) return "A character";
    // The check refuses it, because maps are only published.
    if ("map" in body) return "";
    const messages = says.messages ? ` and ${count(says.messages, "message")}` : "";
    return `A story with ${count(body.scene.cast.length, "character")}${messages}`;
  });
  const youngest = $derived(says?.ages.length ? Math.min(...says.ages) : undefined);
</script>

{#snippet reported()}
  <Notice>You reported this copy. Whoever runs this server can read it now.</Notice>
{/snippet}
{#snippet reportIt()}
  {#if canReport}
    <Button icon="banner" onclick={() => ((agreed = false), (refused = ""), (reporting = true))}>Report</Button>
  {/if}
{/snippet}

<div class="page">
  {#if step === "all" && share}
    {#if cover !== undefined && pictures?.get(cover)}
      <img class="cover" src={pictures.get(cover)} alt="" />
    {/if}
    <h1 tabindex="-1" bind:this={top}><Shown text={nameOf(share) || "No name"} /></h1>
    <p>Read it over. Nothing in it is among your things until you keep it, and no AI has read it.</p>
    {#if one?.reported}{@render reported()}{/if}
    {#if one?.taken}<Notice>You have kept it before. Keeping it again makes another copy.</Notice>{/if}
    {#if share.play}
      <Panel title="Who you are" icon="person">
        <PersonaPicker {personas} bind:value={persona} onadd={addPersona} />
      </Panel>
    {/if}
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    <div class="row">
      <Button look="main" {busy} onclick={keepIt}>Keep it</Button>
      {@render reportIt()}
      <Button onclick={() => ((refused = ""), (leaving = true))}>Throw it away</Button>
      {#if kept}<Button onclick={onclose}>Close</Button>{/if}
    </div>
    <Panel title="Everything in it" icon="list">
      <Contents {share} src={(number) => pictures?.get(number)} />
    </Panel>
  {:else}
    <div class="parcel">
      <div class="view unlit" aria-hidden="true">
        <Icon name={failed ? "warning" : step === "ask" ? "lock" : "unlock"} size={44} />
      </div>
      <div class="stub">
        {#if failed}
          <h1 tabindex="-1" bind:this={top}>This copy cannot be shown</h1>
          <p>It did not pass a check that every copy goes through, so you see nothing of it.</p>
        {:else if step === "says" && says}
          <h1 tabindex="-1" bind:this={top}>Before you look</h1>
          <ul class="told">
            <li><Icon name="stories" /><span>{inside}</span></li>
            <li>
              <Icon name={says.explicit ? "warning" : "done"} />
              <span>{says.explicit ? "Some of it is sexual" : "Nothing in it is sexual"}</span>
            </li>
            {#if youngest !== undefined}
              <li>
                <Icon name="people" />
                <span>
                  {says.ages.length === 1
                    ? `One person in it is said to be ${youngest}`
                    : `${says.ages.length} people in it are said to be ${youngest} or older`}
                </span>
              </li>
            {/if}
            {#if says.without_age}
              <li>
                <Icon name="people" />
                <span>{says.without_age === 1 ? "One person has" : `${says.without_age} people have`} no stated age</span>
              </li>
            {/if}
          </ul>
          <p class="mut">
            This is what the sender says about it. Nobody has checked it. If it is not true, you can
            report it.
            {#if says.messages}People who appear only in the messages are not counted.{/if}
          </p>
        {:else if kept}
          <h1 tabindex="-1" bind:this={top}>What you opened before</h1>
          {#if !problem}<p role="status">Opening your copy…</p>{/if}
        {:else}
          <h1 tabindex="-1" bind:this={top}>Someone shared something with you</h1>
          <p>
            Opening it uses up the link. What is inside becomes yours, and is saved so that only you
            can open it.
          </p>
          <p class="mut">A link cannot prove who made it. Ask the person who sent it to you.</p>
        {/if}
        {#if problem}<Notice look="problem">{problem}</Notice>{/if}
        {#if failed && one?.reported}{@render reported()}{/if}
        <div class="row">
          {#if failed}
            {@render reportIt()}
            <Button onclick={() => ((refused = ""), (leaving = true))}>Throw it away</Button>
            <Button onclick={onclose}>Close</Button>
          {:else if step === "says"}
            <Button look="main" {busy} onclick={show}>Show it</Button>
            <Button onclick={() => ((refused = ""), (leaving = true))}>Throw it away</Button>
          {:else}
            {#if !kept || problem}
              <Button look="main" {busy} onclick={start}>{problem ? "Try again" : "Open it"}</Button>
            {/if}
            <Button onclick={onclose}>{kept ? "Close" : "Not now"}</Button>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>

<Dialog bind:open={reporting} title="Report this copy">
  <div class="form">
    <p>
      Whoever runs this server will be able to read this one copy, all of it. Nothing else of yours
      goes along. They keep it until they have decided, and backups may hold it a little longer.
    </p>
    <p>Your name is not shown to them. The sender can probably guess who it was.</p>
    <Switch look="box" label="Send them the copy" bind:checked={agreed} />
    {#if one?.last_day}<Notice>You can report it until {dayText(one.last_day)}.</Notice>{/if}
    {#if refused}<Notice look="problem">{refused}</Notice>{/if}
  </div>
  {#snippet actions()}
    <Button onclick={() => (reporting = false)}>Cancel</Button>
    <Button look="main" {busy} disabled={!agreed} onclick={send}>Send the report</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={leaving} title="Throw it away?">
  <div class="form">
    <p>
      The copy is deleted, and then you can neither open nor report it any more.
      {#if one?.taken}What you kept of it stays with your things.{/if}
    </p>
    {#if refused}<Notice look="problem">{refused}</Notice>{/if}
  </div>
  {#snippet actions()}
    <Button onclick={() => (leaving = false)}>Cancel</Button>
    <Button look="danger" {busy} onclick={throwAway}>Delete it</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    max-width: 720px;
  }
  /* The ticket that its sender saw, with nothing of it shown yet. */
  .parcel {
    overflow: hidden;
    width: 100%;
    max-width: 560px;
    margin: 4vh auto 0;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: var(--low);
  }
  .view {
    display: grid;
    place-items: center;
    height: 150px;
    color: var(--lamplight);
  }
  .stub {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    padding: 20px 22px 22px;
    border-top: 2px dashed var(--edge);
  }
  h1 {
    overflow-wrap: anywhere;
  }
  h1:focus-visible {
    outline: 0;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 6px;
  }
  .told {
    display: grid;
    gap: 10px;
    width: 100%;
  }
  .told li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    border-radius: var(--r);
    background: var(--soft);
    font-weight: 600;
  }
  .told :global(svg) {
    flex: none;
    color: var(--mut);
  }
  .cover {
    width: 100%;
    height: 260px;
    border-radius: var(--r);
    object-fit: cover;
  }
  .form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  @media (max-width: 640px) {
    .cover {
      height: 190px;
    }
  }
</style>
