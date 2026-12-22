// The app as it is, with its store within reach of the browser tests. Never part
// of the app.
import { mount } from "svelte";
import "../../src/ui/theme.css";
import App from "../../src/app/App.svelte";
import { screens } from "../../src/app/shell/screens";
import Examples from "./Examples.svelte";

screens.examples = Examples;

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
mount(App, { target });
