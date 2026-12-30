export const RECEIVER_TYPES = Object.freeze({
  SELF: 'SELF',
  AUTHORIZED_PERSON: 'AUTHORIZED_PERSON',
});

export const RECEIVER_TYPE_LIST = Object.values(RECEIVER_TYPES);

export const RELATIONSHIP_OPTIONS = Object.freeze([
  'Father',
  'Mother',
  'Brother',
  'Sister',
  'Guardian',
  'Relative',
  'Other',
]);

export const HANDOVER_STATUSES = Object.freeze({
  COMPLETED: 'Completed',
});

export const HANDOVER_STATUS_LIST = Object.values(HANDOVER_STATUSES);
