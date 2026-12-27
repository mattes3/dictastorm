import { expect, test } from "bun:test";
import { join } from "node:path";

const modules = join(import.meta.dir, "..", "src", "modules");
const imports = async (file: string) =>
  [...(await Bun.file(join(modules, file)).text()).matchAll(/from "([^"]+)"/g)].map((match) => match[1]!);

test("domain/ imports nothing from application/ or adapters, and application/ nothing from adapters", async () => {
  const files = [...new Bun.Glob("**/*.ts").scanSync(modules)];
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const forbidden = file.includes("/domain/") ? /\/application\/|\/adapters\// : /\/adapters\//;
    expect((await imports(file)).filter((path) => forbidden.test(path))).toEqual([]);
  }
});
