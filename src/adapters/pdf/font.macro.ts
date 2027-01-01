// Runs while the code is bundled or loaded, so that the fonts are inside `dist/server.js`, which is one file.

import { readFileSync } from "node:fs";

/** A font of `fonts/`, as base64. */
export const font = (file: string): string => readFileSync(`${import.meta.dir}/fonts/${file}`).toString("base64");
