<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import { colourOf, type MapTheme, type Paint } from "../../../ui/map-themes";
  import Slider from "../../../ui/Slider.svelte";
  import Colours from "../Colours.svelte";
  import { type Form, hasHeight, rolesOf, seen } from "./making";
  import Shown from "./Shown.svelte";

  type Props = {
    form: Form;
    theme: MapTheme;
    onchange: (form: Form) => void;
    /** Goes on building with its parts. Left out if it has none. */
    onapart?: (() => void) | undefined;
  };
  /** Something that the app has, in other colours and another size. */
  let { form, theme, onchange, onapart }: Props = $props();

  const roles = $derived(rolesOf(form.form));
  let picked = $state<keyof Paint>();
  const role = $derived(roles.find((one) => one.role === picked) ?? roles[0]!);
  const wordOf = (role: string) => form.colours.find(({ part }) => part === role)?.word ?? "";

  function colour(word: string) {
    const rest = form.colours.filter(({ part }) => part !== role.role);
    onchange({ ...form, colours: word ? [...rest, { part: role.role, word }] : rest });
  }
  const percent = (value: number) => `${value} %`;
</script>

<Shown look={seen({ form })} {theme} />
<div class="colours">
  {#if roles.length > 1}
    <div class="roles" role="group" aria-label="Which part gets another colour">
      {#each roles as one (one.role)}
        <button type="button" aria-pressed={one === role} onclick={() => (picked = one.role)}>
          <i style:background={colourOf(wordOf(one.role)) ?? `var(--m-${one.role})`}></i>{one.label}
        </button>
      {/each}
    </div>
  {/if}
  <Colours label={role.label} {theme} value={wordOf(role.role)} onchange={colour} />
</div>
<Slider
  label="Size"
  min={25}
  max={400}
  step={5}
  format={percent}
  value={form.size}
  oninput={(event) => onchange({ ...form, size: Number(event.currentTarget.value) })}
/>
{#if hasHeight(form.form)}
  <Slider
    label="Height"
    min={25}
    max={400}
    step={5}
    format={percent}
    value={form.tall}
    oninput={(event) => onchange({ ...form, tall: Number(event.currentTarget.value) })}
  />
{/if}
{#if onapart}
  <div class="apart">
    <Button icon="grid" onclick={onapart}>Change its shapes too</Button>
  </div>
{/if}

<style>
  .colours {
    display: grid;
    gap: 14px;
  }
  .roles {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 4px 14px 4px 8px;
    border-radius: var(--r-big);
    background: var(--soft);
    font-weight: 600;
  }
  button:hover {
    background: color-mix(in srgb, var(--acc) 14%, var(--soft));
  }
  button[aria-pressed="true"] {
    background: var(--wine);
    color: var(--onwine);
  }
  i {
    width: 26px;
    height: 26px;
    border: 2px solid var(--panel);
    border-radius: var(--r-round);
  }
  .apart {
    justify-self: start;
  }
</style>
