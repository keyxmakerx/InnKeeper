<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Notice from "../../ui/Notice.svelte";
  import NotSure from "../../ui/NotSure.svelte";
  import { showPicture } from "../../ui/picture";
  import type { Models } from "../ai/mine.svelte";
  import { Pictures } from "../chat/pictures.svelte";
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
    /** Whether others are in it, once that is known. */
    isShared: boolean | undefined;
  };
  let { data, story: id, models, has = $bindable(), isShared = $bindable() }: Props = $props();

  // The page makes a new one for another story.
  // svelte-ignore state_referenced_locally
  const page = new StoryPage(data, id, (service) => describe(models, service));
  let opened = $state(false);
  void page.open().finally(() => (opened = true));
  const pictures = untrack(() => new Pictures(data));
  onDestroy(() => {
    page.close();
    pictures.close();
    void showPicture(undefined);
  });

  // The page belongs to the story, so it keeps the colours of its picture.
  $effect(() => pictures.want([page.story?.picture]));
  $effect(() => void showPicture(pictures.src(page.story?.picture), page.story?.colours));

  const asked = $derived(
    page.story?.elsewhere.length === 0
      ? waitingIn(page, (one) => page.piece(one)?.name ?? page.kinds.find((kind) => kind.id === one)?.name)
          // Somebody comes here from the middle of the story.
          .map((one) => ({ ...one, isSurprise: page.isSurprise(one.id) }))
      : [],
  );
  $effect(() => {
    if (!opened) return;
    isShared = page.isShared;
    // Once it has asked, it says itself when nothing is left.
    has ||= asked.length > 0;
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
