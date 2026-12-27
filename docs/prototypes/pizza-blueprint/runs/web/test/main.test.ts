import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Starts src/main.ts on a free port and returns its URL. */
async function start(folder: string) {
  const server = Bun.spawn(["bun", "run", join(import.meta.dir, "../src/main.ts")], {
    env: { ...process.env, PORT: "0", DATABASE: join(folder, "data/pizza.sqlite"), OUTBOX: join(folder, "outbox") },
    stdout: "pipe",
    stderr: "inherit",
  });
  let output = "";
  const decoder = new TextDecoder();
  for await (const chunk of server.stdout) {
    output += decoder.decode(chunk, { stream: true });
    const url = /Listening on (\S+)\n/.exec(output)?.[1];
    if (url) return { server, url };
  }
  throw new Error(`The server didn't start: ${output}`);
}

test("the server starts, and what was stored is still there after a restart", async () => {
  const folder = mkdtempSync(join(tmpdir(), "pizza-"));
  try {
    const first = await start(folder);
    try {
      const response = await fetch(new URL("/menu/pizzas", first.url), {
        method: "POST",
        body: JSON.stringify({ name: "Salami", price: { cents: 950, currency: "EUR" }, size: "large" }),
      });
      expect(response.status).toBe(204);
    } finally {
      first.server.kill();
      await first.server.exited;
    }

    const second = await start(folder);
    try {
      const menu = (await (await fetch(new URL("/menu", second.url))).json()) as { pizzas: unknown[] };
      expect(menu.pizzas).toHaveLength(1);
    } finally {
      second.server.kill();
      await second.server.exited;
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});
