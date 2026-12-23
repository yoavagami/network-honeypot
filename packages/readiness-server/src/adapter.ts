import type { FastifyRequest } from "fastify";
import type postgres from "postgres";

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

/**
 * Everything the readiness module needs from its host service. merchant-api implements it today; a
 * standalone readiness service would implement it over uHoney's internal API. Nothing in this package
 * imports uHoney code.
 */
export interface ReadinessAdapter {
  /** Connection with admin rights on the readiness schema (merchant_admin today). */
  adminSql: Sql;
  /** Runs fn in a transaction limited (row-level security) to one merchant's rows. */
  withMerchant<T>(merchantId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** The merchant that has verified this host (or its www./bare twin), if any. */
  resolveMerchantForHost(host: string): Promise<string | null>;
  /** A merchant's verified hosts. */
  merchantHosts(merchantId: string): Promise<string[]>;
  /** The signed-in merchant user on a /m/api request (already authenticated and CSRF-checked by the host). */
  merchantSession(req: FastifyRequest): { merchantId: string; email: string; role: "owner" | "developer" | "analyst" } | null;
  /** The admin's name on an /internal request (the host has already checked the internal token). */
  adminName(req: FastifyRequest): string;
}
