<script lang="ts">
  import { onDestroy } from "svelte";
  import type { Tuning } from "../../protocol/Tuning";
  import Notice from "../../ui/Notice.svelte";
  import type { SettingValue } from "../../ui/settings";
  import SettingsForm from "../../ui/SettingsForm.svelte";
  import { core } from "./core";
  import { accepts, contextOf, settingsTable, type Target } from "./index";
  import type { Kept } from "./kept.svelte";
  import KeptSettings from "./KeptSettings.svelte";
  import { doubts, fitting, rowsFor, toTuning, toValues, type Usual, usualFor } from "./tuning";

  type Props = {
    target: Target;
    /** How much the model reads, if anybody said. */
    context: number | null;
    /** What the user has set for it. */
    tuning: Tuning | null;
    onchange: (tuning: Tuning) => void;
    /** What the user has kept under a name. */
    kept: Kept;
  };

  let { target, context, tuning, onchange, kept }: Props = $props();

  /** A slider changes many times on its way, and each save goes to the server. */
  const PAUSE = 500;

  let pending = $state.raw<Record<string, SettingValue>>();
  let refused = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const values = $derived(pending ?? toValues(tuning));

  async function load() {
    const [table, uses, { checkSettings, roomForModel }] = await Promise.all([
      settingsTable(),
      accepts(target),
      core(),
    ]);
    // The same as a reply takes for a model that does not say.
    const usual = JSON.parse(roomForModel(contextOf({ target, context_tokens: context }))) as Usual;
    return {
      check: checkSettings,
      rows: rowsFor(table, uses, context),
      usual: usualFor(table, usual),
      doubts: doubts(uses),
    };
  }

  const loading = load();

  function change(next: Record<string, SettingValue>, check: (tuning: string) => void) {
    pending = next;
    clearTimeout(timer);
    try {
      check(JSON.stringify(toTuning(next)));
      refused = false;
      timer = setTimeout(save, PAUSE);
    } catch {
      refused = true;
    }
  }

  function save() {
    clearTimeout(timer);
    if (!pending || refused) return;
    const next = toTuning(pending);
    pending = undefined;
    onchange(next);
  }
  onDestroy(save);
</script>

{#await loading then { rows, usual, doubts, check }}
  <div class="tuning">
    <p>
      For every story that uses this model. A story or a character can have settings of its own,
      which come first.
      {doubts.join(" ")}
    </p>
    {#if refused}
      <Notice look="problem">
        This is not saved. Use at most 16 stop words of at most 100 letters each.
      </Notice>
    {/if}
    <!-- Above the settings, because their list is long. -->
    <KeptSettings
      {kept}
      {refused}
      settings={toTuning(values)}
      onuse={(settings) => change(toValues(fitting(rows, settings)), check)}
    />
    <SettingsForm
      {rows}
      inherited={usual}
      bind:values={() => values, (next) => change(next, check)}
    />
  </div>
{:catch}
  <Notice look="problem">The settings could not be loaded. Reload the page and try again.</Notice>
{/await}

<style>
  .tuning {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    max-width: 480px;
  }
  p {
    color: var(--mut);
  }
</style>
