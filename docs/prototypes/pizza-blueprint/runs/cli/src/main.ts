import { runCli } from "./adapters/cli/cli.ts";
import { openApplication } from "./application.ts";

const output = await runCli(
  process.argv.slice(2),
  () => Bun.stdin.text(),
  () => openApplication(process.cwd()),
);
await Bun.write(Bun.stdout, output.stdout);
await Bun.write(Bun.stderr, output.stderr);
process.exitCode = output.exitCode;
