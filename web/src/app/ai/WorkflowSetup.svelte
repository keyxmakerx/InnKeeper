<script lang="ts">
  import type { OpenPlace } from "../../protocol/OpenPlace";
  import type { Place } from "../../protocol/Place";
  import type { Workflow } from "../../protocol/Workflow";
  import type { WorkflowParts } from "../../protocol/WorkflowParts";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextArea from "../../ui/TextArea.svelte";

  type Props = {
    workflow: Workflow | undefined;
    /** Finds the places in a workflow, or gives nothing if it is none. */
    read: (graph: string) => Promise<WorkflowParts | undefined>;
    /** A global service with such a workflow is sent nothing. */
    shared: boolean;
    onchange: (workflow: Workflow) => void;
  };

  let { workflow, read, shared, onchange }: Props = $props();

  let parts = $state.raw<WorkflowParts>();
  let error = $state<string>();
  // The first value is enough: later ones come from here.
  // svelte-ignore state_referenced_locally
  let pasted = $state(workflow?.graph ?? "");
  // svelte-ignore state_referenced_locally
  if (workflow) void look(workflow.graph);

  async function look(graph: string) {
    const found = await read(graph).catch(() => undefined);
    // Something else was pasted in the meantime.
    if (graph === pasted) parts = found;
    return found;
  }

  async function paste() {
    error = undefined;
    parts = undefined;
    if (!pasted.trim()) return;
    const found = await look(pasted);
    if (found?.guess) onchange(found.guess);
    else if (found) error = "Nothing in this workflow takes a description.";
    else {
      error =
        "This cannot be used. Take the file from “Export (API)”, of a workflow with a picture at its end.";
    }
  }

  const NONE = "";
  const key = (place: Place | null | undefined) =>
    place ? JSON.stringify([place.node, place.input]) : NONE;
  const options = (places: readonly OpenPlace[]) =>
    places.map(({ place, label, now }) => ({
      value: key(place),
      label: now ? `${label} (${now})` : label,
    }));
  const texts = $derived(options(parts?.texts ?? []));
  const numbers = $derived(options(parts?.numbers ?? []));

  function place(chosen: string): Place | null {
    if (chosen === NONE) return null;
    const [node, input] = JSON.parse(chosen) as [string, string];
    return { node, input };
  }

  const set = (part: Partial<Workflow>) => workflow && onchange({ ...workflow, ...part });
</script>

<div>
  <TextArea
    label="Workflow"
    hint="In ComfyUI, open the menu, choose Export (API), and paste the whole file here."
    rows={4}
    spellcheck={false}
    autocomplete="off"
    bind:value={pasted}
    onchange={paste}
    {error}
  />
</div>
{#if workflow && parts}
  {#if parts.writes}
    <Notice look="problem">
      {shared
        ? "A node in the middle of this workflow seems to save the picture. InnKeeper sends no description to a shared service like that. Take the node out."
        : "A node in the middle of this workflow seems to save the picture on the computer."}
    </Notice>
  {/if}
  <Select
    label="The description goes to"
    options={texts}
    value={key(workflow.description)}
    onchange={(event) => set({ description: place(event.currentTarget.value)! })}
  />
  <Select
    label="What to leave out goes to"
    options={[
      { value: NONE, label: "The description, at its end" },
      ...texts.filter(({ value }) => value !== key(workflow.description)),
    ]}
    value={key(workflow.unwanted)}
    onchange={(event) => set({ unwanted: place(event.currentTarget.value) })}
  />
  <Select
    label="Width"
    options={[{ value: NONE, label: "As in the workflow" }, ...numbers]}
    value={key(workflow.width)}
    onchange={(event) => set({ width: place(event.currentTarget.value) })}
  />
  <Select
    label="Height"
    options={[{ value: NONE, label: "As in the workflow" }, ...numbers]}
    value={key(workflow.height)}
    onchange={(event) => set({ height: place(event.currentTarget.value) })}
  />
  <Select
    label="Seed"
    hint="A new number for each picture, or the same description always gives the same one."
    options={[{ value: NONE, label: "As in the workflow" }, ...numbers]}
    value={key(workflow.seed)}
    onchange={(event) => set({ seed: place(event.currentTarget.value) })}
  />
  <Switch
    look="box"
    label="Clear ComfyUI’s memory after each picture"
    hint="It may keep the last description there. The next picture then takes longer."
    checked={workflow.forget}
    onchange={(event) => set({ forget: event.currentTarget.checked })}
  />
  <Notice>
    InnKeeper leaves out nodes at the end that save the picture, and deletes each job from
    ComfyUI’s list. Whoever runs ComfyUI can still look while it works.
    {#if !shared}
      Its entry can stay until ComfyUI restarts if you close this page in the middle of a picture,
      or if this page cannot reach ComfyUI afterwards.
    {/if}
  </Notice>
{/if}

<style>
  /* A workflow is long, and nobody reads it here. */
  div :global(textarea) {
    max-height: 160px;
  }
</style>
