// Protects #4512: a background child task (and any cold start) must reach the native
// runtime with its saved effort / Fast, normalized against the route it actually starts
// on. Codex captures first-turn options at creation, so normalizing only during the
// later bridge hydration cannot fix the first request. Both the creation options and
// the bridge hydration in bootstrapSession call this production function.
import { describe, expect, it, vi } from 'vitest';
import type { ProviderView } from '@cindy/model-providers';
const auth = vi.hoisted(() => ({ codexOAuth: true }));
vi.mock('../maker-host/auth-adapters.js', () => ({ readClaudeApiKey: () => null,
  desktopCodexAuthAdapter: { hasCodexOAuthLoginReadOnly: () => auth.codexOAuth } }));
vi.mock('../maker-host/claude-credentials-store.js', () => ({ hasClaudeAiOAuth: () => false }));
vi.mock('../maker-host/provider-route.js', () => ({ gatewayDefaultRouteDecision: () => null }));
vi.mock('../maker-host/model-context-limit-store.js', () => ({ readModelContextLimit: () => null }));
import { resolveDesktopModelContextProviderId } from '../maker-host/model-context-settings.js';
import { normalizeRuntimeAxesForStartRoute } from '../maker-ipc/sessionRuntimeControl.js';

type Axes = { effort: 'low' | 'medium' | 'high' | null; fastMode: boolean | 'ultrafast' };
interface ModelShape {
  efforts?: string[];
  effortsUnknown?: boolean;
  supportsFastMode?: boolean;
  supportsUltrafastMode?: boolean;
}

// openai / custom carry the model under test; xd is the gateway an implicit codex
// route falls back to without a subscription, and it only offers `low`.
function catalog(shape: ModelShape = {}): ProviderView[] {
  const efforts = shape.efforts ?? ['medium', 'high'];
  return ['openai', 'xd', 'custom'].map(id => ({
    id, routing: { codex: {} },
    models: { codex: [{ id: 'gpt-6-astra',
      efforts: id === 'xd' ? ['low'] : efforts,
      defaultEffort: id === 'xd' ? 'low' : efforts[0],
      supportsFastMode: shape.supportsFastMode ?? true,
      supportsUltrafastMode: shape.supportsUltrafastMode ?? false,
      ...(shape.effortsUnknown && id !== 'xd' ? { effortsUnknown: true } : {}) }] },
  })) as unknown as ProviderView[];
}

function normalize(axes: Axes, opts: { shape?: ModelShape; providerId?: string | null; remote?: boolean;
  agentKind?: 'codex' | null; model?: string } = {}) {
  const providers = catalog(opts.shape);
  const providerId = opts.providerId === undefined ? 'openai' : opts.providerId;
  return normalizeRuntimeAxesForStartRoute({
    providers,
    agentKind: opts.agentKind === undefined ? 'codex' : opts.agentKind,
    model: opts.model ?? 'gpt-6-astra',
    remote: opts.remote ?? false,
    resolveProviderId: agentKind => resolveDesktopModelContextProviderId(
      { providers } as never, agentKind, providerId, opts.model ?? 'gpt-6-astra'),
    axes,
  });
}

describe('start-route runtime axes for background children and cold starts', () => {
  it.each([
    ['saved medium + Fast survive', { effort: 'medium', fastMode: true }, {}, { effort: 'medium', fastMode: true }],
    ['saved high + Fast survive', { effort: 'high', fastMode: true }, {}, { effort: 'high', fastMode: true }],
    ['absent effort reports the model default for bridge hydration', { effort: null, fastMode: false }, {}, { effort: 'medium', fastMode: false }],
    ['fixed-effort model drops historical effort', { effort: 'high', fastMode: false }, { efforts: [] }, { effort: null, fastMode: false }],
    ['historical effort maps to the nearest supported level', { effort: 'high', fastMode: false }, { efforts: ['low', 'medium'] }, { effort: 'low', fastMode: false }],
    ['unsupported Fast is dropped', { effort: 'high', fastMode: true }, { supportsFastMode: false }, { effort: 'high', fastMode: false }],
    ['unsupported Ultrafast is dropped', { effort: 'high', fastMode: 'ultrafast' }, {}, { effort: 'high', fastMode: false }],
    ['supported Ultrafast survives', { effort: 'high', fastMode: 'ultrafast' }, { supportsUltrafastMode: true }, { effort: 'high', fastMode: 'ultrafast' }],
    // effortsUnknown: `efforts: []` is a placeholder, not a fixed-effort model (#5535).
    ['undeclared custom effort list keeps explicit effort', { effort: 'low', fastMode: false }, { efforts: [], effortsUnknown: true }, { effort: 'low', fastMode: false }],
  ] as const)('%s', (_name, axes, shape, expected) => {
    expect(normalize(axes as Axes, { shape: shape as ModelShape })).toEqual(expected);
  });

  it('judges the provider each attempt actually starts on', () => {
    // A provider group moving to another computer changes the provider; the
    // caller re-normalizes from the requested values, so `low` on xd does not stick.
    expect(normalize({ effort: 'high', fastMode: true }, { providerId: 'xd' }))
      .toEqual({ effort: 'low', fastMode: true });
    expect(normalize({ effort: 'high', fastMode: true }, { providerId: 'openai' }))
      .toEqual({ effort: 'high', fastMode: true });
  });

  it.each([true, false])('resolves the implicit route like startup does (subscription=%s)', loggedIn => {
    auth.codexOAuth = loggedIn;
    try {
      expect(normalize({ effort: 'high', fastMode: false }, { providerId: null, shape: { efforts: [] } }))
        .toEqual({ effort: loggedIn ? null : 'low', fastMode: false });
    } finally { auth.codexOAuth = true; }
  });

  it.each([
    ['SSH host or agent on another computer', { remote: true }],
    ['plugin engine', { agentKind: null }],
    ['model missing from this catalog', { model: 'not-in-catalog' }],
  ] as const)('leaves %s to the side that owns the catalog', (_name, opts) => {
    expect(normalize({ effort: 'high', fastMode: true }, { ...opts, shape: { efforts: [], supportsFastMode: false } }))
      .toBeNull();
  });
});
