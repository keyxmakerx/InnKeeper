<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { Models } from "../ai/mine.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import {
    calledIn,
    ChatFileError,
    type FileFault,
    type FoundChat,
    type Named,
    playedByBoth,
    readChatFile,
    storyOf,
    type Who,
  } from "./chat";

  let { data }: Inside = $props();
  const models = untrack(() => new Models(data));
  onDestroy(() => models.close());

  const faults: Record<FileFault, string> = {
    too_big: "The file is bigger than 50 MB.",
    not_a_chat: "There is no chat in this file. A chat from SillyTavern ends in .jsonl.",
    too_many_messages: "It holds more than 100,000 messages and versions.",
    too_many_people: "More than 100 people speak in it.",
    unreadable: "Your browser could not read the file.",
  };

  type Own = Extract<Who, { as: "own" }>;
  let own = $state.raw<readonly Own[]>([]);
  let found = $state.raw<FoundChat>();
  let picked = $state<Record<string, string>>({});
  let name = $state("");
  let note = $state(false);
  let busy = $state(false);
  let problem = $state<string>();
  let chooser: HTMLInputElement;

  async function chosen() {
    const file = chooser.files?.[0];
    chooser.value = "";
    if (!file) return;
    [busy, problem, found] = [true, undefined, undefined];
    try {
      own = await people();
      const read = await readChatFile(file);
      picked = Object.fromEntries(read.people.map((one) => [one.key, guess(one)]));
      const cast = read.people.filter(({ mine }) => !mine).map(calledIn);
      name = (cast.length > 0 ? cast.slice(0, 3).join(", ") : "A chat I brought in").slice(0, 200);
      note = false;
      found = read;
    } catch (error) {
      if (data.problem === "closed") return;
      if (!(error instanceof ChatFileError)) throw error;
      problem = faults[error.fault];
    } finally {
      busy = false;
    }
  }

  async function people(): Promise<Own[]> {
    const lists = (["persona", "character"] as const).map(async (kind) =>
      (await data.list<Piece>(kind)).flatMap((item): Own[] =>
        item.state === "open" ? [{ as: "own", kind, piece: item.content }] : [],
      ),
    );
    return (await Promise.all(lists))
      .flat()
      .sort((a, b) => a.piece.name.localeCompare(b.piece.name));
  }

  const wanted = (mine: boolean) => (mine ? "persona" : "character");
  /** Somebody of the same name, if there is only one. */
  function guess({ name, mine }: Named): string {
    const same = own.filter(
      ({ piece, kind }) => kind === wanted(mine) && piece.name.toLowerCase() === name.toLowerCase(),
    );
    if (same.length === 1) return same[0]!.piece.id;
    return !mine && name.toLowerCase() === "narrator" ? "narrator" : "new";
  }
  const optionsFor = (one: Named) => [
    { value: "new", label: `Somebody new, called ${calledIn(one)}` },
    ...(one.mine ? [] : [{ value: "narrator", label: "The narrator" }]),
    ...[wanted(one.mine), wanted(!one.mine)].flatMap((kind) =>
      own
        .filter((its) => its.kind === kind)
        .map(({ piece }) => ({
          value: piece.id,
          label: kind === "persona" ? `${piece.name} (you play)` : piece.name,
        })),
    ),
  ];
  const who = $derived(
    new Map(
      Object.entries(picked).map(([key, value]): [string, Who] => [
        key,
        value === "new" || value === "narrator"
          ? { as: value }
          : (own.find(({ piece }) => piece.id === value) ?? { as: "new" }),
      ]),
    ),
  );
  const both = $derived(found && playedByBoth(found, who));

  const many = (count: number, one: string, more: string) =>
    `${count.toLocaleString()} ${count === 1 ? one : more}`;
  const facts = $derived.by(() => {
    if (!found) return [];
    const { lines, versions, hidden, cut, unreadable } = found;
    return [
      many(lines.length, "message", "messages"),
      versions && `${many(versions, "other version", "other versions")} of replies`,
      hidden && `${many(hidden, "message", "messages")} hidden from the AI, which stay hidden`,
      cut && `${many(cut, "text", "texts")} too long to keep whole. Only the first 100,000 characters come along`,
      unreadable && `${many(unreadable, "line", "lines")} that could not be read and are left out`,
    ].filter((fact) => typeof fact === "string");
  });

  async function make() {
    if (!found) return;
    // Whoever leaves meanwhile takes these from the page.
    const [file, wishes] = [found, { name, who, note }];
    [busy, problem] = [true, undefined];
    try {
      const director = await models.directorForNew();
      // The button shows that it is busy before the page is.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const { id, drafts } = storyOf(file, { ...wishes, now: Date.now(), director });
      await data.saveAll(drafts);
      location.hash = address.play(id);
    } catch {
      if (data.problem !== "closed") problem = "Your browser did not let InnKeeper keep it. Nothing was saved.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <header>
    <WayBack label="Settings" href={address.settings} />
    <h1>Bring in a chat</h1>
  </header>
  <p>
    A chat that you saved in SillyTavern becomes a story here, and you play on where it ended.
    Nothing is sent to an AI for it.
  </p>
  <div>
    <Button look={found ? "plain" : "main"} icon="scroll" busy={busy && !found} onclick={() => chooser.click()}>
      {found ? "Take another file" : "Choose the file"}
    </Button>
    <input bind:this={chooser} type="file" hidden accept=".jsonl" aria-label="Chat file" onchange={chosen} />
  </div>
  {#if !found}
    <p class="mut">
      In SillyTavern, open the chat, then “Manage chat files” in the menu at the bottom left, and
      export it as JSONL.
    </p>
  {/if}

  {#if found}
    <section aria-labelledby="inside">
      <h2 id="inside">What is in it</h2>
      <ul>
        {#each facts as fact (fact)}<li>{fact}</li>{/each}
      </ul>
    </section>

    <section aria-labelledby="who">
      <h2 id="who">Who is who</h2>
      <p>Pick one of yours, or somebody new who has only a name so far.</p>
      <div class="who">
        {#each found.people as one (one.key)}
          <Select
            label={one.mine ? `${calledIn(one)}, whom you played` : calledIn(one)}
            hint={one.messages ? many(one.messages, "message", "messages") : "Whom you play from here on"}
            options={optionsFor(one)}
            bind:value={picked[one.key]}
          />
        {/each}
      </div>
      {#if both}
        <Notice look="warning">
          You cannot play {both.name} and let the AI play them too. Pick somebody else for one of the
          two.
        </Notice>
      {/if}
    </section>

    {#if found.note}
      <section aria-labelledby="note">
        <h2 id="note">Your note to the AI</h2>
        <blockquote>{found.note.text}</blockquote>
        <Switch
          look="box"
          label="Take the note along"
          hint="The AI is told it with every reply. You can change it in the story's settings."
          bind:checked={note}
        />
      </section>
    {/if}

    <TextField
      label="Name of the story"
      bind:value={name}
      maxlength={200}
      autocomplete="off"
      error={name.trim() ? undefined : "A story needs a name."}
    />
    <p class="mut">
      The file does not say who was there for which message, so everyone in the story knows all of
      it. What the characters remember and wear is kept from here on.
    </p>
  {/if}
  {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  {#if found}
    <div>
      <Button look="main" {busy} disabled={!name.trim() || both !== undefined} onclick={make}>Make it a story</Button>
    </div>
  {/if}
</div>

<style>
  .page,
  section {
    display: grid;
    gap: 14px;
  }
  .page {
    gap: 26px;
    max-width: 680px;
  }
  p,
  ul {
    max-width: 62ch;
    margin: 0;
  }
  ul {
    padding-left: 20px;
  }
  .mut {
    color: var(--mut);
  }
  .who {
    display: grid;
    gap: 16px;
  }
  blockquote {
    max-height: 200px;
    margin: 0;
    padding-left: 14px;
    overflow: auto;
    border-left: 2px solid var(--line);
    border-image: var(--rule-down) 1;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
