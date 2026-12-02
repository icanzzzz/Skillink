import type { Command } from 'commander';
import type { CommandRuntime } from '../command-runtime.js';
import { APP_VERSION_REPORT } from '../app-version.js';
import { printJson } from '../cli-context.js';

export function registerVersionCommand(
  program: Command,
  runtime: CommandRuntime,
): void {
  program
    .command('version')
    .description('Show the Skillink version')
    .option('--json', 'Output JSON')
    .action((options: { json?: boolean }) => {
      if (options.json) {
        printJson(runtime.context, APP_VERSION_REPORT);
        return;
      }
      runtime.context.stdout(APP_VERSION_REPORT.version);
    });
}
