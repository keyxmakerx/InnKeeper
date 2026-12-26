import { mount } from "svelte";
import "../ui/theme.css";
import App from "./App.svelte";
import { watchForLinks } from "./share/link.svelte";
import { watchForInvites } from "./together/link.svelte";
import { showSaved } from "./shell/theme";

watchForLinks();
watchForInvites();
const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
showSaved();
mount(App, { target });
