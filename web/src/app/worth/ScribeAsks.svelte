<script lang="ts">
  import { onDestroy } from "svelte";
  import Notice from "../../ui/Notice.svelte";
  import NotSure from "../../ui/NotSure.svelte";
  import type { Models } from "../ai/mine.svelte";
  import { StoryPage } from "../characters/story/page.svelte";
  import { waitingIn } from "../characters/story/scribe";
  import type { Data } from "../data";
  import { describe } from "../together/services";

  type Props = {
    data: Data;
    story: string;
    models: Models;
    /** Whether there is anything, once that is known. */
    has: boolean | undefined;
  };
  let { data, story: id, models, has = $bindable() }: Props = $props();

  // The page makes a new one for another story.
  // svelte-ignore state_referenced_locally
  const page = new StoryPage(data, id, (service) => describe(models, service));
  let opened = $state(false);
  void page.open().finally(() => (opened = true));
  onDestroy(() => page.close());

  const asked = $derived(
    page.story?.elsewhere.length === 0
      ? waitingIn(page, (one) => page.piece(one)?.name ?? page.kinds.find((kind) => kind.id === one)?.name)
      : [],
  );
  $effect(() => {
    // Once it has asked, it says itself when nothing is left.
    if (opened) has ||= asked.length > 0;
  });
  let unanswered = $state(false);
  async function answer(changes: string[], yes: boolean) {
    unanswered = false;
    try {
      for (const change of changes) await page.answer(change, yes);
    } catch {
      unanswered = true;
    }
  }
</script>

<NotSure
  open
  items={asked}
  onanswer={(change, yes) => answer([change], yes)}
  onleave={() => answer(asked.map((one) => one.id), false)}
/>
{#if unanswered}<Notice look="problem">That did not work. Nothing has changed. Try again in a moment.</Notice>{/if}
