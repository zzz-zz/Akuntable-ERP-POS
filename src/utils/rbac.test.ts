import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessModule,
  getAllowedFinanceOpsTabs,
  getAllowedModulesForRole,
  getDefaultModuleForRole,
  hasAnyPermission,
  hasPermission,
  ROLE_PERMISSIONS,
} from './rbac';

test('all roles have defined permissions and default landing module', () => {
  for (const role of Object.keys(ROLE_PERMISSIONS)) {
    const modules = getAllowedModulesForRole(role);
    assert.ok(modules.length > 0, `Role ${role} should have at least 1 module`);
    assert.equal(canAccessModule(role, getDefaultModuleForRole(role)), true);
  }
});

test('CASHIER is restricted strictly to dashboard, pos, and fnb', () => {
  assert.deepEqual(getAllowedModulesForRole('CASHIER'), ['dashboard', 'pos', 'fnb']);
  assert.equal(canAccessModule('CASHIER', 'accounting'), false);
  assert.equal(canAccessModule('CASHIER', 'sales'), false);
  assert.equal(canAccessModule('CASHIER', 'purchasing'), false);
  assert.equal(canAccessModule('CASHIER', 'inventory'), false);
  assert.equal(canAccessModule('CASHIER', 'finance_ops'), false);
  assert.equal(canAccessModule('CASHIER', 'builders'), false);
  assert.equal(canAccessModule('CASHIER', 'organization'), false);
  assert.equal(canAccessModule('CASHIER', 'admin'), false);
});

test('PURCHASING and SALES cannot access each other or accounting/admin modules', () => {
  assert.deepEqual(getAllowedModulesForRole('PURCHASING'), ['dashboard', 'purchasing', 'inventory']);
  assert.equal(hasPermission('PURCHASING', 'purchasing:create'), true);
  assert.equal(hasPermission('PURCHASING', 'sales:create'), false);
  assert.equal(hasPermission('PURCHASING', 'inventory:adjust'), false);

  assert.deepEqual(getAllowedModulesForRole('SALES'), ['dashboard', 'sales', 'inventory']);
  assert.equal(hasPermission('SALES', 'sales:create'), true);
  assert.equal(hasPermission('SALES', 'purchasing:create'), false);
  assert.equal(hasPermission('SALES', 'accounting:post'), false);
});

test('WAREHOUSE and HR only access their operational modules and respective FinanceOps tabs', () => {
  assert.deepEqual(getAllowedModulesForRole('WAREHOUSE'), ['dashboard', 'inventory', 'finance_ops']);
  assert.deepEqual(getAllowedFinanceOpsTabs('WAREHOUSE'), ['manufacturing']);

  assert.deepEqual(getAllowedModulesForRole('HR'), ['dashboard', 'finance_ops']);
  assert.deepEqual(getAllowedFinanceOpsTabs('HR'), ['hrm']);
});

test('FINANCE, ACCOUNTING, DIREKTUR, and AUDITOR access appropriate scopes', () => {
  assert.deepEqual(getAllowedModulesForRole('FINANCE'), [
    'dashboard',
    'accounting',
    'sales',
    'purchasing',
    'finance_ops',
    'architecture',
  ]);
  assert.equal(canAccessModule('FINANCE', 'admin'), false);

  assert.deepEqual(getAllowedModulesForRole('ACCOUNTING'), [
    'dashboard',
    'accounting',
    'inventory',
    'finance_ops',
  ]);

  assert.deepEqual(getAllowedModulesForRole('AUDITOR'), ['dashboard', 'accounting', 'admin']);
  assert.equal(hasPermission('AUDITOR', 'accounting:post'), false);
  assert.equal(hasAnyPermission('AUDITOR', ['audit:view', 'accounting:view']), true);

  assert.equal(canAccessModule('DIREKTUR', 'organization'), true);
  assert.equal(canAccessModule('DIREKTUR', 'admin'), false);
});

test('OWNER and ADMINISTRATOR have full module access', () => {
  assert.equal(getAllowedModulesForRole('OWNER').length, 12);
  assert.equal(getAllowedModulesForRole('ADMINISTRATOR').length, 12);
  assert.equal(getAllowedFinanceOpsTabs('OWNER').length, 5);
});
