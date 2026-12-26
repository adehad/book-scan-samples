#!/usr/bin/env bun
import { generate } from "./generate.ts";
import { helpText, parseCommand } from "./options.ts";

try {
  const command = parseCommand(Bun.argv.slice(2));
  if (command === null) {
    console.log(helpText());
  } else {
    const { scan } = await generate(command);
    console.log(`Wrote a ${scan.width} x ${scan.height} scan to ${command.out}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
