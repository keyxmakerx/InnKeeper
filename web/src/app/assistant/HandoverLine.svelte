<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Icon from "../../ui/Icon.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Draft } from "./drafts.svelte";

  let { scene, onopen }: { scene: Draft; onopen: () => void } = $props();
</script>

<!-- In place of the cards that stand on its page. -->
<section aria-label="New story: {scene.title}">
  <Icon name="stories" size={22} />
  <p><b><Shown text={scene.title || "A new story"} /></b>Its people and how it begins stand on a page of their own.</p>
  <Button small look="main" onclick={onopen}>Open the page</Button>
</section>

<style>
  section {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 12px;
    padding: 12px 14px;
    border-radius: var(--r);
    background: var(--panel);
  }
  p {
    flex: 1 1 170px;
    font-size: 14px;
    color: var(--mut);
  }
  b {
    display: block;
    color: var(--ink);
    font: 700 17px/1.25 var(--head);
  }
</style>
