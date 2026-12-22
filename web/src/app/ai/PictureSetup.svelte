<script lang="ts">
  import type { ComponentProps } from "svelte";
  import type { PictureSetup } from "../../protocol/PictureSetup";
  import type { ProviderKind } from "../../protocol/ProviderKind";
  import Select from "../../ui/Select.svelte";
  import TextField from "../../ui/TextField.svelte";
  import WorkflowSetup from "./WorkflowSetup.svelte";

  type Props = {
    kind: ProviderKind;
    setup: PictureSetup | null | undefined;
    onchange: (setup: PictureSetup) => void;
  } & Pick<ComponentProps<typeof WorkflowSetup>, "read" | "shared">;

  let { kind, setup, read, shared, onchange }: Props = $props();

  const now = $derived(setup ?? { side: 1024, steps: null, guidance: null });
  const sides = [
    { value: "512", label: "512. Stable Diffusion 1.5" },
    { value: "768", label: "768. Stable Diffusion 2" },
    { value: "1024", label: "1024. SDXL, Flux and most newer ones" },
  ];

  function number(field: "steps" | "guidance", input: HTMLInputElement, most: number) {
    const typed = Number.parseFloat(input.value.replace(",", "."));
    const value = field === "steps" ? Math.round(typed) : typed;
    const least = field === "steps" ? 1 : 0;
    const kept = Number.isNaN(value) ? null : Math.min(most, Math.max(least, value));
    input.value = String(kept ?? "");
    onchange({ ...now, [field]: kept });
  }
</script>

<!-- How a program of your own makes its pictures. Online services decide this. -->
<div>
  {#if kind === "comfyui"}
    <WorkflowSetup
      workflow={setup?.workflow}
      {read}
      {shared}
      onchange={(workflow) => onchange({ ...now, workflow })}
    />
  {/if}
  <Select
    label="Size it was made for"
    hint="At another size, a model draws odd things."
    options={sides}
    value={String(now.side)}
    onchange={(event) => onchange({ ...now, side: Number(event.currentTarget.value) })}
  />
  {#if kind !== "comfyui"}
    <TextField
      label="Steps"
      hint="More take longer. Fast models want 4 to 8. Empty leaves it to the program."
      inputmode="numeric"
      autocomplete="off"
      value={String(now.steps ?? "")}
      onchange={(event) => number("steps", event.currentTarget, 150)}
    />
    <TextField
      label="How closely it follows the description"
      hint="Fast models want 1, others about 7. Empty leaves it to the program."
      inputmode="decimal"
      autocomplete="off"
      value={String(now.guidance ?? "")}
      onchange={(event) => number("guidance", event.currentTarget, 30)}
    />
  {/if}
</div>

<style>
  div {
    display: grid;
    gap: 16px;
    max-width: 480px;
  }
</style>
