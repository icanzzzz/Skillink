import { describe, expect, it } from 'vitest';
import { isDevToolsShortcut } from './devtools.js';

type Input = Parameters<typeof isDevToolsShortcut>[0];

function input(overrides: Partial<Input> = {}): Input {
  return { type: 'keyDown', key: 'F12', control: false, shift: false, alt: false, meta: false, ...overrides };
}

const accepted: ReadonlyArray<[string, Input, NodeJS.Platform]> = [
  ['F12 on Windows', input(), 'win32'],
  ['F12 on macOS', input(), 'darwin'],
  ['Ctrl+Shift+I on Windows', input({ key: 'i', control: true, shift: true }), 'win32'],
  ['Ctrl+Shift+I on Linux', input({ key: 'i', control: true, shift: true }), 'linux'],
  ['Cmd+Option+I on macOS', input({ key: 'I', alt: true, meta: true }), 'darwin'],
];

const rejected: ReadonlyArray<[string, Input, NodeJS.Platform]> = [
  ['key-up events', input({ type: 'keyUp' }), 'win32'],
  ['Ctrl without Shift', input({ key: 'i', control: true }), 'win32'],
  ['Shift without Ctrl', input({ key: 'i', shift: true }), 'win32'],
  ['F11', input({ key: 'F11' }), 'win32'],
  ['the Windows shortcut on macOS', input({ key: 'i', control: true, shift: true }), 'darwin'],
];

describe('isDevToolsShortcut', () => {
  it.each(accepted)('accepts %s', (_label, event, platform) => {
    expect(isDevToolsShortcut(event, platform)).toBe(true);
  });

  it.each(rejected)('ignores %s', (_label, event, platform) => {
    expect(isDevToolsShortcut(event, platform)).toBe(false);
  });
});
