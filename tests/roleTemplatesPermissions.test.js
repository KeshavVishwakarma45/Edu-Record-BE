import { ROLE_TEMPLATES } from '../src/constants/roleTemplates.js';
import { PERMISSIONS } from '../src/constants/permissions.js';

test('Admin template can view handover but cannot issue documents', () => {
  const admin = ROLE_TEMPLATES.find((role) => role.name === 'Admin');

  expect(admin.permissions).toContain(PERMISSIONS.HANDOVER_VIEW);
  expect(admin.permissions).not.toContain(PERMISSIONS.HANDOVER_ISSUE);
});

test('issuing staff templates can view and issue handover documents', () => {
  for (const name of ['Exam Clerk', 'TC Clerk']) {
    const role = ROLE_TEMPLATES.find((item) => item.name === name);
    expect(role.permissions).toContain(PERMISSIONS.HANDOVER_VIEW);
    expect(role.permissions).toContain(PERMISSIONS.HANDOVER_ISSUE);
  }
});

test('Accounts template has dedicated view and update permissions', () => {
  const accounts = ROLE_TEMPLATES.find((role) => role.name === 'Accounts');

  expect(accounts.permissions).toContain(PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW);
  expect(accounts.permissions).toContain(PERMISSIONS.CLEARANCE_ACCOUNTS_ACT);
  expect(accounts.permissions).not.toContain(PERMISSIONS.CLEARANCE_ACT);
});
