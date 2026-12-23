<script lang="ts">
  import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
  import Button from "../../ui/Button.svelte";
  import Choice from "../../ui/Choice.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Slider from "../../ui/Slider.svelte";
  import TextField from "../../ui/TextField.svelte";
  import type { Sound } from "./voices.svelte";

  type Props = {
    name: string;
    sound?: Sound;
    /** Empty if the service does not say what it has. */
    voices: readonly SpeakingVoice[];
    /** Two voices can become a new one. */
    mixes: boolean;
    trying: boolean;
    ontry: () => void;
    onchange: (sound: Sound) => void;
  };
  let { name, sound, voices, mixes, trying, ontry, onchange }: Props = $props();

  let open = $state(false);
  const first = $derived(sound?.voice.split("+")[0] ?? "");
  const second = $derived(sound?.voice.split("+")[1] ?? "");
  // svelte-ignore state_referenced_locally
  let pace = $state(sound?.pace ?? 1);

  const languages = new Intl.DisplayNames(["en"], { type: "language", fallback: "code" });
  function spoken(language: string | null): string {
    try {
      return language ? `, ${languages.of(language.replace("_", "-"))}` : "";
    } catch {
      return "";
    }
  }
  const options = $derived(
    voices.map(({ id, name, language }) => ({ value: id, label: `${name}${spoken(language)}` })),
  );
  const change = (part: Partial<Sound>) => onchange({ voice: "", pace, ...sound, ...part });
</script>

<li>
  <span class="name">{name}</span>
  {#if options.length > 0}
    <span class="voice">
      <Choice
        aria-label="Voice of {name}"
        options={first ? options : [{ value: "", label: "Pick a voice", disabled: true }, ...options]}
        value={first}
        onchange={(event) =>
          change({ voice: [event.currentTarget.value, second].filter(Boolean).join("+") })}
      />
    </span>
  {/if}
  <IconButton
    icon={trying ? "stop" : "sound"}
    label={trying ? "Stop" : `Hear the voice of ${name}`}
    disabled={!first}
    onclick={ontry}
  />
  <Button small aria-expanded={open} aria-label="Change how {name} sounds" onclick={() => (open = !open)}>
    Change
  </Button>
  {#if open || options.length === 0}
    <div class="more">
      {#if options.length === 0}
        <TextField
          label="Voice of {name}"
          hint="As the service calls it."
          autocomplete="off"
          maxlength={100}
          value={sound?.voice ?? ""}
          onchange={(event) => change({ voice: event.currentTarget.value.trim() })}
        />
      {/if}
      <Slider
        label="Pace of {name}"
        min={0.5}
        max={2}
        step={0.05}
        format={(value) => (value === 1 ? "As it is" : `${Math.round(value * 100)}%`)}
        bind:value={pace}
        onchange={() => change({ pace })}
      />
      {#if mixes}
        <span class="mix">
          <span>Mixed with</span>
          <Choice
            aria-label="Second voice of {name}"
            options={[{ value: "", label: "No other voice" }, ...options.filter(({ value }) => value !== first)]}
            value={second}
            onchange={(event) =>
              change({ voice: [first, event.currentTarget.value].filter(Boolean).join("+") })}
          />
        </span>
      {/if}
    </div>
  {/if}
</li>

<style>
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .name {
    flex: 1 1 100%;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .voice {
    flex: 1 1 160px;
    min-width: 0;
  }
  .more {
    display: grid;
    flex-basis: 100%;
    gap: 14px;
    padding: 8px 0 10px;
  }
  .mix {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
</style>
