<script lang="ts">
  import Select from "../../ui/Select.svelte";
  import { address } from "../shell/address";
  import type { Story } from "./story.svelte";
  import { hasOwnWords, talkAs, talkHere } from "./talk-here";
  import { WORLDS } from "./talk-worlds";

  type Props = { story: Story };
  let { story }: Props = $props();

  const here = $derived(talkHere(story.books));
  const isOwn = $derived(hasOwnWords(here));
  // A pick would write over words that the person wrote.
  const texts = $derived(isOwn ? [{ value: "own", label: "Your own words" }] : WORLDS.map(({ id, name }) => ({ value: id, label: name })));
  let isLost = $state(false);

  async function pick(is: string) {
    isLost = false;
    try {
      await talkAs(story, is);
    } catch {
      isLost = true;
    }
  }
</script>

<!-- What an AI is told about how people talk in the world of this story. -->
<Select
  label="How people talk here"
  hint={isOwn
    ? "This rule holds words of your own. Empty it to pick from the list again."
    : "A note and three short samples of everyday talk, about 150 tokens with every reply. In small tests people talked a little more plainly with it. Off at first."}
  error={isLost ? "That did not work. Try again in a moment." : undefined}
  options={[{ value: "off", label: "Off" }, ...texts]}
  bind:value={() => here.is, (is) => void pick(is)}
/>
{#if here.rule && here.is !== "off"}
  <p><a href={address.write(story.id, here.rule.id)}>Read or change the words</a></p>
{/if}
