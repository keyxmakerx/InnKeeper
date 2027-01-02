<script lang="ts">
  import type { Scene } from "../../../protocol/Scene";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import type { Accent } from "../../../ui/theme";
  import { address } from "../../shell/address";
  import { screens } from "../../shell/screens";
  import { readable } from "../filled-in";
  import { whenMade, withCapital } from "../made";
  import Shown from "../Shown.svelte";
  import StoryText from "../StoryText.svelte";

  type Props = {
    scene: Scene;
    src?: string;
    cast: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    /** The window that asks stands by itself, because the scene goes while it is open. */
    ondelete: () => void;
    onclose: () => void;
  };
  let { scene, src, cast, ondelete, onclose }: Props = $props();

  const made = $derived(whenMade(scene.made));

  // Closed before it goes away, so that focus returns to where it was.
  let open = $state(true);
</script>

<Dialog bind:open wide title={scene.name} {onclose}>
  {#if src}<img {src} alt="" />{/if}
  <p><Shown text={readable(scene.summary) || "Nothing says what it is in one line."} /></p>
  {#if scene.creator}<p class="note">Made by <Shown text={scene.creator} /></p>{/if}
  {#if made}<p class="note">{withCapital(made)}</p>{/if}
  {#if cast.length}
    <ul aria-label="Who is in it">
      {#each cast as { id, ...one } (id)}
        <li><Portrait {...one} accent={one.accent ?? "gray"} size="small" /><Shown text={one.name} /></li>
      {/each}
    </ul>
  {:else}
    <p class="note">Nobody is in it yet.</p>
  {/if}
  <StoryText
    story={scene}
    say={(text, speaker) => readable(text, cast.find(({ id }) => id === speaker)?.name)}
  />
  {#snippet actions()}
    <Button icon="remove" onclick={ondelete}>Delete</Button>
    {#if screens.change}<Button icon="edit" href={address.change(scene.id)}>Change</Button>{/if}
    <Button look={screens.begin ? "plain" : "main"} onclick={() => (open = false)}>Done</Button>
    {#if screens.begin}<Button look="main" href={address.begin(scene.id)}>Begin a story</Button>{/if}
  {/snippet}
</Dialog>

<style>
  img {
    width: 100%;
    max-height: 260px;
    margin-bottom: 14px;
    border-radius: var(--r);
    object-fit: cover;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 22px;
    margin: 14px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
</style>
