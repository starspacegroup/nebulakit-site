// What a signed-in session may do on the site API, proved, compiled to JS for
// src/lib/server/session-scopes.ts.
//   rank: 0 not an admin, 1 admin, 2 owner or superadmin
//   area: what a scope belongs to: 0 any admin, 1 pages, 2 shop, 3 owner only

module SessionScopesCore {
  predicate Allowed(rank: int, area: int, holdsPages: bool, holdsShop: bool) {
    rank == 2 ||
    (rank == 1 &&
      (area == 0 || (area == 1 && holdsPages) || (area == 2 && holdsShop)))
  }

  // ---- Theorem 1: somebody who is not an admin is never allowed anything ----
  lemma NonAdminHoldsNothing(rank: int, area: int, pages: bool, shop: bool)
    requires rank != 1 && rank != 2
    ensures !Allowed(rank, area, pages, shop)
  {}

  // ---- Theorem 2: no grant gives an admin an owner-only scope ----
  lemma OwnerOnlyStaysWithOwner(rank: int, pages: bool, shop: bool)
    ensures Allowed(rank, 3, pages, shop) <==> rank == 2
  {}

  // ---- Theorem 3: an admin reaches an area exactly when it was granted ----
  lemma AreaNeedsItsGrant(pages: bool, shop: bool)
    ensures Allowed(1, 1, pages, shop) <==> pages
    ensures Allowed(1, 2, pages, shop) <==> shop
  {}
}
