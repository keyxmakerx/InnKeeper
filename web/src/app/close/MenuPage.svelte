<script lang="ts">
  import { onDestroy } from "svelte";
  import { estimateTokens } from "../../engine";
  import type { CloseChoices } from "../../protocol/CloseChoices";
  import type { CloseMenu } from "../../protocol/CloseMenu";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Row from "../../ui/Row.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { NAME } from "../assistant/name";
  import { askKeeper } from "../assistant/opener.svelte";
  import { LONGEST_LEVEL, OwnLevels } from "../levels/levels.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import Ask from "./Ask.svelte";
  import { choicesAt, type ClosingLevel, inWords, levelName, questions, type Question } from "./choices";
  import { CLOSE_LIMITS, OwnClose } from "./close.svelte";
  import DoesNotOpen from "./DoesNotOpen.svelte";
  import Fields from "./Fields.svelte";
  import Themes from "./Themes.svelte";

  let { data, level }: Inside & { level: ClosingLevel } = $props();

  // svelte-ignore state_referenced_locally
  const own = new OwnClose(data);
  // svelte-ignore state_referenced_locally
  const levels = new OwnLevels(data);
  onDestroy(() => {
    own.close();
    levels.close();
  });
  // It is saved after a moment, and at once when this page goes.
  askBeforeLeaving(() => own.isWaiting || levels.isWaiting, true);

  let people = $state.raw<{ id: string; name: string }[]>([]);
  // svelte-ignore state_referenced_locally
  void data.list("character").then(
    (all) =>
      (people = all
        .flatMap(({ id, ...one }) => {
          const { name, age } = (one.state === "open" ? one.content : {}) as { name?: string; age?: number | null };
          // Nobody under 18 has anything to do with this page.
          return name !== undefined && !(typeof age === "number" && age < 18) ? [{ id, name }] : [];
        })
        .sort((one, two) => one.name.localeCompare(two.name))),
    () => {},
  );

  const name = $derived(levelName[level]);
  const menu = $derived(own.menus[level]);
  const nsfw = $derived(choicesAt(own.menus, "nsfw"));
  const change = (part: (menu: CloseMenu) => Partial<CloseMenu>) => {
    // It is made again when it is saved, and then another page may be open.
    const at = level;
    own.change((menus) => ({ ...menus, [at]: { ...menus[at], ...part(menus[at]) } }));
  };
  const choose = (part: Partial<CloseChoices>) => change(({ choices }) => ({ choices: { ...choices, ...part } }));
  const more = $derived(levels.notes[level]);
  const cost = $derived(more.trim() && ` About ${estimateTokens(more)} tokens with each reply.`);
  const count = (fields: number) => (fields === 1 ? "1 field" : `${fields} fields`);
</script>

{#snippet ask(which: Question)}
  <Ask {which} value={menu.choices[which]} onchange={choose} />
{/snippet}

{#if own.ready && levels.ready}
  <div class="page">
    <WayBack label="Settings" href={address.settings} />
    <header>
      <h1>{name}</h1>
      <p class="lead">
        {#if level === "nsfw"}
          How it goes when people get close, in all your NSFW stories. Any story can have its own.
        {:else}
          For your Edge stories. Everything in your NSFW menu counts here too, and this comes on top.
        {/if}
      </p>
      {#if !own.problem}
        <div class="keeper">
          <Button icon="quill" onclick={() => askKeeper({ words: `Work on my ${name} menu with me. ` })}>Work on it with {NAME}</Button>
        </div>
      {/if}
    </header>
    {#if own.unsaved || levels.unsaved}
      <Notice look="problem">The last change could not be saved. It is gone when you leave.</Notice>
    {/if}

    {#if own.problem}
      <DoesNotOpen {data} problem={own.problem} />
    {:else if level === "nsfw"}
      <Panel title="The basics">
        <div class="asks">
          {@render ask("first_move")}
          {@render ask("pace")}
          {@render ask("detail")}
          {@render ask("afterwards")}
        </div>
      </Panel>
      <Panel title="Your way out" line="“Stop” beats everything on this page, and so does a gentle “let’s slow down”.">
        <TextField
          label="A word of your own that ends it too"
          hint="In any language, in the story or beside it. Pick one that never comes up otherwise."
          maxlength={CLOSE_LIMITS.word}
          bind:value={() => own.menus.word, (word) => own.change((menus) => ({ ...menus, word }))}
        />
        {#if own.hasLocked && !own.menus.word.trim()}
          <Notice look="warning">If you had a word here before you started fresh, it doesn’t work now. Set it again.</Notice>
        {/if}
      </Panel>
    {:else}
      <Themes themes={menu.themes} onchange={(how) => change(({ themes }) => ({ themes: how(themes) }))} />
      <Panel title="How it goes">
        <div class="asks">
          {@render ask("leads")}
          <Switch
            label="They check on me now and then"
            hint="A look or a short question, inside the story."
            bind:checked={() => menu.choices.checks_in === true, (checks_in) => choose({ checks_in })}
          />
        </div>
      </Panel>
      <Panel title="From your NSFW menu" line="Change one only if Edge should differ.">
        <div>
          {#each ["first_move", "pace", "detail", "afterwards"] as const as which (which)}
            <Row
              title={questions[which].short}
              line={menu.choices[which] === null ? inWords(which, nsfw[which]) : `${inWords(which, menu.choices[which])}, only for Edge`}
            >
              <Ask
                {which}
                titled={false}
                value={menu.choices[which]}
                above={{ name: "NSFW", value: nsfw[which] }}
                onchange={choose}
              />
            </Row>
          {/each}
          <Row title="The word that ends it" line={own.menus.word.trim() || "None yet, only “stop”"} href={address.nsfw} />
          <Row title="Your own fields" line="{count(own.menus.nsfw.fields.length)} from NSFW" href={address.nsfw} />
        </div>
      </Panel>
    {/if}
    {#if !own.problem}
      <Fields
        fields={menu.fields}
        {people}
        line={level === "nsfw"
          ? `As many as ${CLOSE_LIMITS.fields}. Only those that fit the moment are sent, four at most.`
          : "Only for Edge. They take turns with those from your NSFW menu."}
        onchange={(how) => change(({ fields }) => ({ fields: how(fields) }))}
      />
    {/if}

    <Panel title="Anything else" line="In your own words, for all your {name} stories.">
      <TextArea
        label="In all your {name} stories"
        hint="Every AI that writes in them reads this, also while nothing is close.{cost}"
        maxlength={LONGEST_LEVEL}
        onchange={() => void levels.flush()}
        bind:value={() => more, (text) => levels.write(level, text)}
      />
    </Panel>

    <Panel title="Good to know">
      <ul>
        <li>All but “Anything else” is sent only around a close scene, so ordinary talk costs nothing more.</li>
        <li>What you set takes turns, so not all of it shows in every reply.</li>
        <li>A first move takes its time: it comes after some quiet messages alone together, and once. After that it waits until you come closer yourself.</li>
        <li>After a “stop”, a gentle no or your own word, nobody begins again in that scene.</li>
        <li>Everybody in the story needs a stated age of 18 or over, whoever you play too. Otherwise none of this counts.</li>
        <li>Your limits come first. They stay under “Likes and limits” of whoever you play.</li>
        <li>It notices that a scene is close by English words. In other languages it may miss it.</li>
        <li>Not in stories where others play or have played. It never goes along when you share or publish something, and whoever runs this server can’t read it.</li>
      </ul>
    </Panel>
  </div>
{:else}
  <p class="unseen" role="status">Opening it…</p>
{/if}

<style>
  .page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 22px; max-width: 760px; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
  .keeper { margin-top: 12px; }
  .asks { display: grid; gap: 20px; }
  ul { display: grid; gap: 6px; margin: 4px 0 0; padding-left: 18px; color: var(--mut); font-size: 15px; line-height: 1.45; }
</style>
