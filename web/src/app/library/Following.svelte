<script lang="ts">
  import Fold from "../../ui/Fold.svelte";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import FollowButton from "./FollowButton.svelte";
  import type { Library } from "./library.svelte";

  let { library }: { library: Library } = $props();
</script>

<!-- Whom the user follows, and the way to stop. -->
{#if library.following.length}
  <Fold title="People you follow" count={library.following.length} level={2}>
    <ul class="people">
      {#each library.following as { id, name } (id)}
        <li>
          <a href={address.libraryCreator(id)}><Shown text={name} /></a>
          <FollowButton {library} creator={id} {name} />
        </li>
      {/each}
    </ul>
    <p>Only you can see whom you follow.</p>
  </Fold>
{/if}

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
  .people {
    max-width: 560px;
  }
  .people li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    min-height: 52px;
  }
  .people a {
    min-width: 0;
    padding: 10px 0;
    color: var(--ink);
    font-weight: 600;
  }
  p {
    margin-top: 6px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
