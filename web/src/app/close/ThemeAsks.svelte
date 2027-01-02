<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { answerTheme, asks } from "./asks.svelte";
  import { readClose } from "./close.svelte";

  type Props = {
    data: Data;
    story: string;
    /** Whether there is anything, once that is known. */
    has: boolean | undefined;
  };
  let { data, story, has = $bindable() }: Props = $props();

  const uid = $props.id();
  // The page makes a new one for another story.
  const id = untrack(() => asks.of(story)?.theme);
  let text = $state<string>();
  let failed = $state(false);
  untrack(() => readClose(data)).then(
    (menus) => {
      const themes = menus ? [...menus.nsfw.themes, ...menus.edge.themes] : [];
      // It may have been changed or deleted since.
      text = themes.find((one) => one.id === id && one.how === "ask_first")?.text;
      if (text === undefined) asks.done(story);
      has = text !== undefined;
    },
    () => (has = false),
  );

  async function answer(yes: boolean) {
    failed = false;
    try {
      await answerTheme(data, story, id!, yes);
      text = undefined;
      has = false;
    } catch {
      failed = true;
    }
  }
</script>

{#if text !== undefined}
  <section aria-labelledby="{uid}-title">
    <h2 id="{uid}-title">Would it fit now?</h2>
    <p class="small">From your themes, where you chose “Ask me first”. It stays out of this story until you say yes.</p>
    <p class="theme">{text}</p>
    <div class="do">
      <Button look="main" onclick={() => answer(true)}>Yes, in this story</Button>
      <Button onclick={() => answer(false)}>Not in this story</Button>
    </div>
    <p class="small">You can change it later under <a href={address.close(story)}>When it gets close</a>.</p>
    {#if failed}<Notice look="problem">That did not work. Nothing has changed. Try again in a moment.</Notice>{/if}
  </section>
{/if}

<style>
  section { display: grid; gap: 6px; }
  h2 { font: 700 21px/1.2 var(--head); }
  .theme { font-size: 18px; font-weight: 600; overflow-wrap: anywhere; }
  .small { color: var(--mut); font-size: 15px; line-height: 1.45; }
  .do { display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0; }
</style>
