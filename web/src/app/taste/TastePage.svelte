<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { TasteKind } from "../../engine/types/TasteKind";
  import type { Piece } from "../../protocol/Piece";
  import type { ServiceRef } from "../../protocol/ServiceRef";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
    import Icon from "../../ui/Icon.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Row from "../../ui/Row.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { type Choice, Models } from "../ai/mine.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { allOffers, isHome, type Line, LONGEST_TEXT, MOST_LINES, offerOf, Taste, wordsOf } from "./taste.svelte";

  let { data }: Inside = $props();

  // svelte-ignore state_referenced_locally
  const taste = new Taste(data);
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  let personas = $state.raw<{ id: string; name: string }[]>([]);
  onMount(() => {
    void data.list<Piece>("persona").then(
      (found) =>
        (personas = found.flatMap((one) =>
          one.state === "open" ? [{ id: one.id, name: one.content.name || "Somebody without a name" }] : [],
        )),
      () => {}, // Then a line can only count for all.
    );
  });
  onDestroy(() => {
    taste.close();
    models.close();
  });

  const kinds: { kind: TasteKind; title: string; line: string; add: string }[] = [
    { kind: "enjoyed", title: "What you enjoy", line: "Now and then the narrator makes room for one of these.", add: "Add something you enjoy" },
    { kind: "tired_of", title: "What you are tired of", line: "Comes up less. For what must never happen, there are limits.", add: "Add something you are tired of" },
  ];

  const OWN = "own";
  let adding = $state<TasteKind>();
  let picked = $state("");
  let typed = $state("");
  const left = (kind: TasteKind) => allOffers().filter((one) => one.kind === kind && !taste.has(one.code));

  function begin(kind: TasteKind) {
    adding = kind;
    picked = left(kind)[0]?.code ?? OWN;
    typed = "";
  }
  function add() {
    if (!adding) return;
    if (picked === OWN) taste.add({ kind: adding, text: typed.trim() });
    else taste.add({ kind: adding, code: picked });
    adding = undefined;
  }

  const countsFor = ({ only, home }: Line) => {
    const who = only === null ? "In all your stories" : `Only as ${nameOf(only)}`;
    return home ? `${who}. Only for an AI on this computer` : who;
  };
  const nameOf = (id: string) => personas.find((one) => one.id === id)?.name ?? "somebody who is gone";
  const everybody = (line: Line) => [
    { value: "", label: "In all my stories" },
    ...personas.map(({ id, name }) => ({ value: id, label: `Only as ${name}` })),
    ...(line.only !== null && !personas.some(({ id }) => id === line.only)
      ? [{ value: line.only, label: `Only as ${nameOf(line.only)}` }]
      : []),
  ];

  /** Each service once, by the first of its models. */
  const services = $derived.by(() => {
    const found = new Map<string, Choice>();
    for (const one of models.choices) {
      const key = keyOf(one.ref.service);
      if (!found.has(key)) found.set(key, one);
    }
    return [...found.values()];
  });
  const keyOf = (service: ServiceRef) => JSON.stringify(service);
  const allowed = $derived(services.filter(({ ref }) => taste.mayGet(ref.service)));
  const waiting = $derived(taste.waiting && offerOf(taste.waiting.code));
  /** Those that would get what was noticed. */
  const getters = $derived(allowed.filter((one) => !taste.waiting?.home || isHome(one)));

  let clearing = $state(false);
  async function clear() {
    clearing = false;
    await taste.clear();
  }
</script>

{#if taste.ready}
  <div class="page">
    <a class="back" href={address.settings}><Icon name="back" size={18} />Settings</a>
    <header>
      <h1>Your taste</h1>
      <p class="lead">
        What you enjoy in a story, whoever you play. Saved so only you can open it: whoever runs this
        server can’t read it, and it is never part of anything you share.
      </p>
    </header>
    {#if taste.unsaved}
      <Notice look="problem">The last change could not be saved. It is gone when you leave.</Notice>
    {/if}

    {#if taste.waiting && waiting}
      <Panel icon="star" title="Is this you?" line="Noticed while you played. It does nothing until you say yes.">
        <p class="noticed">
          {waiting.kind === "enjoyed" ? "You seem to enjoy:" : "You seem to be tired of:"}
          <b>{waiting.words}</b>
        </p>
        <p class="small">
          {#if getters.length}
            With a yes, {getters.map(({ service }) => service).join(" and ")} can get this line.
          {:else}
            So far no AI may have your list. You choose further down who may.
          {/if}
          {#if taste.waiting.home}It was noticed by an AI on this computer, so it stays with those.{/if}
        </p>
        <div class="do">
          <Button look="main" onclick={() => taste.answer(true)}>That’s me</Button>
          <Button onclick={() => taste.answer(false)}>Not me</Button>
        </div>
      </Panel>
    {/if}

    {#each kinds as { kind, title, line, add: more } (kind)}
      {const mine = $derived(taste.lines.filter((one) => one.kind === kind && wordsOf(one) !== undefined))}
      <Panel icon={kind === "enjoyed" ? "heart" : "moon"} {title} {line}>
        {#if mine.length}
          <div>
            {#each mine as one (one.id)}
              <Row title={wordsOf(one)?.trim() || "A line without words"} line={countsFor(one)}>
                <div class="one">
                  {#if one.code === null}
                    <TextField
                      label="In your words"
                      autocomplete="off"
                      maxlength={LONGEST_TEXT}
                      value={one.text}
                      onchange={(event) => taste.edit(one.id, { text: event.currentTarget.value })}
                    />
                  {/if}
                  <Select
                    label="When it counts"
                    options={everybody(one)}
                    value={one.only ?? ""}
                    onchange={(event) => taste.edit(one.id, { only: event.currentTarget.value || null })}
                  />
                  <Switch
                    label="Only for an AI on this computer"
                    bind:checked={() => one.home, (home) => taste.edit(one.id, { home })}
                  />
                  {#if kind === "tired_of" && personas.length}
                    <p class="small">
                      Must it never happen? Make it a limit for
                      {#each personas as { id, name }, at (id)}{at ? ", " : ""}<a href={address.likes(id)}>{name}</a>{/each}.
                    </p>
                  {/if}
                  <div><Button small icon="remove" onclick={() => taste.remove(one.id)}>Delete this line</Button></div>
                </div>
              </Row>
            {/each}
          </div>
        {/if}
        {#if adding === kind}
          <div class="new">
            <Select
              label="What is it?"
              options={[
                ...left(kind).map(({ code, words }) => ({ value: code, label: words })),
                { value: OWN, label: "Something else, in my own words" },
              ]}
              bind:value={picked}
            />
            {#if picked === OWN}
              <TextField
                label="In your words"
                hint="A few words work best, such as “old machines that still work”."
                autocomplete="off"
                maxlength={LONGEST_TEXT}
                bind:value={typed}
              />
            {/if}
            <div class="do">
              <Button look="main" disabled={picked === OWN && !typed.trim()} onclick={add}>Add it</Button>
              <Button onclick={() => (adding = undefined)}>Not now</Button>
            </div>
          </div>
        {:else if taste.lines.length < MOST_LINES}
          <div><Button icon="add" onclick={() => begin(kind)}>{more}</Button></div>
        {/if}
      </Panel>
    {/each}

    <Panel icon="key" title="Which AI may get it" line="Only the one that writes for the narrator is ever sent a line, and one at a time.">
      {#if services.length}
        {#if taste.lines.length && !allowed.length}
          <Notice>No AI may get your lines yet, so they do nothing.</Notice>
        {/if}
        {#each services as { ref, service } (keyOf(ref.service))}
          <Switch
            label={service}
            bind:checked={() => taste.mayGet(ref.service), (may) => taste.allow(ref.service, may)}
          />
        {/each}
      {:else}
        <p class="small">There is no AI service here yet.</p>
        <div><Button icon="key" href={address.services}>AI services</Button></div>
      {/if}
    </Panel>

    <Panel icon="settings" title="How it works">
      <Switch
        label="Look for more while I play"
        hint="After about every twentieth message of yours, the AI that remembers your story is asked what you seem to enjoy. What it finds waits here, and nothing in the story tells you about it."
        bind:checked={() => taste.notices, (on) => taste.setNotices(on)}
      />
      <ul class="facts">
        <li>A character never knows it. The narrator is asked for one small thing and not told why.</li>
        <li>It works in stories with a narrator beside the characters. Each story can switch it off.</li>
        <li>Not in stories with several players, and not with anybody under 18 in them.</li>
        <li>It has nothing to do with your secret wishes, and nothing of them shows up here.</li>
        <li>A line stays when the story it was noticed in is deleted.</li>
      </ul>
      {#if !taste.isEmpty}
        <div><Button icon="remove" onclick={() => (clearing = true)}>Delete all of it</Button></div>
      {/if}
    </Panel>
  </div>

  <Dialog bind:open={clearing} title="Delete your taste?">
    <p>All lines go, with what you said “Not me” to and which AI may get them. This can’t be undone.</p>
    {#snippet actions()}
      <Button look="danger" onclick={clear}>Delete all of it</Button>
      <Button look="main" onclick={() => (clearing = false)}>Keep it</Button>
    {/snippet}
  </Dialog>
{:else}
  <p class="unseen" role="status">Opening it…</p>
{/if}

<style>
  .page { display: grid; gap: 22px; max-width: 760px; }
  .back { display: inline-flex; align-items: center; justify-self: start; gap: 6px; min-height: 44px; margin-bottom: -14px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
  .noticed b { display: block; font: 700 21px/1.3 var(--head); }
  .small, .facts { color: var(--mut); font-size: 15px; line-height: 1.45; }
  .facts { display: grid; gap: 6px; margin: 4px 0 0; padding-left: 18px; }
  .one, .new { display: grid; gap: 14px; }
  .new { padding: 16px; border-radius: var(--r-big); background: var(--soft); }
  .do { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
