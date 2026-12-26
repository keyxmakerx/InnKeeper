<script lang="ts">
  import { untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import AgesField from "../../ui/AgesField.svelte";
  import Banner from "../../ui/Banner.svelte";
  import Button from "../../ui/Button.svelte";
  import Icon from "../../ui/Icon.svelte";
  import ModelTag from "../../ui/ModelTag.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import hall from "../../ui/scenes/hall.webp";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import Drafted from "../characters/Drafted.svelte";
  import { marked } from "../characters/drafted";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { ApiError } from "../data";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { VaultError } from "../vault";
  import { togetherApi } from "./api";
  import { bookmarks, type Bookmark, type PlayerBook } from "./book";
  import { ask, type Invite, readInvite, whyNot } from "./join";
  import { invited, putInviteAside } from "./link.svelte";
  import { ADMIN, isOldEnough, listed, LONGEST_NAME, why } from "./words";

  let { data, vault }: Inside = $props();

  const server = untrack(() => togetherApi(vault));
  const link = untrack(() => invited.link);
  let invite = $state.raw<Invite>();
  let personas = $state.raw<Piece[]>([]);
  let who = $state<string>();
  let name = $state("");
  let reads = $state(false);
  let grown = $state(false);
  let busy = $state(false);
  let problem = $state("");
  const chosen = $derived(personas.find((one) => one.id === who));
  const host = $derived(invite?.says.host || "The host");
  const services = $derived(invite?.says.services ?? []);
  const names = $derived(listed([...new Set(services.map((one) => one.name))]));
  /** The host gets this persona, so what the assistant wrote about them is read over first. */
  const unread = $derived(marked(chosen ? [{ collection: "persona", parent: null, content: chosen }] : []));
  const isAdult = $derived(!!chosen && isOldEnough(chosen));

  async function open() {
    if (!link) return;
    invite = await readInvite(server, link);
    await readPersonas();
    if (personas.length === 1) who = personas[0]!.id;
  }
  async function readPersonas() {
    const own = await data.list<Piece>("persona");
    personas = own.flatMap((one) => (one.state === "open" ? [one.content] : [])).sort((a, b) => a.name.localeCompare(b.name));
  }
  /** Why the link leads nowhere, in words of its own. */
  function whyBroken(error: unknown): string {
    if (error instanceof VaultError) {
      return "What it opens does not come from whoever made the link, so nothing of it is shown. Ask the host for a new one.";
    }
    if (error instanceof ApiError && error.code === "not_found") {
      return "Somebody has used it already, its 7 days are over, or the host has stopped it. Ask the host for a new one.";
    }
    return why(error);
  }

  async function add(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }
  function setAge(age: number | undefined) {
    personas = personas.map((one) => (one.id === who ? { ...one, age: age ?? null } : one));
  }

  async function join() {
    if (!invite || !chosen) return;
    busy = true;
    problem = "";
    const persona = $state.snapshot(chosen) as Piece;
    try {
      const refusal = await whyNot(data, invite, persona);
      if (refusal) {
        problem = refusal === "in it already" ? "You are in this story already." : `${persona.name} has to be 18 or older in this story.`;
        return;
      }
      // An age that was typed here is kept with the persona.
      if (invite.says.explicit) await data.save({ id: persona.id, collection: "persona", parent: null, content: persona });
      let book: Bookmark<PlayerBook> | undefined;
      try {
        book = await ask(data, server, vault, invite, name.trim(), persona);
      } catch (error) {
        if (!(error instanceof ApiError && error.code === "offline")) throw error;
        // It may have arrived all the same. The page for it finds out.
        const { story } = invite.opened;
        book = (await bookmarks(data)).find((one) => one.now.story === story) as Bookmark<PlayerBook> | undefined;
        if (!book) throw error;
      }
      putInviteAside();
      location.hash = address.joined(book.id);
    } catch (error) {
      problem = error instanceof ApiError && error.code === "not_found" ? whyBroken(error) : why(error);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet broken(text: string)}
  <h1>This invite does not open</h1>
  <Notice look="warning">{text}</Notice>
  <div class="row way-back"><Button look="main" onclick={putInviteAside}>Close</Button></div>
{/snippet}

<div class="page">
  {#if invited.broken || !link}
    {@render broken("A part of the link is missing. Copy the whole link and open it again.")}
  {:else}
    {#await open()}
      <h1>Invited to play</h1>
      <p role="status">Opening the invite…</p>
    {:then}
      {#if invite}
        <!-- The same scene for every story, so that it tells nothing about this one. -->
        <Banner kind="{host} invites you to play" title={invite.says.name || "A story"} src={hall} />
        <Panel
          title="Who do you play?"
          line="What is open about them, everybody sees. Their private parts only {host} can read."
          icon="person"
        >
          <PersonaPicker {personas} bind:value={who} onadd={add} />
          {#if invite.says.explicit && chosen}
            <div class="gap">
              <AgesField
                label="How old they are"
                people={[{ id: chosen.id, name: chosen.name, accent: chosen.accent ?? undefined, age: chosen.age ?? undefined }]}
                onchange={(_, age) => setAge(age)}
              />
            </div>
          {/if}
          <div class="gap">
            <TextField
              label="What the others call you"
              hint="Only in this story. Your sign-in name is not shown to them."
              autocomplete="off"
              maxlength={LONGEST_NAME}
              bind:value={name}
            />
          </div>
        </Panel>

        <Panel title="Before you ask to join" icon="shield">
          <ul>
            <li><Icon name="eye" size={19} /><span>{host} can read everything here, also the private parts of whom you play.</span></li>
            <li>
              <Icon name="key" size={19} />
              <span>
                What you write goes to the AI that {host} named:
                {#each services as one (one.id)}<ModelTag model={one.name} who="The story" />{" "}{one.local ? "(runs at home or on this server) " : ""}{/each}
                InnKeeper can’t check that. For another one everybody is asked again. After you leave, nobody asks you any more.
              </span>
            </li>
            <li>
              <Icon name="copy" size={19} />
              <span>
                Everyone here can keep a copy of what they can read, and use it with an AI of their own.
                Whoever joins later may be shown what you wrote.
              </span>
            </li>
            <li><Icon name="door" size={19} /><span>What is covered or secret is for the suspense. It is not a lock. If you go off alone, the others can still open what you write there.</span></li>
            <li>
              <Icon name={invite.says.explicit ? "warning" : "done"} size={19} />
              <span>
                {invite.says.explicit
                  ? `${host} says that some of it is sexual, and that everyone in it is 18 or older.`
                  : `${host} says that nothing in it is sexual.`}
              </span>
            </li>
            <li>
              <Icon name="leave" size={19} />
              <span>You can leave at any time, with one press. If {host} takes you out, you get no copy.</span>
            </li>
          </ul>
          <Notice>{ADMIN}</Notice>
          <Drafted {data} {unread} onread={readPersonas} />
          <div class="ticks">
            {#if services.length}
              <Switch look="box" label="{names} may read what I write here" bind:checked={reads} />
            {/if}
            {#if invite.says.explicit}
              <Switch look="box" label="I am 18 or older, and so is whom I play" bind:checked={grown} />
            {/if}
          </div>
          {#if problem}<Notice look="problem">{problem}</Notice>{/if}
          <div class="row">
            <Button
              look="main"
              {busy}
              disabled={!chosen || unread.length > 0 || !name.trim() || (services.length > 0 && !reads) || (invite.says.explicit && !(grown && isAdult))}
              onclick={join}
            >
              Ask to join
            </Button>
            <span class="way-back"><Button onclick={putInviteAside}>No, thank you</Button></span>
          </div>
        </Panel>
      {/if}
    {:catch error}
      {@render broken(whyBroken(error))}
    {/await}
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: 18px;
    max-width: 760px;
  }
  .gap {
    margin-top: 16px;
  }
  ul {
    display: grid;
    gap: 11px;
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    gap: 11px;
  }
  li > :global(svg) {
    flex: none;
    margin-top: 3px;
    color: var(--mut);
  }
  .ticks {
    display: grid;
    gap: 4px;
    margin: 14px 0 6px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
  }
</style>
