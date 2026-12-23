import type { MerchantSql } from "@honeypot/merchant-db";
import type { MerchantConfig } from "./config.js";
import type { NetworkLookup } from "./sensing.js";
import type { EvidenceStore } from "@honeypot/readiness-server";

export interface Deps {
  config: MerchantConfig;
  /** merchant_app: public API + merchant dashboard (row-level security, one merchant per transaction). */
  app: MerchantSql;
  /** merchant_admin: internal admin endpoints and workers. */
  admin: MerchantSql;
  network: NetworkLookup;
  /** Agent Readiness evidence bytes: S3 when configured, else Postgres (the default). */
  evidence?: EvidenceStore;
}
