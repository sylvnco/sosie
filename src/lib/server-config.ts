import { z } from "zod";

/**
 * What the server will really do with a request that has no key, so the UI never
 * promises something the server refuses (GET /api/config).
 */
export const ServerConfigSchema = z.object({
  /** Requests without a visitor key are billed to the server's FAL_KEY. */
  serverKey: z.boolean(),
  /** Demo mode: replays the demo preset, never calls fal.ai. */
  mock: z.boolean(),
});
export type ServerConfig = z.infer<typeof ServerConfigSchema>;

export function serverConfig(env: Record<string, string | undefined>): ServerConfig {
  return { serverKey: env.SOSIE_ALLOW_SERVER_KEY === "1" && !!env.FAL_KEY, mock: env.SOSIE_MOCK === "1" };
}

/**
 * Whether a paid call (a shoot, the script writer, training, a clone) can leave: a key
 * in this browser, or a server that lends its own, and never a demo server (it doesn't
 * call fal.ai). Until the server says, a key in this browser is enough to try.
 */
export function canPay(storedKey: string, config: ServerConfig | null): boolean {
  if (!config) return !!storedKey;
  return !config.mock && (!!storedKey || config.serverKey);
}

/** The line under a paid button that can't leave yet. */
export const keyLine = (verb: string, mock: boolean) => (mock ? "This demo server never calls fal.ai." : `Add your fal.ai key to ${verb}`);

/** The one sentence under the key field: whose key pays when it's empty. Null while unknown. */
export function emptyKeyHelp(config: ServerConfig | null): string | null {
  if (!config) return null;
  if (config.mock) return "Demo mode never calls fal.ai, key or not. Run Sosie yourself to use one.";
  if (config.serverKey) return "Leave it empty to use this server's own key.";
  return "This server doesn't lend a key: add yours to shoot.";
}
