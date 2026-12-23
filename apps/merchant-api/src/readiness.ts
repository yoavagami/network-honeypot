import type { FastifyInstance, FastifyRequest } from "fastify";
import { withMerchant } from "@honeypot/merchant-db";
import { registerReadiness, pgEvidenceStore, hostTwins, type ReadinessAdapter, type EvidenceStore } from "@honeypot/readiness-server";
import type { Deps } from "./context.js";

/**
 * Hosts the Agent Readiness module (packages/readiness-server) inside merchant-api. This adapter is the
 * only place the module touches merchant data: tenancy, sessions and verified domains. To run readiness
 * as its own service, implement the same adapter over uHoney's internal API.
 */
export function readinessAdapter(deps: Deps): ReadinessAdapter {
  return {
    adminSql: deps.admin,
    withMerchant: (merchantId, fn) => withMerchant(deps.app, merchantId, fn),
    async resolveMerchantForHost(host) {
      const [row] = await deps.admin<{ merchant_id: string }[]>`
        SELECT d.merchant_id FROM merchant_domains d JOIN merchants m USING (merchant_id)
        WHERE d.verified_at IS NOT NULL AND m.status = 'approved' AND d.host IN ${deps.admin(hostTwins(host))}
        ORDER BY (d.host = ${host}) DESC LIMIT 1`;
      return row?.merchant_id ?? null;
    },
    async merchantHosts(merchantId) {
      const rows = await deps.admin<{ host: string }[]>`SELECT host FROM merchant_domains WHERE merchant_id = ${merchantId} AND verified_at IS NOT NULL ORDER BY host`;
      return rows.map((r) => r.host);
    },
    merchantSession(req: FastifyRequest) {
      const s = req.merchantSession;
      return s ? { merchantId: s.merchantId, email: s.email, role: s.role } : null;
    },
    adminName(req: FastifyRequest) {
      const n = req.headers["x-admin-user"];
      return typeof n === "string" && /^[A-Za-z0-9_.@-]{1,64}$/.test(n) ? n : "unknown";
    },
  };
}

export function registerReadinessModule(app: FastifyInstance, deps: Deps & { evidence?: EvidenceStore }) {
  registerReadiness(app, { adapter: readinessAdapter(deps), evidence: deps.evidence ?? pgEvidenceStore });
}
