// The app as it is, with its store within reach of the browser tests. Never part
// of the app.
import { mount } from "svelte";
import "../../src/ui/theme.css";
import App from "../../src/app/App.svelte";
import { screens } from "../../src/app/shell/screens";
import { showSaved } from "../../src/app/shell/theme";
import { quiet } from "../../src/app/chat/athome";
import { watchForInvites } from "../../src/app/together/link.svelte";
import Examples from "./Examples.svelte";

showSaved();
watchForInvites();
screens.examples = Examples;
// The pretend AI is on this computer, and nobody waits 20 seconds in a test.
quiet.ms = 300;

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
mount(App, { target });
