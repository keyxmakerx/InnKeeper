<script lang="ts">
  import AiPage from "../../src/app/ai/AiPage.svelte";
  import type { Models } from "../../src/app/ai/mine.svelte";
  import type { Uses } from "../../src/app/ai/uses.svelte";
  import Frame from "../../src/ui/Frame.svelte";
  import "../../src/ui/theme.css";

  let { models, uses }: { models: Models; uses: Uses } = $props();
</script>

<Frame items={[{ id: "settings", label: "Settings", icon: "settings", href: "#page" }]} current="settings">
  <AiPage {models} {uses} />
</Frame>
