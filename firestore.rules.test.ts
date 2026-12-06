/**
 * Phase 0 TDD Specification for Firestore Security Rules
 * Verifies Dirty Dozen invariants against firestore.rules when run with @firebase/rules-unit-testing.
 */
export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated write to tournament_settings', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email spoofing admin email', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unauthenticated read/list on tickets PII collection', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Team coach updating another team document', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Team coach creating player for another teamId', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Non-admin self-assigning staff role', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Shadow field injection on team/player write', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Oversized document ID (>128 chars)', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Oversized string field exceeding maxLength', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Stats officer deleting match or team document', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Staff user reading another staff_roles document', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unauthenticated list query without isPublic == true constraint', expected: 'PERMISSION_DENIED' },
] as const;
