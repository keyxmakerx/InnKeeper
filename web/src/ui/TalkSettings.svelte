<script lang="ts">
  import Slider from "./Slider.svelte";

  type Props = {
    /** Replies that follow a message, from 1 to 10. */
    replies: number;
    /** The fewest seconds before each one but the first, from 0 to 15. */
    pause: number;
    /** The most replies in one go, from 5 to 100, when they talk by themselves. */
    most: number;
  };

  let { replies = $bindable(), pause = $bindable(), most = $bindable() }: Props = $props();
</script>

<!-- How far the characters go by themselves after a message. -->
<Slider
  label="Replies after your message"
  hint={replies === 1 ? "Only one of them answers." : "They may stop sooner, such as when someone speaks to you."}
  min={1}
  max={10}
  format={(value) => (value === 1 ? "1" : `Up to ${value}`)}
  bind:value={replies}
/>
<Slider
  label="Pause before each reply"
  hint="Time to cut in. It is longer when a reply takes longer to read."
  min={0}
  max={15}
  format={(value) => (value === 0 ? "None" : value === 1 ? "1 second" : `${value} seconds`)}
  bind:value={pause}
/>
<Slider
  label="Limit for “Let them talk”"
  hint="They talk until the scene comes to rest. If it never does, they stop at this limit."
  min={5}
  max={100}
  step={5}
  format={(value) => `${value} replies`}
  bind:value={most}
/>
