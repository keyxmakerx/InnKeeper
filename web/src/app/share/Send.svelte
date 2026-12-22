<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { Shared } from "../../engine/types/Shared";
  import type { KeptShare } from "../../protocol/KeptShare";
  import type { Share } from "../../protocol/Share";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import type { Data } from "../data";
  import { type SealedShare, shareLink } from "../vault";
  import YesNo from "../characters/YesNo.svelte";
  import Drafted from "../characters/Drafted.svelte";
  import { type Marked, marked } from "../characters/drafted";
  import Shown from "../characters/Shown.svelte";
  import { type MadeShare, ShareApi } from "./api";
  import { around, placeAt } from "./contents";
  import Contents from "./Contents.svelte";
  import { dayText } from "./days";
  import { type Chosen, gather, type Gathered, type Kept, pack, put, type Subject, withoutAge } from "./gather";
  import { SharePictures } from "./pictures.svelte";
  import { why } from "./words";

  type Props = { data: Data; subject: Subject; onclose: () => void };
  let { data, subject, onclose }: Props = $props();

  const api = new ShareApi();
  let open = $state(true);
  let step = $state<"choose" | "look" | "link">("choose");
  let all = $state.raw<Gathered>();
  let busy = $state(false);
  let problem = $state("");

  // What goes along

  let books = $state<string[]>([]);
  let messages = $state(false);
  let withoutName = $state(true);
  let note = $state(false);
  let instructions = $state(false);
  let explicit = $state<boolean>();
  let adults = $state(false);
  let unanswered = $state(false);
  let ages = $state<Record<string, string>>({});
  let ageMissing = $state(false);

  const story = $derived(all && typeof all.what === "object" && "story" in all.what ? all.what.story : undefined);
  const me = $derived(all?.personas.find(({ piece }) => piece.id === story?.playing)?.piece.name);
  const offered = $derived(all && all.what !== "lorebook" ? all.books : []);
  const chosen = $derived<Chosen>({
    books,
    messages,
    without_my_name: withoutName,
    note,
    instructions,
    explicit: explicit ?? false,
    adults_in_messages: adults,
  });
  /** Whose age is asked for. */
  let nameless = $state.raw<readonly Kept[]>([]);
  $effect(() => {
    nameless = all && explicit ? withoutAge(all, chosen) : [];
  });

  async function read() {
    all = await gather(data, subject);
  }
  read().then(
    () => (books = all!.books.map(({ book }) => book.id)),
    (error: unknown) => (problem = why(error)),
  );

  // What it looks like

  let shared = $state.raw<Shared>();
  let packed = $state.raw<{ share: Share; sealed: SealedShare }>();
  let pictures = $state.raw<SharePictures>();
  let made = $state.raw<MadeShare>();
  onDestroy(() => pictures?.close());

  const typedAge = (id: string) => {
    const typed = (ages[id] ?? "").trim();
    return /^\d{1,6}$/.test(typed) ? Number(typed) : undefined;
  };

  /** Saves the ages that were asked for, with the characters themselves. */
  async function saveAges() {
    for (const { piece, collection, parent } of nameless) {
      const item = await data.get<object>(piece.id);
      if (item?.state !== "open") continue;
      const content = { ...item.content, age: typedAge(piece.id) };
      await data.save({ id: piece.id, collection, parent, content });
    }
  }

  async function lookOver() {
    problem = "";
    unanswered = explicit === undefined;
    ageMissing = nameless.some(({ piece }) => typedAge(piece.id) === undefined);
    if (unanswered || ageMissing) {
      await tick();
      const at = unanswered ? "[data-explicit] input" : "[data-ages] [aria-invalid=true]";
      form?.querySelector<HTMLElement>(at)?.focus();
      return;
    }
    if (explicit && messages && !adults) {
      problem = "Say that everyone in the messages is an adult too, or leave the messages out.";
      return;
    }
    busy = true;
    try {
      if (nameless.length) {
        await saveAges();
        await read();
      }
      shared = put(all!, chosen);
      packed = await pack(data, shared);
      pictures?.close();
      pictures = new SharePictures(packed.share);
      step = "look";
      await tick();
      top?.focus();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }

  /** The titles of what stays behind. */
  const leftOut = $derived.by(() => {
    if (!all || !shared) return [];
    const ids = new Set(shared.left_out);
    const pieces = [...all.pieces, ...all.cast].map(({ piece }) => piece);
    const lore = all.books.flatMap((one) => one.pieces);
    return [
      ...(story?.sections ?? []).map((one) => ({ ...one, of: "" })),
      ...[...pieces, ...lore].flatMap((one) => one.sections.map((s) => ({ ...s, of: one.name }))),
    ].flatMap(({ id, title, of }) => (ids.has(id) ? [[title || "Untitled", of].filter(Boolean).join(", ")] : []));
  });
  const places = $derived(
    packed && shared
      ? shared.name_left.map((pointer) => {
          const { where, text } = placeAt(packed!.share, pointer);
          return { where, text: around(text, shared!.my_names) };
        })
      : [],
  );

  /** Written by the assistant after it read private things, and not read over yet. */
  const unread = $derived.by(() => {
    if (!all) return [];
    const { what } = all;
    const its = [...all.pieces, ...all.cast].map(
      ({ piece, ...place }): Marked => ({ ...place, content: piece }),
    );
    for (const { book, pieces } of all.books) {
      if (what !== "lorebook" && !books.includes(book.id)) continue;
      its.push({ collection: "lorebook", parent: null, content: book });
      for (const content of pieces) its.push({ collection: "lore", parent: book.id, content });
    }
    return marked(its);
  });

  // The link

  const link = $derived(packed ? shareLink(location.origin, packed.sealed.secret) : "");
  let copied = $state(false);

  async function send() {
    if (!packed || !all) return;
    busy = true;
    problem = "";
    try {
      const { findHash, blob } = packed.sealed;
      made = await api.make(findHash, blob);
      step = "link";
      const { id, last_day } = made;
      const content: KeptShare = { sent: { id, name: all.name, last_day } };
      // Only a name for the list of links. The list works without it.
      await data.save({ collection: "share", parent: null, content }).catch(() => {});
      await tick();
      field?.querySelector("input")?.select();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch {
      // Not allowed, or not a safe address. It is selected, to copy by hand.
      field?.querySelector("input")?.select();
    }
  }

  let form = $state<HTMLElement>();
  let top = $state<HTMLElement>();
  let field = $state<HTMLElement>();
  const close = () => (open = false);
  const change = (id: string, on: boolean) =>
    (books = on ? [...books, id] : books.filter((one) => one !== id));
  const title = $derived(
    step === "link"
      ? "Your link is ready"
      : step === "look"
        ? "This is what they get"
        : all
          ? `Share ${all.name || "this story"} privately`
          : "Share privately",
  );
</script>

<Dialog bind:open wide {title} dismissable={step !== "link"} {onclose}>
  {#if step === "choose"}
    {#if !all}
      {#if !problem}<p role="status">Putting it together…</p>{/if}
    {:else}
      <div class="form" bind:this={form}>
        <p>
          You get a link that opens once. Whoever opens it gets a copy of their own, and needs an
          account on this server.
        </p>
        {#if offered.length || story}
          <div class="along">
            <h3>What goes along</h3>
            {#each offered as { book, pieces } (book.id)}
              <Switch
                look="box"
                label="The lorebook {book.name}"
                hint={pieces.length === 1 ? "1 entry of lore" : `${pieces.length} entries of lore`}
                bind:checked={() => books.includes(book.id), (on) => change(book.id, on)}
              />
            {/each}
            {#if story}
              {#if all.messages.length}
                <Switch
                  look="box"
                  label="The messages"
                  hint="{all.messages.length.toLocaleString()} so far. Hidden and out-of-character ones stay with you."
                  bind:checked={messages}
                />
              {/if}
              {#if story.note?.text}
                <Switch look="box" label="The author’s note" bind:checked={note} />
              {/if}
              {#if story.instructions || story.closing}
                <Switch look="box" label="Your own instructions to the AI" bind:checked={instructions} />
              {/if}
              {#if me}
                <Switch
                  look="box"
                  label="Take the name {me} out"
                  hint="Whoever opens the link takes that place, under their own name."
                  bind:checked={withoutName}
                />
              {/if}
            {/if}
          </div>
        {/if}
        <div data-explicit>
          <YesNo
            question="Does it hold sexual content?"
            hint="They are told before they see any of it. Everyone in it must then be 18 or over."
            missing={unanswered}
            bind:value={explicit}
          />
        </div>
        {#if explicit && nameless.length}
          <div class="ages" data-ages>
            <h3>How old are they?</h3>
            <p class="note">InnKeeper saves it with them, so you are asked only once.</p>
            {#each nameless as { piece } (piece.id)}
              <TextField
                label={piece.name || "No name"}
                inputmode="numeric"
                autocomplete="off"
                maxlength={6}
                error={ageMissing && typedAge(piece.id) === undefined ? "Type an age as a number." : undefined}
                bind:value={() => ages[piece.id] ?? "", (age) => (ages[piece.id] = age)}
              />
            {/each}
          </div>
        {/if}
        {#if explicit && messages}
          <Switch
            look="box"
            label="Anyone who appears only in the messages is an adult too"
            bind:checked={adults}
          />
        {/if}
      </div>
    {/if}
  {:else if step === "look" && packed && shared}
    <div class="form">
      <p tabindex="-1" bind:this={top}>
        Read it over. Everything here goes into the copy, and nothing else does.
        {#if story}<code>{"{{user}}"}</code> becomes the name of whoever opens it.{/if}
      </p>
      {#if places.length}
        <Notice look="warning" title="Your name may still be in it">
          <p>
            InnKeeper looks for the name and its parts, not for nicknames. Go back to change a text,
            or share it as it is.
          </p>
          <ul>
            {#each places as { where, text }}
              <li><strong><Shown text={where} /></strong> <Shown {text} /></li>
            {/each}
          </ul>
        </Notice>
      {:else if story && messages && withoutName && !shared.my_names.length}
        <Notice look="warning">
          InnKeeper does not know a name of yours in this story, so it took none out.
        </Notice>
      {/if}
      {#if leftOut.length}
        <Notice title="These notes of yours stay behind">
          <ul>{#each leftOut as one}<li><Shown text={one} /></li>{/each}</ul>
        </Notice>
      {/if}
      <Drafted {data} {unread} onread={read} />
      <Contents share={packed.share} src={(number) => pictures?.get(number)} />
      <Notice title="Before you make the link">
        <ul>
          <li>Whoever uses the link first gets the copy. They can pass on what they got.</li>
          <li>It ends after 7 days. You can stop it until somebody opens it.</li>
          <li>
            If they report it, whoever runs this server can read this one copy. They can do that for
            90 days.
          </li>
        </ul>
      </Notice>
    </div>
  {:else if made}
    <div class="form">
      <div bind:this={field}>
        <TextField
          label="The link"
          hint="InnKeeper does not show it again. If you lose it, stop it and make another."
          readonly
          value={link}
          onfocus={(event) => event.currentTarget.select()}
        />
      </div>
      <p>
        Send it only to the person it is for, in a way you trust. It opens once and works until
        {dayText(made.last_day)}. You find it in your collection, under “Private links”.
      </p>
      <p class="unseen" role="status">{copied ? "Copied" : ""}</p>
    </div>
  {/if}
  {#if problem}<div class="problem"><Notice look="problem">{problem}</Notice></div>{/if}

  {#snippet actions()}
    {#if step === "choose"}
      <Button onclick={close}>Cancel</Button>
      <Button look="main" {busy} disabled={!all} onclick={lookOver}>See what they get</Button>
    {:else if step === "look"}
      <Button disabled={busy} onclick={() => ((step = "choose"), (problem = ""))}>Back</Button>
      <Button look="main" {busy} disabled={unread.length > 0} onclick={send}>Make the link</Button>
    {:else}
      <Button icon={copied ? "done" : "copy"} onclick={copy}>{copied ? "Copied" : "Copy the link"}</Button>
      <Button look="main" onclick={close}>Done</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .form,
  .along,
  .ages {
    display: grid;
    gap: 20px;
  }
  .along,
  .ages {
    gap: 12px;
  }
  .form > * {
    min-width: 0;
  }
  h3 {
    margin: 0;
    font: 600 15px/1.4 var(--ui);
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
    gap: 4px;
    margin: 4px 0 0;
    padding-left: 18px;
    overflow-wrap: anywhere;
  }
  .problem {
    margin-top: 16px;
  }
</style>
