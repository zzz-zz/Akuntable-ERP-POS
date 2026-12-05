import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCompanyDeletable,
  normalizeOrgCode,
  validateBranchInput,
  validateCompanyInput,
  validateWarehouseInput,
} from './org';

test('normalizeOrgCode uppercases and sanitizes codes', () => {
  assert.equal(normalizeOrgCode('  mju 01! '), 'MJU-01');
  assert.equal(normalizeOrgCode('wh_bdg2'), 'WH_BDG2');
});

test('validateCompanyInput auto-derives HQ branch and main warehouse defaults when omitted', () => {
  const res = validateCompanyInput({
    code: 'mju',
    name: 'PT Maju Jaya Utama',
    businessType: 'RETAIL_DISTRIBUTION',
    address: 'Jl. Gatot Subroto No. 10, Jakarta',
    fiscalYear: 2026,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.code, 'MJU');
    assert.equal(res.data.branchCode, 'MJU-01');
    assert.equal(res.data.branchName, 'Kantor Pusat PT Maju Jaya Utama');
    assert.equal(res.data.warehouseCode, 'WH-MJU');
    assert.equal(res.data.warehouseName, 'Gudang Utama PT Maju Jaya Utama');
    assert.equal(res.data.currency, 'IDR');
  }
});

test('validateCompanyInput rejects short code or missing name', () => {
  const badCode = validateCompanyInput({ code: 'A', name: 'PT Valid' });
  assert.equal(badCode.ok, false);

  const badName = validateCompanyInput({ code: 'ABC', name: 'PT' });
  assert.equal(badName.ok, false);
});

test('validateBranchInput validates required companyId, code, name, city and optional warehouse', () => {
  const res = validateBranchInput({
    companyId: 1,
    code: 'bdg 02',
    name: 'Cabang Bandung Dago',
    city: 'Bandung',
    createDefaultWarehouse: true,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.code, 'BDG-02');
    assert.equal(res.data.warehouseCode, 'WH-BDG-02');
    assert.equal(res.data.warehouseName, 'Gudang Cabang Bandung Dago');
  }

  const invalid = validateBranchInput({ companyId: 0, code: 'X', name: 'Cabang', city: '' });
  assert.equal(invalid.ok, false);
});

test('validateWarehouseInput validates companyId, branchId, code, and name', () => {
  const res = validateWarehouseInput({
    companyId: 1,
    branchId: 2,
    code: 'wh-sby-2',
    name: 'Gudang Perak Surabaya',
    address: 'Jl. Perak Barat',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.code, 'WH-SBY-2');
    assert.equal(res.data.branchId, 2);
  }

  const missingBranch = validateWarehouseInput({
    companyId: 1,
    branchId: null,
    code: 'WH-01',
    name: 'Gudang Baru',
  });
  assert.equal(missingBranch.ok, false);
});

test('evaluateCompanyDeletable blocks last company or company with active data, allows unused company', () => {
  const zeroUsage = {
    journalsCount: 0,
    salesCount: 0,
    purchasesCount: 0,
    posCount: 0,
    cashBankCount: 0,
    assetsCount: 0,
    productsCount: 0,
  };
  assert.equal(evaluateCompanyDeletable({ totalCompanies: 1, usage: zeroUsage }).deletable, false);
  assert.equal(evaluateCompanyDeletable({ totalCompanies: 2, usage: zeroUsage }).deletable, true);
  assert.equal(
    evaluateCompanyDeletable({
      totalCompanies: 3,
      usage: { ...zeroUsage, journalsCount: 2 },
    }).deletable,
    false,
  );
});
