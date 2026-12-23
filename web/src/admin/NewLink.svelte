<script lang="ts">
  import Command from "./Command.svelte";

  const RUN = "docker compose exec innkeeper innkeeper admin-code";
  const SETTING = "INNKEEPER_ADMIN_CODE=";
</script>

<!-- The two ways to a link that makes a new admin. Both take access to the machine. -->
<div>
  <p>In Arcane, Portainer or a similar program:</p>
  <ol>
    <li>
      Add this setting to InnKeeper, with a new word of your own after it.
      <Command text={SETTING} />
    </li>
    <li>
      Redeploy InnKeeper. A plain restart does not read new settings. Then open its log. The link
      is there.
    </li>
    <li>Take the setting out again.</li>
  </ol>
  <p>Or run this on the machine that InnKeeper runs on. It prints the link:</p>
  <Command text={RUN} />
</div>

<style>
  div {
    display: grid;
    gap: 14px;
    margin-top: 12px;
  }
  ol {
    display: grid;
    gap: 10px;
    padding-left: 22px;
    list-style: decimal;
  }
  li > :global(div) {
    margin-top: 8px;
  }
</style>
