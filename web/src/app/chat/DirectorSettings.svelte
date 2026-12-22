<script lang="ts">
  import type { SceneDirector } from "../../protocol/SceneDirector";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import type { Choice } from "../ai/mine.svelte";
  import { modelKey } from "./models";
  import type { Playing } from "./playing.svelte";

  type Props = { playing: Playing; deciders: readonly Choice[] };
  let { playing, deciders }: Props = $props();
  const { story, director } = $derived(playing);
  const now = $derived(story.saved?.director);
  const chosen = $derived(now?.model ? modelKey(now.model) : "");
  const options = $derived([
    { value: "", label: "None" },
    ...deciders.map(({ ref, name, service }) => ({
      value: modelKey(ref),
      label: `${name}, run by ${service}`,
    })),
    ...(chosen && !director.model ? [{ value: chosen, label: "A model that is no longer there" }] : []),
  ]);

  const change = (what: Partial<SceneDirector>) =>
    story.trySave([], (saved) => ({ ...saved, director: { ...saved.director, ...what } }));
</script>

{#if now}
  <div class="director">
    {#if deciders.length > 0 || chosen}
      <Select
        label="Scene director"
        hint="A small AI that writes nothing. In the pause before each reply it picks who speaks next. With no pause it has no time to."
        {options}
        bind:value={() => chosen,
        (key) => {
          const model = deciders.find(({ ref }) => modelKey(ref) === key)?.ref ?? null;
          if (model || !key) void change({ model });
        }}
      />
    {:else}
      <h3>Scene director</h3>
      <p>
        A small AI that writes nothing and picks who speaks next. There is none here yet. Whoever runs
        this InnKeeper can switch one on, or you can add one of your own with your AI services.
      </p>
    {/if}
    {#if director.asking}
      <Notice title="Not directing yet">
        <p>
          {director.asking.name}, run by {director.asking.service}, would read the newest messages of
          this story after each reply. You have not allowed that.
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
