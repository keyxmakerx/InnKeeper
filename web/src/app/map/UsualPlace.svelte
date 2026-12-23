<script lang="ts">
  import type { MapPlace } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { MapPerson } from "../../ui/map";
  import Select from "../../ui/Select.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import type { MapPage } from "./page.svelte";

  type Props = { page: MapPage; person: MapPerson; onclose: () => void };
  let { page, person, onclose }: Props = $props();

  // It opens anew for each person.
  // svelte-ignore state_referenced_locally
  const before = page.homes.get(person.id);
  // svelte-ignore state_referenced_locally
  const isKnown = !before || page.haunts.includes(before);
  let place = $state<string>(before ?? "");
  const options = $derived([
    { value: "", label: "None, they stay where they are" },
    ...(before && !isKnown ? [{ value: before, label: "Somewhere your character doesn’t know" }] : []),
    ...page.haunts.map((one) => ({ value: one, label: page.nameOf(one) })),
  ]);

  function save() {
    const home = (place || undefined) as MapPlace | undefined;
    if (home !== before) {
      page.setHome(person.id, home);
      const said = home ? `is usually at ${page.nameOf(home)} now` : "has no usual place now";
      toast(`${person.name} ${said}`, () => page.undo());
    }
    onclose();
  }
</script>

<Dialog title="Usual place of {person.name}" open {onclose}>
  <Select
    label="Where they go"
    hint="After a while with nothing else to do, they walk there by themselves."
    {options}
    bind:value={place}
  />
  {#snippet actions()}
    <Button onclick={onclose}>Cancel</Button>
    <Button look="main" onclick={save}>Save</Button>
  {/snippet}
</Dialog>
