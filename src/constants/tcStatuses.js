export const TC_STATUSES = Object.freeze({
  DRAFT: 'draft',
  SUBMITTED: 'submitted', // legacy alias for pending_approval
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  ISSUED: 'issued',
  CANCELLED: 'cancelled',
});

export const TC_STATUS_LIST = Object.values(TC_STATUSES);

export const ACTIVE_TC_STATUSES = Object.freeze([
  TC_STATUSES.DRAFT,
  TC_STATUSES.SUBMITTED,
  TC_STATUSES.PENDING_APPROVAL,
  TC_STATUSES.APPROVED,
]);
