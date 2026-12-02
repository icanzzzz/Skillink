import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { SkillinkError, type LanguageState } from '@skillink/shared';
import { CliCommandError, type CliAdapter } from './cli-adapter.js';
import { IpcError } from './error-localization.js';
import { registerIpcHandlers } from './ipc.js';
import type { SenderPolicy } from './sender-policy.js';

interface FakeIpcEvent {
  sender: unknown;
  senderFrame: { url: string; parent: unknown } | null;
}

type Listener = (event: FakeIpcEvent, ...args: unknown[]) => unknown;

type Failure = Error & { code?: string; details?: unknown };

const APP_URL = 'file:///C:/Skillink/out/renderer/index.html';

const CHANNELS = [
  'skillink:snapshot',
  'skillink:runtime-status',
  'skillink:app-version',
  'skillink:choose-folder',
  'skillink:language-state',
  'skillink:choose-language-pack',
  'skillink:language-install',
  'skillink:language-use',
  'skillink:language-remove',
  'skillink:apply',
  'skillink:scan-skills',
  'skillink:import-skill',
  'skillink:create-package',
  'skillink:remove-package',
  'skillink:package-tag',
  'skillink:skill-tag',
  'skillink:skill-remove',
  'skillink:add-target',
  'skillink:route-add',
  'skillink:route-remove',
  'skillink:route-enable',
  'skillink:remove-target',
  'skillink:target-enable',
  'skillink:target-mode',
  'skillink:gc',
  'skillink:control-plane-list',
  'skillink:control-plane-add',
  'skillink:control-plane-use',
] as const;

// Electron cannot run inside vitest, so the registration socket is captured and
// the listeners are driven directly (no BrowserWindow, no CLI child process).
const { registered } = vi.hoisted(() => ({
  registered: new Map<string, Listener>(),
}));

vi.mock('electron', () => ({
  app: { isPackaged: true, getAppPath: () => 'C:/Skillink' },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => [],
  },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: {
    handle: (channel: string, listener: Listener): void => {
      registered.set(channel, listener);
    },
  },
}));

const POLICY: SenderPolicy = {
  isPackaged: true,
  appUrl: APP_URL,
};

const webContents = { id: 1 };
const mainWindow = { webContents } as unknown as BrowserWindow;

const ENGLISH_STATE: LanguageState = {
  current: 'en',
  direction: 'ltr',
  packs: [],
  messages: {},
};

function trustedEvent(overrides: Partial<FakeIpcEvent> = {}): FakeIpcEvent {
  return {
    sender: webContents,
    senderFrame: { url: APP_URL, parent: null },
    ...overrides,
  };
}

function createStubCli(
  handle: (argv: string[]) => unknown = () => undefined,
) {
  const invoke = vi.fn(async (argv: string[]) =>
    argv[0] === 'locale' && argv[1] === 'list' ? ENGLISH_STATE : handle(argv),
  );
  const adapter = {
    invoke,
    snapshot: vi.fn(async () => ({})),
    runtimeStatus: vi.fn(async () => ({})),
    appVersion: vi.fn(async () => ({ name: 'skillink', version: '1.1.0' })),
  } as unknown as CliAdapter;

  return { adapter, invoke };
}

function register(
  cli: CliAdapter,
  getMainWindow: () => BrowserWindow | null = () => mainWindow,
): void {
  registerIpcHandlers(getMainWindow, { cli, senderPolicy: POLICY });
}

function listenerFor(channel: string): Listener {
  const listener = registered.get(channel);
  if (!listener) {
    throw new Error(`No IPC handler registered for "${channel}".`);
  }
  return listener;
}

async function invokeChannel(
  channel: string,
  event: FakeIpcEvent,
  ...args: unknown[]
): Promise<unknown> {
  return listenerFor(channel)(event, ...args);
}

async function failureOf(
  channel: string,
  event: FakeIpcEvent,
  ...args: unknown[]
): Promise<Failure> {
  try {
    await invokeChannel(channel, event, ...args);
  } catch (error) {
    return error as Failure;
  }
  throw new Error(`Expected "${channel}" to reject.`);
}

beforeEach(() => {
  registered.clear();
});

describe('IPC sender gate', () => {
  const cases: ReadonlyArray<
    [string, () => BrowserWindow | null, FakeIpcEvent]
  > = [
    ['without a main window', () => null, trustedEvent()],
    [
      'from another renderer',
      () => mainWindow,
      trustedEvent({ sender: { id: 2 } }),
    ],
    [
      'without a sender frame',
      () => mainWindow,
      trustedEvent({ senderFrame: null }),
    ],
    [
      'from a sub frame',
      () => mainWindow,
      trustedEvent({ senderFrame: { url: APP_URL, parent: {} } }),
    ],
    [
      'from an untrusted origin',
      () => mainWindow,
      trustedEvent({
        senderFrame: { url: 'https://evil.example/', parent: null },
      }),
    ],
  ];

  it.each(cases)(
    'rejects requests %s with IPC_FORBIDDEN',
    async (_label, getMainWindow, event) => {
      const { adapter, invoke } = createStubCli();
      register(adapter, getMainWindow);

      const failure = await failureOf(
        'skillink:control-plane-list',
        event,
      );

      expect(failure).toBeInstanceOf(SkillinkError);
      expect(failure.code).toBe('IPC_FORBIDDEN');
      expect(invoke).not.toHaveBeenCalled();
    },
  );

  it('accepts the main window at the renderer URL', async () => {
    const { adapter } = createStubCli(() => ({ active: null }));
    register(adapter);

    await expect(
      invokeChannel('skillink:control-plane-list', trustedEvent()),
    ).resolves.toEqual({ active: null });
  });
});

describe('IPC payload validation', () => {
  it('maps a schema failure to IPC_INVALID_ARGUMENT', async () => {
    const { adapter, invoke } = createStubCli();
    register(adapter);

    const failure = await failureOf('skillink:route-add', trustedEvent(), {
      targetId: 't1',
      name: 'demo',
    });

    expect(failure).toBeInstanceOf(IpcError);
    expect(failure.code).toBe('IPC_INVALID_ARGUMENT');
    expect(failure.details).toEqual({ field: 'requested' });
    expect(failure.message).toContain('requested');
    expect(failure.message).not.toMatch(/\{/);
    // The only CLI call is the locale probe that localizes the message; the
    // business command must never run for a payload that failed validation.
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith(['locale', 'list']);
  });

  it('reports nested field paths', async () => {
    const { adapter } = createStubCli();
    register(adapter);

    const failure = await failureOf(
      'skillink:create-package',
      trustedEvent(),
      { name: 'demo', version: '1.0.0', skills: { demo: '' } },
    );

    expect(failure.code).toBe('IPC_INVALID_ARGUMENT');
    expect(failure.details).toEqual({ field: 'skills.demo' });
  });

  it('rejects extra fields because the schemas are strict', async () => {
    const { adapter } = createStubCli();
    register(adapter);

    const failure = await failureOf(
      'skillink:route-remove',
      trustedEvent(),
      { targetId: 't1', name: 'demo', extra: true },
    );

    expect(failure.code).toBe('IPC_INVALID_ARGUMENT');
  });
});

describe('IPC channel whitelist', () => {
  it('registers exactly the documented channels', () => {
    register(createStubCli().adapter);

    expect([...registered.keys()].sort()).toEqual([...CHANNELS].sort());
  });

  it('does not register or dispatch unknown channels', async () => {
    register(createStubCli().adapter);

    expect(registered.has('skillink:not-a-channel')).toBe(false);
    await expect(
      invokeChannel('skillink:not-a-channel', trustedEvent()),
    ).rejects.toThrow(/No IPC handler registered/);
  });
});

describe('IPC success path', () => {
  it('passes a valid request through to the CLI', async () => {
    const state = { active: 'C:/control-plane', packs: [] };
    const { adapter, invoke } = createStubCli(() => state);
    register(adapter);

    await expect(
      invokeChannel('skillink:control-plane-list', trustedEvent()),
    ).resolves.toBe(state);
    expect(invoke).toHaveBeenCalledWith([
      'control-plane',
      'list',
      '--json',
    ]);
  });

  it('maps a validated request to CLI arguments', async () => {
    const lock = { packages: {} };
    const { adapter, invoke } = createStubCli(() => lock);
    register(adapter);

    await expect(
      invokeChannel('skillink:route-add', trustedEvent(), {
        targetId: 't1',
        name: 'demo',
        requested: '1.0.0',
      }),
    ).resolves.toBe(lock);
    expect(invoke).toHaveBeenCalledWith([
      'route',
      'add',
      't1',
      'demo@1.0.0',
      '--json',
    ]);
  });

  it('returns the app version from the app-version channel', async () => {
    const { adapter } = createStubCli();
    register(adapter);

    await expect(
      invokeChannel('skillink:app-version', trustedEvent()),
    ).resolves.toEqual({ name: 'skillink', version: '1.1.0' });
  });

  it('returns undefined for commands without a report', async () => {
    const { adapter, invoke } = createStubCli();
    register(adapter);

    await expect(
      invokeChannel('skillink:language-use', trustedEvent(), {
        locale: 'zh-CN',
      }),
    ).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledWith(['locale', 'use', 'zh-CN']);
  });
});

describe('IPC error envelope', () => {
  it('maps an unexpected failure to a generic UNKNOWN error', async () => {
    const { adapter } = createStubCli(() => {
      throw new Error('ENOENT: C:/secret/control-plane.json');
    });
    register(adapter);

    const failure = await failureOf(
      'skillink:control-plane-list',
      trustedEvent(),
    );

    expect(failure).toBeInstanceOf(IpcError);
    expect(failure.code).toBe('UNKNOWN');
    expect(failure.message).toBe('An unexpected error occurred. (UNKNOWN)');
    expect(failure.message).not.toContain('ENOENT');
  });

  it('keeps the CLI error mapping', async () => {
    const { adapter } = createStubCli(() => {
      throw new CliCommandError({
        code: 'LANGUAGE_PACK_INVALID',
        message: 'Invalid language pack.',
        exitCode: 1,
      });
    });
    register(adapter);

    const failure = await failureOf(
      'skillink:language-install',
      trustedEvent(),
      { path: 'C:/pack.json' },
    );

    expect(failure.message).toBe('Invalid language pack.');
  });
});
