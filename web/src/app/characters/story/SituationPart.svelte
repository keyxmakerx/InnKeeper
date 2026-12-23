<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Section } from "../../../protocol/Section";
  import SectionEditor from "../../../ui/SectionEditor.svelte";
  import type { Assistant } from "./assistant.svelte";
  import GoesTo from "./GoesTo.svelte";
  import { toSections } from "./values";

  type Props = {
    sections: Section[];
    assistant: Assistant;
    /** The story or scene as it is when an AI is asked. */
    now: () => { name: string; sections: Section[] } | undefined;
    onchange: (sections: Section[], at: string, typing?: boolean) => void;
    back: Snippet<[string, string]>;
  };
  let { sections, assistant, now, onchange, back }: Props = $props();
</script>

<p>What is going on when the story begins.</p>
<SectionEditor
  {sections}
  adjust={assistant.adjust(() => {
    const it = now();
    return it && { name: it.name, line: null, spoiler: false, sections: it.sections };
  })}
  readers={["everyone", "narrator", "nobody"]}
  start="everyone"
  onchange={(values, at, typing) => onchange(toSections(values, sections), `situation/${at}`, typing)}
>
  {#snippet asks()}<GoesTo {assistant} />{/snippet}
  {#snippet undo(at, name)}{@render back(`situation/${at}`, name)}{/snippet}
</SectionEditor>

<style>
  p {
    margin: 0 0 12px;
    color: var(--mut);
  }
</style>
