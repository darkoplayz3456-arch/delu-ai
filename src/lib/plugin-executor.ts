import { PLUGINS, type PluginAction, type PluginDef } from './plugins';
import { db } from './db';
import {
  connectorProviderForPlugin,
  connectorTokenField,
  ensureFreshToken,
  PROVIDERS,
} from './connectors';

/**
 * Executes a plugin action with the user's stored credentials:
 * substitute {{placeholders}} (params + key fields), inject auth, fetch,
 * and return a compact text result for the agent.
 */

export interface PluginCallResult {
  ok: boolean;
  status?: number;
  output: string;
}

const MAX_OUTPUT = 12_000;
const TIMEOUT_MS = 30_000;

function substitute(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, name: string) => {
    const v = values[name];
    return v === undefined || v === null ? full : String(v);
  });
}

function findPlugin(id: string): PluginDef | undefined {
  return PLUGINS.find((p) => p.id === id.toLowerCase());
}

function findAction(plugin: PluginDef, id: string): PluginAction | undefined {
  return plugin.actions.find((a) => a.id === id.toLowerCase());
}

function applyAuth(
  plugin: PluginDef,
  keys: Record<string, string>,
  headers: Record<string, string>,
  url: URL,
): void {
  switch (plugin.auth) {
    case 'bearer': {
      const token = Object.values(keys)[0] ?? '';
      const prefix = plugin.authPrefix === undefined ? 'Bearer' : plugin.authPrefix;
      headers.authorization = prefix ? `${prefix} ${token}` : token;
      break;
    }
    case 'api_key_header': {
      const token = Object.values(keys)[0] ?? '';
      headers[plugin.authHeaderName ?? 'X-Api-Key'] = token;
      break;
    }
    case 'api_key_query': {
      const token = Object.values(keys)[0] ?? '';
      url.searchParams.set(plugin.authQueryName ?? 'api_key', token);
      break;
    }
    case 'query_all': {
      for (const [name, value] of Object.entries(keys)) url.searchParams.set(name, value);
      break;
    }
    case 'basic': {
      // Fields in order: user-ish, then secret-ish (plugin declares them).
      const fieldNames = plugin.fields.map((x) => x.name);
      const user = fieldNames.map((n) => keys[n]).find((v) => v !== undefined) ?? '';
      const rest = fieldNames.filter((n) => keys[n] === undefined);
      void rest;
      // Build "user:pass" from all non-empty fields joined properly:
      const ordered = fieldNames.map((n) => keys[n] ?? '').filter(Boolean);
      headers.authorization = `Basic ${Buffer.from(ordered.join(':')).toString('base64')}`;
      void user;
      break;
    }
    case 'custom': {
      for (const [name, template] of Object.entries(plugin.authHeaders ?? {})) {
        headers[name] = substitute(template, keys);
      }
      break;
    }
    case 'none':
    default:
      break;
  }
}

export async function loadUserPluginKeys(
  userId: string,
  pluginId: string,
): Promise<{ keys: Record<string, string>; enabled: boolean } | null> {
  try {
    const row = await db.pluginKey.findUnique({
      where: { userId_pluginId: { userId, pluginId } },
    });
    if (!row || !row.enabled) return null;
    const keys = JSON.parse(row.keysJson) as Record<string, string>;
    return { keys, enabled: row.enabled };
  } catch {
    return null;
  }
}

export async function listEnabledPlugins(userId: string): Promise<PluginDef[]> {
  try {
    const rows = await db.pluginKey.findMany({ where: { userId, enabled: true } });
    const enabled = new Set(rows.map((r) => r.pluginId));
    // OAuth-connected providers unlock their plugins with ZERO pasted keys.
    const connected = new Set<string>();
    try {
      const accounts = await db.connectedAccount.findMany({
        where: { userId },
        select: { provider: true },
      });
      for (const a of accounts) connected.add(a.provider);
    } catch {
      /* stale client without the model — connector plugins stay hidden */
    }
    // Keyless plugins are ALWAYS available (they need no credential).
    return PLUGINS.filter((p) => {
      if (p.auth === 'none' || enabled.has(p.id)) return true;
      const provider = connectorProviderForPlugin(p.id);
      return Boolean(provider && connected.has(provider));
    });
  } catch {
    return PLUGINS.filter((p) => p.auth === 'none');
  }
}

export async function callPlugin(
  userId: string,
  pluginId: string,
  actionId: string,
  params: Record<string, unknown> = {},
): Promise<PluginCallResult> {
  const plugin = findPlugin(pluginId);
  if (!plugin) return { ok: false, output: `Unknown plugin "${pluginId}". Available ids: ${PLUGINS.slice(0, 20).map((p) => p.id).join(', ')}… (see Settings → Plugins)` };
  const action = findAction(plugin, actionId);
  if (!action) {
    return {
      ok: false,
      output: `Unknown action "${actionId}" for ${plugin.name}. Available: ${plugin.actions.map((a) => a.id).join(', ')}`,
    };
  }

  let keys: Record<string, string> = {};
  /** Set when the token came from a one-click connected OAuth account. */
  let usedConnectedLabel: string | null = null;
  if (plugin.auth !== 'none') {
    const stored = await loadUserPluginKeys(userId, plugin.id);
    keys = stored?.keys ?? {};
    let missing = plugin.fields.filter((x) => !keys[x.name] || !String(keys[x.name]).trim());
    if (missing.length) {
      // ZERO-SECRETS fallback: for connector-backed plugins (github / gmail /
      // google_*) the platform's OAuth account can supply the token — the user
      // never pastes a credential. ensureFreshToken auto-refreshes Google
      // tokens server-side using the platform's own client secret.
      const provider = connectorProviderForPlugin(plugin.id);
      if (provider) {
        const tokenField = connectorTokenField(provider);
        if (missing.some((x) => x.name === tokenField)) {
          const fresh = await ensureFreshToken(userId, provider);
          if (fresh) {
            keys = { ...keys, [tokenField]: fresh.accessToken };
            usedConnectedLabel = PROVIDERS[provider].label;
            missing = plugin.fields.filter((x) => !keys[x.name] || !String(keys[x.name]).trim());
          }
        }
      }
    }
    if (missing.length) {
      const provider = connectorProviderForPlugin(plugin.id);
      const connectorHint = provider
        ? ` — or connect it with ONE click in Settings → Plugins → Connected accounts (OAuth: nothing to paste)`
        : '';
      return {
        ok: false,
        output: `${plugin.name} is not connected yet. Ask the user to open Settings → Plugins → ${plugin.name} and save their API key${plugin.fields.length ? ` (${plugin.fields.map((x) => x.label).join(', ')})` : ''}${connectorHint}.`,
      };
    }
  }

  // Merge params (strings) with key fields for substitution.
  const values: Record<string, string> = { ...keys };
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) values[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }

  // Build URL — join base + path correctly (new URL('/x', base) would drop the base path)
  const pathOrUrl = substitute(action.path, values);
  const effectiveBase = plugin.baseUrl.includes('{{') ? substitute(plugin.baseUrl, values) : plugin.baseUrl;
  const joined = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : `${effectiveBase.replace(/\/+$/, '')}/${pathOrUrl.replace(/^\/+/, '')}`;
  let url: URL;
  try {
    url = new URL(joined);
  } catch {
    return { ok: false, output: `Invalid URL built for ${plugin.id}.${action.id}: ${joined}` };
  }

  // Determine body params (defaults: POST-family → body, GET/DELETE → query)
  const pathRefs = new Set([...action.path.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]));
  const queryKeys: string[] = [];
  const bodyEntries: [string, unknown][] = [];
  for (const [k, v] of Object.entries(params)) {
    if (pathRefs.has(k) || values[k] === undefined) continue;
    const placement = action.paramsIn?.[k] ?? (action.method === 'GET' || action.method === 'DELETE' ? 'query' : 'body');
    if (placement === 'query') queryKeys.push(k);
    else if (placement === 'body') bodyEntries.push([k, v]);
    // 'path' → consumed by template, skip
  }
  for (const k of queryKeys) url.searchParams.set(k, String(params[k]));

  // Body
  let body: string | undefined;
  const headers: Record<string, string> = { accept: 'application/json, text/plain;q=0.9, */*;q=0.5' };
  if (action.method !== 'GET' && action.method !== 'DELETE') {
    if (action.bodyTemplate !== undefined) {
      body = substitute(action.bodyTemplate, values);
      headers['content-type'] = 'application/json';
    } else if (action.formBody) {
      const form = new URLSearchParams();
      for (const [k, v] of bodyEntries) form.set(k, String(v));
      body = form.toString();
      headers['content-type'] = 'application/x-www-form-urlencoded';
    } else if (bodyEntries.length) {
      body = JSON.stringify(Object.fromEntries(bodyEntries));
      headers['content-type'] = 'application/json';
    } else {
      // GraphQL-style endpoints still want an (empty) JSON body
      body = '{}';
      headers['content-type'] = 'application/json';
    }
  }

  applyAuth(plugin, keys, headers, url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: action.method,
      headers,
      body,
      signal: controller.signal,
    });
    const raw = await res.text();
    let output: string;
    if (raw.length > MAX_OUTPUT) {
      output = raw.slice(0, MAX_OUTPUT) + '… [truncated]';
    } else {
      output = raw || '(empty response)';
    }
    // Compact pretty JSON for the agent
    try {
      const parsed = JSON.parse(raw) as unknown;
      const pretty = JSON.stringify(parsed, null, 1);
      output = (pretty.length > MAX_OUTPUT ? pretty.slice(0, MAX_OUTPUT) + '… [truncated]' : pretty) || output;
    } catch {
      /* not JSON — keep raw */
    }
    if (!res.ok) {
      return { ok: false, status: res.status, output: `HTTP ${res.status} from ${plugin.name}: ${output.slice(0, 800)}` };
    }
    const connectedNote = usedConnectedLabel
      ? `${output.endsWith('\n') ? '' : '\n'}(used your connected ${usedConnectedLabel} account)`
      : '';
    return { ok: true, status: res.status, output: `${plugin.name}.${action.id} → ${output}${connectedNote}` };
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return { ok: false, output: `${plugin.name}.${action.id} request failed: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}
