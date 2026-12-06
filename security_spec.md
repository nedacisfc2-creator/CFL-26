# Security Specification & Invariants — FutsalPro CFL Cloud Firestore

## 1. Data Invariants
1. Only the bootstrapped administrator (`ciamisfutsalleague@gmail.com` with `email_verified == true`), explicit UID records in `/admins/{uid}`, or delegated staff in `/staff_roles/{uid}` (with `email_verified == true`) can mutate tournament records.
2. Public visitors may only read non-PII documents explicitly marked `isPublic == true` across `tournament_settings`, `teams`, `players`, `matches`, `gallery`, `notifications`, and `ticket_packages`.
3. Buyer PII (`buyerName`, `buyerPhone`, `code`) inside `/tickets/{ticketId}` is strictly isolated from public reads (`allow get, list` restricted to Admin and `ticketing` staff).
4. Team Coach (`role == 'team'`) updates to `/teams/{teamId}` and `/players/{playerId}` are scoped to their assigned `teamId` and cannot reassign `teamId` or mutate unrelated teams.
5. Stats Officer (`role == 'stats'`) updates are scoped to match score/events/teamStats on `/matches/{matchId}` and FUT ratings on `/players/{playerId}`.
6. Document IDs must satisfy `^[a-zA-Z0-9_-]+$` (`<= 128` chars), and all strings enforce explicit `.size()` boundaries to prevent payload exhaustion.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated write to `/tournament_settings/main` -> `PERMISSION_DENIED`
2. Unverified email spoofing `ciamisfutsalleague@gmail.com` (`email_verified: false`) -> `PERMISSION_DENIED`
3. Unauthenticated read/list on `/tickets` (buyer PII leak) -> `PERMISSION_DENIED`
4. Coach A attempting to update Team B profile (`/teams/team-b`) -> `PERMISSION_DENIED`
5. Coach A attempting to create player with mismatched `teamId` -> `PERMISSION_DENIED`
6. Non-admin creating self-elevated role in `/staff_roles/{uid}` -> `PERMISSION_DENIED`
7. Shadow field injection (`{ ...validTeam, isAdminOverride: true }`) -> `PERMISSION_DENIED`
8. Oversized ID injection (`1500` char doc ID) -> `PERMISSION_DENIED`
9. Oversized string payload (`name` > 160 chars) -> `PERMISSION_DENIED`
10. Stats officer attempting to delete `/matches/{matchId}` or `/teams/{teamId}` -> `PERMISSION_DENIED`
11. Staff user reading another user's `/staff_roles/{otherUid}` -> `PERMISSION_DENIED`
12. Query scraping `/teams` without `isPublic == true` as unauthenticated user -> `PERMISSION_DENIED`
