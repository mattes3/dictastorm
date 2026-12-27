import { join } from "node:path";
import { runCli } from "./adapters/cli/cli";
import { openDatabase } from "./adapters/sqlite/database";
import { createApplication } from "./application";

/** Where pizza.sqlite and outbox/ are: the current directory, unless PIZZA_HOME says otherwise. */
const home = process.env["PIZZA_HOME"] ?? ".";

const output = await runCli(
  process.argv.slice(2),
  () => createApplication(openDatabase(join(home, "pizza.sqlite")), join(home, "outbox"), console.error),
  () => Bun.stdin.text(),
);
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.exitCode;
