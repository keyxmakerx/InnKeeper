<script lang="ts">
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import type { ReportedItem } from "../../protocol/ReportedItem";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import WordsField from "../../ui/WordsField.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import { LEVELS } from "../words";

  type Props = { item: ReportedItem; revision: number; onclose: () => void; saved: () => void };

  let { item, revision, onclose, saved }: Props = $props();
  const id = $props.id();
  // The dialog is made anew each time it opens, so the first values are enough.
  // svelte-ignore state_referenced_locally
  const { entry, correction } = item;
  let open = $state(true);
  let level = $state(correction?.level ?? "own");
  let themes = $state(correction?.themes ?? []);
  const options = [
    { value: "own", label: "As its creator chose" },
    { value: "nsfw", label: `At least ${LEVELS.nsfw}` },
    { value: "edge", label: LEVELS.edge },
  ];
  const sending = new Sending({
    bad_request: "SFW items have no themes, and Edge needs at least one. Each theme is short.",
    conflict:
      "Someone in it is under 18 or has no stated age, so it cannot be NSFW or Edge. If that is what it is, take it down. If not, its creator has just changed it: go back and look at it again.",
    forbidden: "That is above the highest level that your library accepts. Take it down instead.",
  });

  async function save() {
    const chosen = level === "own" ? null : (level as LibraryLevel);
    const work = () => api.correctItem({ revision, correction: { id: entry.id, level: chosen, themes } });
    if (!(await desk.call(async () => (await work(), true)))) return;
    saved();
    open = false;
  }
</script>

<Dialog title="Change its level" bind:open {onclose}>
  <form {id} onsubmit={(event) => sending.run(event, save)}>
    <p>
      “{entry.name}” is marked {LEVELS[entry.level]} now. The creator sees what you change, and keeps
      it in later versions.
    </p>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <Select label="Level" {options} bind:value={level} />
    <WordsField
      label="Themes to add"
      placeholder="Add a theme"
      hint="For readers who want to avoid them. Press Enter or a comma after each one."
      bind:words={themes}
    />
  </form>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" type="submit" form={id} busy={sending.busy}>Save</Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 18px;
  }
</style>
