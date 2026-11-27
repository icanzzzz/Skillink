import { stat } from 'node:fs/promises';
import type { Command } from 'commander';
import { addControlPlane, ensureDirectories, migrateV1ToV2 } from '@skillink/core';
import { initializeHome } from '../bootstrap.js';
import { printJson } from '../cli-context.js';
import type { CommandRuntime } from '../command-runtime.js';

async function pathExists(targetPath: string): Promise<boolean> {
  return stat(targetPath)
    .then(() => true)
    .catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return false;
      }
      throw error;
    });
}

export function registerInitCommands(
  program: Command,
  runtime: CommandRuntime,
): void {
  const { context } = runtime;

  program
    .command('init')
    .description('Initialize the Skillink control plane')
    .option('--json', 'Print machine-readable JSON')
    .action(async (options: { json?: boolean }) => {
      const paths = runtime.paths();
      const result = await initializeHome(paths, runtime.argv);

      if (runtime.homeSource !== 'context') {
        await addControlPlane(paths.home);
      }

      if (options.json) {
        printJson(context, { ok: true, home: paths.home, ...result });
        return;
      }

      if (!result.migrated) {
        context.stdout(`Initialized ${paths.home}`);
        return;
      }

      context.stdout(
        `Migrated ${result.skillCount} skills, ${result.packageCount} packages, ` +
          `${result.targetCount} targets to ${paths.home}`,
      );
    });
}

export function registerMigrateCommands(
  program: Command,
  runtime: CommandRuntime,
): void {
  const { context } = runtime;

  program
    .command('migrate')
    .description('Migrate v1 skills.json data to skill.json and package.json')
    .option('--json', 'Print machine-readable JSON')
    .action(async (options: { json?: boolean }) => {
      const paths = runtime.paths();

      // `migrate` is not implicit initialization. Without a v1 `skills.json`
      // there is nothing to migrate, so return the same no-op result
      // `migrateV1ToV2` produces instead of entering the mutation channel, which
      // would bootstrap the control plane, take the home lock and commit before
      // reporting `{ migrated: false }`.
      if (!(await pathExists(paths.skillsFile))) {
        if (options.json) {
          printJson(context, {
            ok: true,
            home: paths.home,
            migrated: false,
            skillCount: 0,
            packageCount: 0,
            targetCount: 0,
          });
          return;
        }

        context.stdout('No v1 skills.json found.');
        return;
      }

      const result = await runtime.mutate(
        paths,
        'migrate',
        'migrate',
        (migrated: {
          skillCount: number;
          packageCount: number;
          targetCount: number;
        }) =>
          `${migrated.skillCount} skills, ${migrated.packageCount} packages, ` +
          `${migrated.targetCount} targets`,
        async () => {
          await ensureDirectories(paths);
          return migrateV1ToV2(paths);
        },
      );

      if (options.json) {
        printJson(context, { ok: true, home: paths.home, ...result });
        return;
      }

      if (!result.migrated) {
        context.stdout('No v1 skills.json found.');
        return;
      }

      context.stdout(
        `Migrated ${result.skillCount} skills, ${result.packageCount} packages, ` +
          `${result.targetCount} targets.`,
      );
    });
}
