import type { PermissionKey } from '../src';

type Assert<Condition extends true> = Condition;

export type PermissionKeyContract = [
  Assert<'invoice.documents.issue' extends PermissionKey ? true : false>,
  Assert<'platform.staff.manage' extends PermissionKey ? true : false>,
  Assert<'tools.run.merge-pdf' extends PermissionKey ? true : false>,
  Assert<'invoice.documents.isssue' extends PermissionKey ? false : true>,
  Assert<string extends PermissionKey ? false : true>,
];
