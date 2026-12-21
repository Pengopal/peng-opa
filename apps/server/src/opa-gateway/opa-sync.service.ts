import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { KeyedLock } from "../common/keyed-lock.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { OPA_GATEWAY, OpaGateway } from "./opa-gateway.js";

const SWEEP_EVERY_MS = 10 * 60_000;
const DRAFT_TTL_MS = 60 * 60_000;

/** The live version a decision must be made with, as just read from the database. */
export interface LiveVersion {
  id: string;
  policyId: string;
  number: number;
}

/**
 * Keeps this copy's OPA on the versions the database says are live. Each running copy of the server has
 * its own OPA, so a policy is loaded when a decision first needs it, and again when its live version has
 * moved on (published here or by another copy). Nothing runs on a timer against the database: an idle
 * server leaves it alone, so a serverless Postgres can go to sleep.
 */
@Injectable()
export class OpaSyncService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly loaded = new Map<string, LiveVersion>();
  private readonly lock = new KeyedLock();
  private readonly draftsUsedAt = new Map<string, number>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OPA_GATEWAY) private readonly opa: OpaGateway,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.sweepDrafts().catch(() => undefined), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  /** Load `live` into OPA unless it, or a newer version of the same policy, is already there. */
  async ensureLive(opaPolicyId: string, live: LiveVersion): Promise<void> {
    if (this.isLoaded(opaPolicyId, live)) return;
    await this.lock.run(opaPolicyId, async () => {
      if (this.isLoaded(opaPolicyId, live)) return;
      const { rego } = await this.prisma.unscoped.policyVersion.findUniqueOrThrow({ where: { id: live.id }, select: { rego: true } });
      await this.opa.upsertPolicy(opaPolicyId, rego);
      this.loaded.set(opaPolicyId, live);
    });
  }

  /** OPA may no longer hold what was loaded (it restarted, or a publish failed part-way): load it again next time. */
  forget(opaPolicyId: string) {
    this.loaded.delete(opaPolicyId);
  }

  /** Record that a Try-it draft module was just used, so the sweep keeps it for an hour. */
  markDraftUsed(opaPolicyId: string, at = Date.now()) {
    this.draftsUsedAt.set(opaPolicyId, at);
  }

  /** Remove Try-it drafts unused for an hour. */
  async sweepDrafts(now = Date.now()): Promise<void> {
    for (const [id, usedAt] of this.draftsUsedAt) {
      if (now - usedAt < DRAFT_TTL_MS) continue;
      await this.opa.deletePolicy(id);
      this.draftsUsedAt.delete(id);
    }
  }

  private isLoaded(opaPolicyId: string, live: LiveVersion): boolean {
    const have = this.loaded.get(opaPolicyId);
    // Version numbers only grow, so a request that read the previous version never puts it back.
    return !!have && have.policyId === live.policyId && have.number >= live.number;
  }
}
