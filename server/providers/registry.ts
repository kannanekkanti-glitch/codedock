import type { ProviderId, ProviderStatus } from '../../src/types.js';
import { GenericAcpAdapter } from './acp.js';
import { createBuiltInCliAdapters } from './cli.js';
import type { ProviderAdapter } from './types.js';

export class ProviderRegistry {
  private readonly adapters: ProviderAdapter[];
  private detected = new Map<ProviderId, ProviderStatus>();

  constructor() {
    this.adapters = [...createBuiltInCliAdapters(), new GenericAcpAdapter()];
  }

  getAdapter(id: ProviderId): ProviderAdapter {
    return this.adapters.find((a) => a.id === id) ?? this.adapters[0];
  }

  async detectAll(): Promise<ProviderStatus[]> {
    const results = await Promise.all(
      this.adapters.map(async (adapter): Promise<ProviderStatus> => {
        const res = await adapter.detect();
        const status: ProviderStatus = {
          id: adapter.id,
          name: adapter.name,
          description: adapter.description,
          command: adapter.commands[0],
          installed: res.installed,
          path: res.path,
          version: res.version,
          builtIn: adapter.builtIn,
          capabilities: adapter.capabilities,
        };
        this.detected.set(adapter.id, status);
        return status;
      }),
    );
    return results;
  }

  getStatus(id: ProviderId): ProviderStatus | undefined {
    return this.detected.get(id);
  }

  getCachedStatuses(): ProviderStatus[] {
    return this.adapters
      .map((a) => this.detected.get(a.id))
      .filter((s): s is ProviderStatus => Boolean(s));
  }

  stop(threadId: string): boolean {
    let stopped = false;
    for (const adapter of this.adapters) {
      if (adapter.stop(threadId)) stopped = true;
    }
    return stopped;
  }
}
