<script lang="ts">
  import type { SceneDirector } from "../../protocol/SceneDirector";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { type Choice, permits } from "../ai/mine.svelte";
  import { modelKey } from "./models";
  import type { Playing } from "./playing.svelte";

  type Props = {
    playing: Playing;
    /** The small models made for this. */
    deciders: readonly Choice[];
    /** The models that write. Any of them can direct too. */
    writers: readonly Choice[];
  };
  let { playing, deciders, writers }: Props = $props();
  const all = $derived([...deciders, ...writers]);
  const { story, director } = $derived(playing);
  const now = $derived(story.saved?.director);
  const chosen = $derived(now?.model ? modelKey(now.model) : "");
  const options = $derived([
    { value: "", label: "None" },
    ...all.map((model) => ({
      value: modelKey(model.ref),
      label: `${model.name}, run by ${model.service}${deciders.includes(model) ? ", made for this" : ""}${permits(model)}`,
    })),
    ...(chosen && !director.model ? [{ value: chosen, label: "A model that is no longer there" }] : []),
  ]);

  const change = (what: Partial<SceneDirector>) =>
    story.trySave([], (saved) => ({ ...saved, director: { ...saved.director, ...what } }));
</script>

{#if now}
  <div class="director">
    {#if all.length > 0 || chosen}
      <Select
        label="Scene director"
        hint="A quick AI that writes none of the story. In the pause before each reply it picks who speaks next, and if you name nobody, who answers you. With no pause it has no time to."
        {options}
        bind:value={() => chosen,
        (key) => {
          const model = all.find(({ ref }) => modelKey(ref) === key)?.ref ?? null;
          if (model || !key) void change({ model });
        }}
      />
    {:else}
      <h3>Scene director</h3>
      <p>
        A quick AI that writes none of the story and picks who speaks next. It can be any AI model, and
        there is none here yet. Add one of your own with your AI services.
      </p>
    {/if}
    {#if director.writes}
      <p>
        {director.model?.name} also writes, so each reply and most of your messages cost one small
        request more: about 400 to 1,000 tokens, and a line or two of answer. A small, quick model that
        does not think first suits this best.
      </p>
    {/if}
    {#if director.asking}
      <Notice title="Not directing yet">
        <p>
          {director.asking.name}, run by {director.asking.service}, would read the newest messages of
          this story after each reply and after your own messages. You have not allowed that.
        </p>
        <Button onclick={() => story.allow(director.asking!.ref)}>Allow for this story</Button>
      </Notice>
    {/if}
    {#if now.model}
      <Switch
        label="It may nudge a reply"
        hint="Such as “slow down” or “raise the tension”, never twice in a row."
        bind:checked={() => now.nudges, (nudges) => void change({ nudges })}
      />
      <Switch
        label="It marks what is worth remembering"
        bind:checked={() => now.marks, (marks) => void change({ marks })}
      />
      {#if director.problem}
        <Notice look="warning" title="It did not answer the last time">
          {director.problem} The story goes on without it.
        </Notice>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .director {
    display: grid;
    gap: 14px;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
</style>
