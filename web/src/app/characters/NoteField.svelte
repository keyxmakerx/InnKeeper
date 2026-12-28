<script lang="ts">
  import { estimateTokens } from "../../engine";
  import type { AuthorNote } from "../../protocol/AuthorNote";
  import TextArea from "../../ui/TextArea.svelte";

  type Props = {
    value: AuthorNote | null | undefined;
    hint: string;
    /** While somebody types. */
    onchange: (value: AuthorNote | null) => void;
  };
  let { value, hint, onchange }: Props = $props();

  /** How many messages stand below a new one. */
  const BELOW = 4;
  const text = $derived(value?.text ?? "");
  const cost = $derived(text.trim() && `About ${estimateTokens(text)} tokens with each reply.`);
</script>

<!-- The user's own words to every AI of a story, on its page or on that of a scene. -->
<TextArea
  label="Author's note"
  hint={cost ? `${hint} ${cost}` : hint}
  bind:value={() => text, (text) => onchange(text ? { below: BELOW, ...value, text } : null)}
/>
