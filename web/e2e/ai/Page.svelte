<script lang="ts">
  import AiPage from "../../src/app/ai/AiPage.svelte";
  import type { Models } from "../../src/app/ai/mine.svelte";
  import Frame from "../../src/ui/Frame.svelte";
  import "../../src/ui/theme.css";

  let { models }: { models: Models } = $props();
</script>

<Frame items={[{ id: "settings", label: "Settings", icon: "settings", href: "#page" }]} current="settings">
  <AiPage {models} />
</Frame>
