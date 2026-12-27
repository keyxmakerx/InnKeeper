<script lang="ts">
  import Notice from "../../ui/Notice.svelte";
  import Shown from "./Shown.svelte";
  import { type Closed, whichAreClosed } from "./removing";

  /** Stories that could not keep a copy of what is about to be deleted. */
  let { stories, name }: { stories: readonly Closed[]; name: string } = $props();
  const one = $derived(stories.length === 1);
</script>

<Notice look="problem" title="Nothing is deleted yet">
  <p><Shown text={whichAreClosed(stories)} /></p>
  <p>
    So nobody can tell whether {one ? "it uses" : "they use"} <Shown text={name} />, and {one ? "it" : "they"} cannot
    keep a copy. If you delete it all the same, {one ? "that story loses" : "those stories lose"} <Shown text={name} /> for good.
  </p>
  <p>Loading this page again, or opening {one ? "the story" : "them"} on another device, may help.</p>
</Notice>
