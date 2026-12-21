import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import { sampleRuleSet } from "@peng/shared";
import { OPA_GATEWAY, OpaGateway } from "../src/opa-gateway/opa-gateway.js";
import { OpaSyncService } from "../src/opa-gateway/opa-sync.service.js";
import { draftNames } from "../src/rego-compiler/naming.js";
import { startTestOpa, startTestStack, TestStack } from "./support/stack.js";
import { createTestApp } from "./support/app.js";
import { liveWorkspace } from "./support/fixtures.js";

const goldOrder = { customer: { tier: "gold" }, order: { total: 600 } };

describe("OPA sync", () => {
  let stack: TestStack;
  let app: INestApplication;
  let opa: OpaGateway;
  let sync: OpaSyncService;

  beforeAll(async () => {
    stack = await startTestStack();
    app = await createTestApp(stack);
    opa = app.get(OPA_GATEWAY);
    sync = app.get(OpaSyncService);
  });
  afterAll(async () => {
    await app?.close();
    await stack?.stop();
  });

  const decide = (w: Awaited<ReturnType<typeof liveWorkspace>>, on = app) =>
    request(on.getHttpServer()).post(`/v1/decide/${w.policyKey}`).set("Authorization", `Bearer ${w.apiKey}`).send({ input: goldOrder });

  it("recovers after an OPA restart without failing a decision", async () => {
    const w = await liveWorkspace(app, "restart-me");
    expect((await decide(w)).body.allowed).toBe(true);
    await stack.killOpa();
    await stack.startOpa(); // a fresh OPA has no policies
    const res = await decide(w);
    expect(res.status).toBe(200);
    expect(res.body.allowed).toBe(true);
  });

  it("two copies, each with its own OPA: a publish on one is used by the other at once", async () => {
    const otherOpa = await startTestOpa();
    const other = await createTestApp(stack, { OPA_URL: otherOpa.url, OPA_TOKEN: otherOpa.token });
    try {
      const w = await liveWorkspace(app, "two-copies");
      expect((await decide(w, other)).body.outcomes).toEqual({ discount: 15 });

      const v2 = sampleRuleSet();
      v2.rules[0].result.outcomes.discount = 20;
      await w.ws(w.agent.put(`/api/policies/${w.policyId}/draft`)).send({ ruleSet: v2 });
      await w.ws(w.agent.post(`/api/policies/${w.policyId}/publish`)).send({});

      const res = await decide(w, other);
      expect(res.body).toMatchObject({ outcomes: { discount: 20 }, policy: { version: 2 } });
    } finally {
      await other.close();
      await otherOpa.kill();
    }
  });

  it("sweeps Try-it drafts unused for over an hour", async () => {
    const [fresh, stale] = [draftNames("sweep1", "fresh1"), draftNames("sweep1", "stale1")];
    for (const d of [fresh, stale]) await opa.upsertPolicy(d.policyId, `package ${d.packageName}\nimport rego.v1\nx := 1\n`);
    sync.markDraftUsed(fresh.policyId);
    sync.markDraftUsed(stale.policyId, Date.now() - 61 * 60_000);

    await sync.sweepDrafts();
    expect(await opa.listPolicyIds("t_sweep1/")).toEqual([fresh.policyId]);
  });
});
