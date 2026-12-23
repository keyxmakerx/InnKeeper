<script lang="ts">
  import type { Scene } from "../../../protocol/Scene";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import type { Accent } from "../../../ui/theme";
  import type { Data } from "../../data";
  import { address } from "../../shell/address";
  import { screens } from "../../shell/screens";
  import { readable } from "../filled-in";
  import Shown from "../Shown.svelte";
  import StoryText from "../StoryText.svelte";

  type Props = {
    data: Data;
    scene: Scene;
    src?: string;
    cast: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    onclose: () => void;
  };
  let { data, scene, src, cast, onclose }: Props = $props();

  // Closed before it goes away, so that focus returns to where it was.
  let open = $state(true);
  let deleting = $state(false);
  let busy = $state(false);
  let failed = $state(false);

  async function remove() {
    busy = true;
    failed = false;
    try {
      await data.remove(scene.id);
      open = false;
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open wide title={deleting ? `Delete ${scene.name}?` : scene.name} {onclose}>
  {#if deleting}
    <p>
      Stories that began here stay as they are, and so does everyone in it. You cannot begin another
      story from it. This cannot be undone.
    </p>
    {#if failed}<Notice look="problem">It could not be deleted. Try again.</Notice>{/if}
  {:else}
    {#if src}<img {src} alt="" />{/if}
    <p><Shown text={readable(scene.summary) || "Nothing says what it is in one line."} /></p>
    {#if scene.creator}<p class="note">Made by <Shown text={scene.creator} /></p>{/if}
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
  {/if}
  {#snippet actions()}
    {#if deleting}
      <Button onclick={() => (deleting = false)}>Back</Button>
      <Button look="danger" {busy} onclick={remove}>Delete for good</Button>
    {:else}
      <Button icon="remove" onclick={() => (deleting = true)}>Delete</Button>
      {#if screens.change}<Button icon="edit" href={address.change(scene.id)}>Change</Button>{/if}
      <Button look={screens.begin ? "plain" : "main"} onclick={() => (open = false)}>Done</Button>
      {#if screens.begin}<Button look="main" href={address.begin(scene.id)}>Begin a story</Button>{/if}
    {/if}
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
