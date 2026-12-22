<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import UseElsewhere from "../library/UseElsewhere.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";

  type Props = {
    data: Data;
    story: string;
    /** The map that is looked at. */
    map: string;
    /** Something is on it. */
    has: boolean;
    onleave: () => void;
  };
  let { data, story, map, has, onleave }: Props = $props();
  let using = $state(false);
</script>

<!-- Between this map, the public library and one's other stories. Nothing is sent from here. -->
<section aria-labelledby="map-sharing">
  <h3 id="map-sharing">Beyond this story</h3>
  <div>
    {#if has}
      <Button small icon="copy" onclick={() => (using = true)}>Use it in another story</Button>
      <Button small icon="share" href={address.libraryPublishMap(story, map)} onclick={onleave}>
        Put it in the library
      </Button>
    {/if}
    <Button small icon="library" href={address.libraryMaps} onclick={onleave}>Find a map in the library</Button>
  </div>
</section>
{#if using}<UseElsewhere {data} {story} {map} onclose={() => (using = false)} />{/if}

<style>
  h3 {
    margin-bottom: 6px;
    font-size: 19px;
  }
  div {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
