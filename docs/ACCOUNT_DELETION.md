# Account deletion

A person deletes their account at `/profile` (`DELETE /api/auth/account`). An admin deletes one at
`/admin/users`. Both run `eraseAccount` (`src/lib/services/account-delete.ts`) in one D1 batch.

| Data                                                                | What happens            |
| ------------------------------------------------------------------- | ----------------------- |
| Account, sessions, linked sign-ins, login emails, permissions, chat | Deleted                 |
| Wishlists, their share links, saved addresses                       | Deleted                 |
| Sign-in history (with its IP addresses)                             | Deleted                 |
| Auction bids and settled results                                    | Kept, made anonymous    |
| Content the person wrote                                            | Kept, without an author |
| Orders, contact messages, admin audit log                           | Kept                    |
| Newsletter and waitlist sign-ups (by email, not by account)         | Kept                    |

Rules for a person deleting their own account:

- The request must say `confirm: "DELETE"`. An account with a password must give it too, under the
  sign-in limit on guesses.
- The site owner cannot be deleted. An admin signed in as someone else cannot delete them.
- It is refused (409) while they lead an auction that is not settled, or won one that is not paid.

An admin delete is not refused for an auction. The unfinished auction keeps the bidder's details so
that it can be settled and paid.

**A new table that names a user needs a line in `eraseAccount`,** unless it has a foreign key to
`users` with `ON DELETE CASCADE`. It also needs a line in `mergeAccounts`.
