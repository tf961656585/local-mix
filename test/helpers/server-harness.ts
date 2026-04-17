import type { AddressInfo } from "node:net";
import type { LocalMixConfig, UpstreamApi } from "../../src/config/types.js";
import type { SlotName } from "../../src/domain/slot.js";
import { createServer } from "../../src/server/create-server.js";
import { createLogger } from "../../src/logging/logger.js";

function randomEnvName(slot: SlotName): string {
  return `LOCAL_MIX_TEST_${slot.toUpperCase()}_${Math.random().toString(36).slice(2)}`;
}

export async function createHarness(options: {
  upstreamBaseUrl: string;
  slotModels?: Partial<Record<SlotName, string>>;
  slotApis?: Partial<Record<SlotName, UpstreamApi>>;
}): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
  envKeys: Record<SlotName, string>;
}> {
  const envKeys = {
    opus: randomEnvName("opus"),
    sonnet: randomEnvName("sonnet"),
    haiku: randomEnvName("haiku"),
  };

  process.env[envKeys.opus] = "upstream-opus-key";
  process.env[envKeys.sonnet] = "upstream-sonnet-key";
  process.env[envKeys.haiku] = "upstream-haiku-key";

  const config: LocalMixConfig = {
    server: {
      host: "127.0.0.1",
      port: 0,
    },
    slots: {
      opus: {
        upstream_api: options.slotApis?.opus ?? "anthropic_messages",
        base_url: options.upstreamBaseUrl,
        model: options.slotModels?.opus ?? "upstream-opus-model",
        api_key_env: envKeys.opus,
      },
      sonnet: {
        upstream_api: options.slotApis?.sonnet ?? "anthropic_messages",
        base_url: options.upstreamBaseUrl,
        model: options.slotModels?.sonnet ?? "upstream-sonnet-model",
        api_key_env: envKeys.sonnet,
      },
      haiku: {
        upstream_api: options.slotApis?.haiku ?? "anthropic_messages",
        base_url: options.upstreamBaseUrl,
        model: options.slotModels?.haiku ?? "upstream-haiku-model",
        api_key_env: envKeys.haiku,
      },
    },
  };

  const server = createServer(config, createLogger());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    envKeys,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      }),
  };
}
