import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessCompany,
  computeEffectiveCompanyScope,
  evaluateAdminUserDeletion,
  isOwnerRole,
  isPlatformSuperadmin,
  resolveScopedCompanyId,
  validateAdminUserPayload,
  validateConfirmationPhrase,
  validateSingleOwnerPerCompany,
} from './access';

const ROLES = ['SUPERADMIN', 'ADMINISTRATOR', 'OWNER', 'FINANCE', 'ACCOUNTING', 'CASHIER'];

test('isPlatformSuperadmin & isOwnerRole distinguish owner vs superadmin', () => {
  assert.equal(isPlatformSuperadmin('SUPERADMIN'), true);
  assert.equal(isPlatformSuperadmin('OWNER'), false);
  assert.equal(isOwnerRole('OWNER'), true);
  assert.equal(isOwnerRole('owner'), true);
  assert.equal(isOwnerRole('ADMINISTRATOR'), false);
});

test('computeEffectiveCompanyScope gives 1 owner access to many own companies and blocks others', () => {
  const ownerAScope = computeEffectiveCompanyScope({
    userId: 10,
    role: 'OWNER',
    ownedCompanyIds: [1, 2, 4],
    assignedCompanyIds: [1, 2, 3, 4], // even if stale link existed, only owned companies allowed!
  });
  assert.deepEqual(ownerAScope, [1, 2, 4]);
  assert.equal(canAccessCompany(ownerAScope, 1), true);
  assert.equal(canAccessCompany(ownerAScope, 4), true);
  assert.equal(canAccessCompany(ownerAScope, 3), false);

  const ownerBScope = computeEffectiveCompanyScope({
    userId: 20,
    role: 'OWNER',
    ownedCompanyIds: [3],
    assignedCompanyIds: [3],
  });
  assert.deepEqual(ownerBScope, [3]);
  assert.equal(canAccessCompany(ownerBScope, 1), false);
  assert.equal(canAccessCompany(ownerBScope, 3), true);

  // Staff scope is restricted to assigned companies belonging to their owner
  const staffScope = computeEffectiveCompanyScope({
    userId: 21,
    role: 'FINANCE',
    ownedCompanyIds: [],
    assignedCompanyIds: [1, 3],
    ownerUserId: 20,
    companyOwners: { 1: 10, 3: 20 },
  });
  assert.deepEqual(staffScope, [3]);
});

test('validateSingleOwnerPerCompany allows 1 owner for many companies and blocks 2nd owner on same company', () => {
  const companies = [
    { id: 1, code: 'NNU', name: 'PT NNU', ownerUserId: 10 },
    { id: 2, code: 'KMD', name: 'CV KMD', ownerUserId: 10 },
    { id: 3, code: 'MJU', name: 'PT MJU', ownerUserId: 20 },
    { id: 4, code: 'NEW', name: 'PT Baru', ownerUserId: null },
  ];

  // Same owner managing multiple own companies + claiming unowned company -> valid
  const sameOwnerMany = validateSingleOwnerPerCompany({
    targetUserId: 10,
    targetRole: 'OWNER',
    companyIds: [1, 2, 4],
    companies,
  });
  assert.equal(sameOwnerMany.ok, true);

  // Another user attempting to become OWNER of company 1 -> blocked 409!
  const secondOwnerBlocked = validateSingleOwnerPerCompany({
    targetUserId: 99,
    targetRole: 'OWNER',
    companyIds: [1],
    companies,
  });
  assert.equal(secondOwnerBlocked.ok, false);
  if (!secondOwnerBlocked.ok) {
    assert.equal(secondOwnerBlocked.status, 409);
  }

  // New user registering as OWNER of company 3 -> blocked 409!
  const newUserSecondOwner = validateSingleOwnerPerCompany({
    targetUserId: null,
    targetRole: 'OWNER',
    companyIds: [3],
    companies,
  });
  assert.equal(newUserSecondOwner.ok, false);

  // Operational staff (FINANCE) can be assigned to owner's company -> valid
  const staffOk = validateSingleOwnerPerCompany({
    targetUserId: 50,
    targetRole: 'FINANCE',
    companyIds: [1, 2],
    companies,
  });
  assert.equal(staffOk.ok, true);
});

test('resolveScopedCompanyId restricts OWNER & ADMINISTRATOR strictly to owned companies', () => {
  const okOwn = resolveScopedCompanyId({ allowed: [2], requestedCompanyId: 2 });
  assert.deepEqual(okOwn, { ok: true, companyId: 2 });

  const blockedOther = resolveScopedCompanyId({ allowed: [2], requestedCompanyId: 1 });
  assert.equal(blockedOther.ok, false);
  if (!blockedOther.ok) {
    assert.equal(blockedOther.status, 403);
  }

  const defaultOwned = resolveScopedCompanyId({ allowed: [2, 5] });
  assert.deepEqual(defaultOwned, { ok: true, companyId: 2 });

  const noCompanies = resolveScopedCompanyId({ allowed: [] });
  assert.equal(noCompanies.ok, false);
  if (!noCompanies.ok) assert.equal(noCompanies.status, 403);

  assert.equal(canAccessCompany('ALL', 99), true);
  assert.deepEqual(resolveScopedCompanyId({ allowed: 'ALL', requestedCompanyId: 2 }), {
    ok: true,
    companyId: 2,
  });
});

test('validateAdminUserPayload enforces role & company ownership boundaries', () => {
  const escalate = validateAdminUserPayload({
    input: { name: 'Bad', email: 'bad@co.id', password: 'secret123', role: 'SUPERADMIN', companyIds: [2] },
    actorRole: 'OWNER',
    actorAllowedCompanyIds: [2],
    availableRoles: ROLES,
  });
  assert.equal(escalate.ok, false);
  if (!escalate.ok) assert.equal(escalate.status, 403);

  const crossCompany = validateAdminUserPayload({
    input: { name: 'Staff', email: 'staff@co.id', password: 'secret123', role: 'FINANCE', companyIds: [1, 2] },
    actorRole: 'ADMINISTRATOR',
    actorAllowedCompanyIds: [2],
    availableRoles: ROLES,
  });
  assert.equal(crossCompany.ok, false);
  if (!crossCompany.ok) assert.equal(crossCompany.status, 403);

  const editValid = validateAdminUserPayload({
    input: { name: 'Owner Dua', email: 'owner2@co.id', password: '', role: 'OWNER', isActive: true, companyIds: [2] },
    actorRole: 'OWNER',
    actorAllowedCompanyIds: [2],
    availableRoles: ROLES,
    existingCompanyIds: [2],
    isEdit: true,
  });
  assert.equal(editValid.ok, true);
  if (editValid.ok) {
    assert.deepEqual(editValid.data.companyIds, [2]);
    assert.equal(editValid.data.primaryCompanyId, 2);
  }
});

test('evaluateAdminUserDeletion prevents self-delete, cross-company delete, and other owner delete', () => {
  const selfDel = evaluateAdminUserDeletion({
    actorId: 1,
    actorRole: 'OWNER',
    targetId: 1,
    targetRole: 'OWNER',
    targetCompanyIds: [1],
    actorAllowedCompanyIds: [1],
    activeSuperadminCount: 0,
  });
  assert.equal(selfDel.ok, false);

  const crossAdmin = evaluateAdminUserDeletion({
    actorId: 5,
    actorRole: 'ADMINISTRATOR',
    targetId: 6,
    targetRole: 'CASHIER',
    targetCompanyIds: [1],
    actorAllowedCompanyIds: [2],
    activeSuperadminCount: 0,
  });
  assert.equal(crossAdmin.ok, false);
  if (!crossAdmin.ok) assert.equal(crossAdmin.status, 403);

  const validDel = evaluateAdminUserDeletion({
    actorId: 5,
    actorRole: 'OWNER',
    targetId: 6,
    targetRole: 'CASHIER',
    targetCompanyIds: [2],
    actorAllowedCompanyIds: [2],
    activeSuperadminCount: 0,
  });
  assert.equal(validDel.ok, true);
});

test('validateConfirmationPhrase matches exact confirmation text', () => {
  assert.equal(validateConfirmationPhrase('RESET NOL', ' RESET NOL '), true);
  assert.equal(validateConfirmationPhrase('RESET NOL', 'reset nol'), false);
  assert.equal(validateConfirmationPhrase('NNU', 'NNU'), true);
});
