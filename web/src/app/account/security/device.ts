import type { Data } from "../../data";
import { sessions } from "../api";
import { deviceName, Names } from "./names.svelte";

/** Notes what this device is, for the list of devices. The server is not told. */
export async function nameThisDevice(data: Data): Promise<void> {
  // Without a connection it would only wait as an unsent change, and signing out
  // would then ask about it.
  await data.sync();
  const names = new Names(data);
  const [all] = await Promise.all([sessions(), names.read()]);
  const here = all.find(({ current }) => current);
  if (here && !names.of(here.id)) await names.set(here.id, { name: deviceName() });
}
