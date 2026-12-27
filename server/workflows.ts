import crypto from 'node:crypto';
import type { ProviderId, Workflow, WorkflowStep } from '../src/types.js';
import type { SqliteStore } from './db.js';
import type { ProviderRegistry } from './providers/registry.js';

/**
 * Durable multi-agent workflow orchestrator:
 * Step 1 (Agent A): Plan -> Step 2 (Agent B): Code -> Step 3 (Agent C): Test -> Step 4: User Approval
 * Every transition persists in SQLite so retries, cancellations, and restarts stay consistent.
 */
export class WorkflowEngine {
  private readonly store: SqliteStore;
  private readonly registry: ProviderRegistry;
  private readonly onUpdate: (wf: Workflow) => void;
  private readonly cancelled = new Set<string>();

  constructor(
    store: SqliteStore,
    registry: ProviderRegistry,
    onUpdate: (wf: Workflow) => void,
  ) {
    this.store = store;
    this.registry = registry;
    this.onUpdate = onUpdate;
  }

  create(params: {
    projectId: string;
    cwd: string;
    title: string;
    goal: string;
    planProvider: ProviderId;
    codeProvider: ProviderId;
    testProvider: ProviderId;
  }): Workflow {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const steps: WorkflowStep[] = [
      {
        id: crypto.randomUUID(),
        workflowId: id,
        orderIndex: 0,
        role: 'plan',
        title: 'Plan architecture & steps',
        providerId: params.planProvider,
        status: 'pending',
        attempts: 0,
        maxRetries: 2,
        output: '',
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        workflowId: id,
        orderIndex: 1,
        role: 'code',
        title: 'Implement code changes',
        providerId: params.codeProvider,
        status: 'pending',
        attempts: 0,
        maxRetries: 2,
        output: '',
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        workflowId: id,
        orderIndex: 2,
        role: 'test',
        title: 'Verify & run tests',
        providerId: params.testProvider,
        status: 'pending',
        attempts: 0,
        maxRetries: 2,
        output: '',
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        workflowId: id,
        orderIndex: 3,
        role: 'approve',
        title: 'User final approval',
        providerId: params.planProvider,
        status: 'pending',
        attempts: 0,
        maxRetries: 0,
        output: '',
        updatedAt: now,
      },
    ];

    const wf: Workflow = {
      id,
      projectId: params.projectId,
      title: params.title.trim() || params.goal.slice(0, 48),
      goal: params.goal.trim(),
      cwd: params.cwd,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      steps,
    };
    this.store.upsertWorkflow(wf);
    this.emit(wf.id);
    void this.runFromNextPending(wf.id);
    return wf;
  }

  private emit(workflowId: string): void {
    const wf = this.store.getWorkflow(workflowId);
    if (wf) this.onUpdate(wf);
  }

  cancel(workflowId: string): Workflow | undefined {
    const wf = this.store.getWorkflow(workflowId);
    if (!wf) return undefined;
    this.cancelled.add(workflowId);
    this.registry.stop(`wf:${workflowId}`);
    const now = new Date().toISOString();
    wf.status = 'cancelled';
    wf.updatedAt = now;
    for (const s of wf.steps) {
      if (s.status === 'pending' || s.status === 'running' || s.status === 'waiting_approval') {
        s.status = 'cancelled';
        s.updatedAt = now;
      }
    }
    this.store.upsertWorkflow(wf);
    this.emit(wf.id);
    return wf;
  }

  decideApproval(workflowId: string, approved: boolean): Workflow | undefined {
    const wf = this.store.getWorkflow(workflowId);
    if (!wf) return undefined;
    const approveStep = wf.steps.find((s) => s.role === 'approve');
    if (!approveStep || approveStep.status !== 'waiting_approval') return wf;

    const now = new Date().toISOString();
    approveStep.status = approved ? 'completed' : 'cancelled';
    approveStep.output = approved ? 'Approved by user.' : 'Rejected by user.';
    approveStep.updatedAt = now;
    wf.status = approved ? 'completed' : 'cancelled';
    wf.updatedAt = now;
    this.store.upsertWorkflow(wf);
    this.emit(wf.id);
    return wf;
  }

  retry(workflowId: string): Workflow | undefined {
    const wf = this.store.getWorkflow(workflowId);
    if (!wf) return undefined;
    this.cancelled.delete(workflowId);
    const now = new Date().toISOString();
    for (const s of wf.steps) {
      if (s.status === 'failed' || s.status === 'cancelled') {
        s.status = 'pending';
        s.error = undefined;
        s.updatedAt = now;
      }
    }
    wf.status = 'pending';
    wf.updatedAt = now;
    this.store.upsertWorkflow(wf);
    this.emit(wf.id);
    void this.runFromNextPending(wf.id);
    return wf;
  }

  private buildStepPrompt(wf: Workflow, step: WorkflowStep): string {
    const prior = wf.steps
      .filter((s) => s.orderIndex < step.orderIndex && s.output)
      .map((s) => `## ${s.role.toUpperCase()} output:\n${s.output.slice(0, 2000)}`)
      .join('\n\n');

    if (step.role === 'plan') {
      return `You are the PLANNING agent. Produce a concise step-by-step plan (do not modify files) for:\n\n${wf.goal}`;
    }
    if (step.role === 'code') {
      return `You are the CODING agent. Implement the goal following the plan below.\n\nGoal: ${wf.goal}\n\n${prior}`;
    }
    return `You are the TESTING agent. Review changes and verify tests/build for:\n\nGoal: ${wf.goal}\n\n${prior}`;
  }

  private async runFromNextPending(workflowId: string): Promise<void> {
    const wf = this.store.getWorkflow(workflowId);
    if (!wf || this.cancelled.has(workflowId)) return;

    const nextStep = wf.steps.find((s) => s.status === 'pending');
    if (!nextStep) {
      wf.status = 'completed';
      wf.updatedAt = new Date().toISOString();
      this.store.upsertWorkflow(wf);
      this.emit(wf.id);
      return;
    }

    if (nextStep.role === 'approve') {
      nextStep.status = 'waiting_approval';
      nextStep.updatedAt = new Date().toISOString();
      wf.status = 'waiting_approval';
      wf.updatedAt = nextStep.updatedAt;
      this.store.upsertWorkflow(wf);
      this.emit(wf.id);
      return;
    }

    nextStep.status = 'running';
    nextStep.attempts += 1;
    nextStep.error = undefined;
    nextStep.updatedAt = new Date().toISOString();
    wf.status = 'running';
    wf.updatedAt = nextStep.updatedAt;
    this.store.upsertWorkflow(wf);
    this.emit(wf.id);

    const adapter = this.registry.getAdapter(nextStep.providerId);
    const providerStatus = this.registry.getStatus(nextStep.providerId);
    const prompt = this.buildStepPrompt(wf, nextStep);
    let collected = '';
    let errorMsg = '';

    await new Promise<void>((resolve) => {
      void adapter.send({
        threadId: `wf:${wf.id}`,
        turnId: nextStep.id,
        cwd: wf.cwd,
        prompt,
        executablePath: providerStatus?.path,
        emit: (ev) => {
          if (this.cancelled.has(wf.id)) {
            if (ev.type === 'done') resolve();
            return;
          }
          if (ev.type === 'text_delta') {
            collected += ev.delta;
            nextStep.output = collected.slice(-12000);
            nextStep.updatedAt = new Date().toISOString();
            this.store.upsertWorkflowStep(nextStep);
            this.emit(wf.id);
          } else if (ev.type === 'error') {
            errorMsg = `${ev.kind}: ${ev.message}`;
          } else if (ev.type === 'done') {
            if (this.cancelled.has(wf.id)) {
              resolve();
              return;
            }
            const now = new Date().toISOString();
            if (ev.failed) {
              nextStep.status = 'failed';
              nextStep.error = errorMsg || `Exited with code ${ev.exitCode}`;
              nextStep.updatedAt = now;
              const currentWf = this.store.getWorkflow(wf.id);
              if (currentWf) {
                currentWf.status = 'failed';
                currentWf.updatedAt = now;
                this.store.upsertWorkflow(currentWf);
              }
              this.store.upsertWorkflowStep(nextStep);
              this.emit(wf.id);
              resolve();
              return;
            }
            nextStep.status = 'completed';
            nextStep.output = collected || '(completed with no output)';
            nextStep.updatedAt = now;
            this.store.upsertWorkflowStep(nextStep);
            this.emit(wf.id);
            resolve();
          }
        },
      });
    });

    const refreshed = this.store.getWorkflow(wf.id);
    if (refreshed && refreshed.status === 'running' && !this.cancelled.has(wf.id)) {
      await this.runFromNextPending(wf.id);
    }
  }
}
