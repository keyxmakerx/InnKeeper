import { mount } from "svelte";
import "../ui/theme.css";
import { showTheme } from "../ui/theme";
import App from "./App.svelte";
import { watchForLinks } from "./share/link.svelte";
import { watchForInvites } from "./together/link.svelte";
import { savedTheme } from "./shell/theme";

watchForLinks();
watchForInvites();
const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
showTheme(savedTheme());
mount(App, { target });
