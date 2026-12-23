<script lang="ts">
  import Button from "./Button.svelte";
  import Dialog from "./Dialog.svelte";
  import Differing from "./Differing.svelte";
  import KnownBy from "./KnownBy.svelte";
  import { type MemoryChange, memoryKinds, memoryLine, type MemoryView } from "./memory";
  import Notice from "./Notice.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";
  import TextArea from "./TextArea.svelte";
  import TextField from "./TextField.svelte";
  import type { Accent } from "./theme";

  type Props = {
    memory: MemoryView;
    people: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    /** `edit` comes with every key: save once they pause. */
    onchange: (change: MemoryChange) => void;
    open?: boolean;
    /** Leaves out the small faces, while the page shows what one person knows. */
    faceless?: boolean;
  };

  let { memory, people, onchange, open = $bindable(false), faceless = false }: Props = $props();
  let asking = $state(false);
  let older = $state(false);
  let inside = $state<HTMLElement>();
  const versions = $derived(memory.versions ?? []);
  const claimed = $derived(people.filter(({ id }) => memory.claimed?.includes(id)));

  function tell(knows: string[]) {
    for (const { id } of people) if (knows.includes(id) !== memory.knows.includes(id)) onchange({ type: "tell", who: id, knows: knows.includes(id) });
  }
  /** The pressed button goes away with its question, so the keyboard needs a place to stand. */
  function settle(change: MemoryChange) {
    inside?.querySelector("textarea")?.focus();
    onchange(change);
  }
  function remove(hide: boolean) {
    asking = false;
    onchange({ type: "remove", hide });
  }
</script>

<!-- One memory: a line that unfolds into everything a person can do to it. -->
<Row title={memory.text || memory.title || "Nothing written yet"} line={memoryLine(memory)} icon={memory.pinned ? "pin" : memoryKinds[memory.kind].icon} bind:open>
  {#snippet end()}{#if !faceless}<KnownBy {people} knows={memory.knows} />{/if}{/snippet}
  <div class="inside" bind:this={inside}>
    {#if memory.unreadable}
      <Notice look="warning" title="No character is told this for now">
        What you changed about it cannot be read, and it may say who does not know it. It was left as it is, so nothing but deleting works here. If InnKeeper was just updated, loading this page again may help.
      </Notice>
      <p>{memory.text}</p>
      {@render sources()}
    {:else}
      {@render all()}
    {/if}
    <div><Button small icon="remove" onclick={() => (asking = true)}>Delete</Button></div>
  </div>
</Row>

{#snippet all()}
  {#each memory.held ?? [] as change (change.id)}
    <Notice title="A change waits for you">
      <Differing before={memory.text} now={change.text} />
      <span class="do">
        <Button small icon="done" onclick={() => settle({ type: "held", change: change.id, accept: true })}>Take it over</Button>
        <Button small onclick={() => settle({ type: "held", change: change.id, accept: false })}>Leave it as it was</Button>
      </span>
    </Notice>
  {/each}
  {#if memory.withheld || memory.doubtful}
    <Notice look="warning" title={memory.withheld ? "Nobody is told this for now" : "This may be out of date"}>
      A message it came from {memory.withheld ? "is hidden or deleted." : "was changed since."}
      <span class="do"><Button small icon="retry" onclick={() => settle({ type: "read-again" })}>Read it again</Button></span>
    </Notice>
  {/if}
  {#each claimed as { id, name } (id)}
    <Notice title="Does {name} know this?">
      {memory.there?.includes(id) ? `${name} was there, but it is not certain that they know it.` : `The AI says so, but ${name} was not there.`} {name} is not told until you say yes.
      <span class="do">
        <Button small onclick={() => settle({ type: "tell", who: id, knows: true })}>Yes, {name} knows</Button>
        <Button small onclick={() => settle({ type: "tell", who: id, knows: false })}>No</Button>
      </span>
    </Notice>
  {/each}

  <TextArea label="What is remembered" rows={2} bind:value={() => memory.text, (text) => onchange({ type: "edit", title: memory.title, text })} />
  <div class="title"><TextField label="In a word or two" hint="The AI reads this first." bind:value={() => memory.title, (title) => onchange({ type: "edit", title, text: memory.text })} /></div>
  {@render sources()}
  <KnownBy {people} knows={memory.knows} onchange={tell} />
  <Switch label="Always tell them" hint="Otherwise it comes up when it fits the moment." bind:checked={() => memory.pinned ?? false, (pinned) => onchange({ type: "pin", pinned })} />
  <Switch label="Leave it as it is" hint="The AI then asks you before it changes anything here." bind:checked={() => memory.locked ?? false, (locked) => onchange({ type: "lock", locked })} />

  {#if versions.length > 1 || versions[0]?.undone}
    <div>
      <button type="button" class="more" aria-expanded={older} onclick={() => (older = !older)}>{older ? "Hide how it changed" : `How it changed (${versions.length})`}</button>
      {#if older}
        <ol>
          {#each versions as version, at (version.id)}
            {@render step(version, versions[at - 1], at)}
          {/each}
        </ol>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet sources()}
  {#each memory.sources ?? [] as { message, words } (message)}
    <blockquote>{words}<button type="button" onclick={() => onchange({ type: "open", message })}>Where it happened</button></blockquote>
  {/each}
  {#if memory.from}<p class="from">It came from {memory.from} messages together.</p>{/if}
{/snippet}

{#snippet step(version: NonNullable<MemoryView["versions"]>[number], before: { text: string } | undefined, at: number)}
  <li class={{ undone: version.undone }}>
    <p>
      <small>{version.mine ? "Your words" : at ? "Changed by the AI" : "First noticed"}{version.undone ? ", undone" : ""}</small>
      {#if before && !version.adds}<Differing before={before.text} now={version.text} />{:else}{version.text}{/if}
    </p>
    <Button small icon={version.undone ? "retry" : "undo"} aria-label="{version.undone ? 'Bring back' : 'Undo'}: {version.text}" onclick={() => onchange({ type: "undo", version: version.id, undone: !version.undone })}>
      {version.undone ? "Bring back" : "Undo"}
    </Button>
  </li>
{/snippet}

<Dialog bind:open={asking} title="Delete this memory?">
  <p><b>{memory.text}</b></p>
  {#if memory.sources?.length}
    <p class="gap">{memory.sources.length > 1 ? "The messages it came from are" : "The message it came from is"} still in the story, so it can come up again. {memory.sources.length > 1 ? "Hide those messages" : "Hide that message"} too, and it does not come back from there.</p>
  {:else if memory.from}
    <p class="gap">It came from {memory.from} messages, which are still in the story, so it can come up again. You can hide them there one by one.</p>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (asking = false)}>Cancel</Button>
    {#if memory.sources?.length}
      <Button onclick={() => remove(false)}>Only the memory</Button>
      <Button look="main" onclick={() => remove(true)}>{memory.sources.length > 1 ? "Hide the messages too" : "Hide the message too"}</Button>
    {:else}
      <Button look="main" onclick={() => remove(false)}>Delete it</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .inside {
    display: grid;
    gap: 16px;
  }
  .title {
    max-width: 340px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }
  .gap {
    margin-top: 14px;
  }
  .from {
    color: var(--mut);
  }
  blockquote {
    padding-left: 14px;
    border-left: 3px solid var(--line);
    border-image: linear-gradient(#0000, var(--line) 16% 84%, #0000) 1;
    color: var(--mut);
    font-style: italic;
  }
  blockquote button,
  .more {
    display: block;
    min-height: 32px;
    color: var(--acc);
    font-size: 14px;
    font-style: normal;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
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
  li small {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
  li p {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  li > :global(:last-child) {
    flex: none;
  }
  .undone p {
    color: var(--mut);
  }
  @media (max-width: 640px) {
    blockquote button,
    .more {
      min-height: 44px;
    }
  }
</style>
