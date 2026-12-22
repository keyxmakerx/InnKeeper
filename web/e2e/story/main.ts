import { mount } from "svelte";
import "../../src/ui/theme.css";
import App from "../../src/app/App.svelte";
import { watchForLinks } from "../../src/app/share/link.svelte";
import { screens } from "../../src/app/shell/screens";
import Begin from "./Begin.svelte";

watchForLinks();
screens.examples = Begin;

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
mount(App, { target });
