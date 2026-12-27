import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** Writes each message as a line of JSON to one file in the outbox. */
export class OutboxFile {
  private readonly path: string;

  constructor(directory: string, name: string) {
    mkdirSync(directory, { recursive: true });
    this.path = join(directory, name);
  }

  write(message: object): void {
    appendFileSync(this.path, `${JSON.stringify(message)}\n`);
  }
}
