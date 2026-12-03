/**
 * The authorization guard, checked again right where a page is fetched or an agent is asked,
 * so a code path that bypasses the config loader still cannot watch or probe something unapproved.
 */
export class NotAuthorizedError extends Error {
  override name = "NotAuthorizedError";
}

export interface Authorizable {
  id: string;
  authorized?: unknown;
  owner_contact?: unknown;
}

export function assertAuthorized(target: Authorizable, what: "source" | "agent"): void {
  if (target.authorized !== true) {
    throw new NotAuthorizedError(`Refusing to ${what === "source" ? "watch" : "probe"} ${what} "${target.id}": it is not marked authorized: true.`);
  }
  if (typeof target.owner_contact !== "string" || target.owner_contact.trim().length < 3) {
    throw new NotAuthorizedError(`Refusing to ${what === "source" ? "watch" : "probe"} ${what} "${target.id}": it has no owner contact.`);
  }
}
