import ZAI from 'z-ai-web-dev-sdk';

/**
 * Creates the built-in Z.ai client.
 *
 * - Serverless (Vercel): the function bundle has no writable project config
 *   file, so the platform config is injected through the `ZAI_CONFIG_JSON`
 *   secret (same JSON shape as `.z-ai-config`).
 * - Local / sandbox: falls back to the SDK's own file discovery
 *   (.z-ai-config in cwd / home / /etc).
 *
 * External deployments (Vercel) cannot reach internal-api.z.ai directly, so
 * `ZAI_RELAY_BASE_URL` can point the SDK at the preview-network relay
 * (/api/engine/relay) which forwards calls into the engine transparently.
 */
type ZaiClient = Awaited<ReturnType<typeof ZAI.create>>;

export async function createZai(): Promise<ZaiClient> {
  const injected = process.env.ZAI_CONFIG_JSON;
  if (injected) {
    try {
      const config = JSON.parse(injected) as Record<string, string>;
      const relayBase = (process.env.ZAI_RELAY_BASE_URL ?? '').trim().replace(/\/+$/, '');
      if (relayBase && config.baseUrl) {
        config = { ...config, baseUrl: relayBase };
      }
      const Constructible = ZAI as unknown as {
        new (cfg: Record<string, string>): ZaiClient;
      };
      return new Constructible(config);
    } catch {
      // malformed secret — fall through to file discovery
    }
  }
  return ZAI.create();
}
