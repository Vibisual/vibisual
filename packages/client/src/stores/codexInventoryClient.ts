import type { CodexInventory, CodexSkillsInventory } from '@vibisual/shared';

export type CodexPaneInventory = CodexSkillsInventory & Partial<CodexInventory>;

/** Agent identity and its current project both belong to an inventory request. */
export function codexInventoryScopeKey(state: {
  agentProjects: Record<string, string>;
  activeProject: string | null;
}, agentId?: string | null): string {
  return JSON.stringify([agentId ?? null, (agentId ? state.agentProjects[agentId] : undefined) ?? state.activeProject]);
}

interface PendingInventory {
  promise: Promise<CodexPaneInventory | null>;
  isCurrent: () => boolean;
  queuedForce?: Promise<CodexPaneInventory | null>;
}

/** Coalesce each scope independently; an explicit reload follows any pending read. */
export class CodexInventoryClient {
  private readonly pending = new Map<string, PendingInventory>();

  constructor(private readonly section: 'all' | 'skills') {}

  refresh(scope: string, agentId: string | undefined, force: boolean, isCurrent: () => boolean): Promise<CodexPaneInventory | null> {
    let pending = this.pending.get(scope);
    if (pending && !pending.isCurrent()) {
      this.pending.delete(scope);
      pending = undefined;
    }
    if (pending?.queuedForce) return pending.queuedForce;
    if (pending) {
      if (!force) return pending.promise;
      const owner = pending;
      // The queued caller keeps watching ownership after the initial caller settles.
      pending.isCurrent = isCurrent;
      pending.queuedForce = pending.promise.then(() => this.start(scope, agentId, true, isCurrent)).finally(() => {
        // An invalidated queued request never replaces its original reservation.
        if (this.pending.get(scope) === owner) this.pending.delete(scope);
      });
      return pending.queuedForce;
    }
    return this.start(scope, agentId, force, isCurrent);
  }

  private start(scope: string, agentId: string | undefined, force: boolean, isCurrent: () => boolean): Promise<CodexPaneInventory | null> {
    // The server resolves cwd from agentId when this deferred request actually starts.
    if (!isCurrent()) return Promise.resolve(null);
    const promise = this.read(agentId, force).finally(() => {
      const pending = this.pending.get(scope);
      // Keep a queued reload reserved while consumers publish the initial result.
      if (pending?.promise === promise && !pending.queuedForce) this.pending.delete(scope);
    });
    this.pending.set(scope, { promise, isCurrent });
    return promise;
  }

  private async read(agentId: string | undefined, force: boolean): Promise<CodexPaneInventory | null> {
    try {
      const query = new URLSearchParams();
      if (agentId) query.set('agentId', agentId);
      if (this.section === 'skills') query.set('section', 'skills');
      const reload = force || this.section === 'all';
      const url = `/api/codex-inventory${reload ? '/refresh' : ''}${query.size ? '?' + query : ''}`;
      const response = await fetch(url, { method: reload ? 'POST' : 'GET' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const inventory = await response.json() as CodexPaneInventory;
      const fields = this.section === 'skills' ? ['skills'] : ['skills', 'mcpServers', 'plugins', 'hooks', 'agentsDocs'];
      if (!inventory || typeof inventory.checkedAt !== 'number'
        || !fields.every(field => Array.isArray(inventory[field as keyof CodexInventory]))) {
        throw new Error('Invalid Codex inventory response');
      }
      return inventory;
    } catch (error) {
      return this.section === 'skills'
        ? { skills: [], checkedAt: 0, errors: { skills: error instanceof Error ? error.message : String(error) } }
        : null;
    }
  }
}

export const codexInventoryClient = new CodexInventoryClient('all');
export const codexSkillsClient = new CodexInventoryClient('skills');
