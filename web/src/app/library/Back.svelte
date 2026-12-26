<script lang="ts">
  import WayBack from "../../ui/WayBack.svelte";
  import { address } from "../shell/address";
</script>

<!-- The way back to all there is, at the top of a page of the library. -->
<WayBack label="Find" href={address.library} />
