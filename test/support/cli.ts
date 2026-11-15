import type { CliContext } from '@skillink/cli/run';

export interface CapturedCliContext extends CliContext {
  out: string[];
  err: string[];
}

export function cliContext(home?: string): CapturedCliContext {
  const out: string[] = [];
  const err: string[] = [];
  return {
    home,
    out,
    err,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
}
