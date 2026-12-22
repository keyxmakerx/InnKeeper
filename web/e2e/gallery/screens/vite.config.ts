import { resolve } from "node:path";
import { bundle } from "../../../vite.shared.ts";

/** The screens that wait for a yes, as a page of their own. */
const shared = bundle("app", "./", 5177);
export default {
  ...shared,
  root: import.meta.dirname,
  build: { ...shared.build, outDir: resolve(import.meta.dirname, "../../../dist/screens") },
};
