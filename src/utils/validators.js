import Joi from 'joi';

// Small Joi helpers reused by every module's .validation.js file.

// A MongoDB id: 24 hex characters
export const objectId = () =>
  Joi.string().hex().length(24).messages({
    'string.length': '{{#label}} must be a valid id',
    'string.hex': '{{#label}} must be a valid id',
  });

// Email address, compared in lower case (tlds: false accepts any domain, e.g. .in or .local)
export const email = () =>
  Joi.string()
    .trim()
    .lowercase()
    .email({ tlds: { allow: false } })
    .max(254)
    .messages({ 'string.email': 'Enter a valid email address' });

// Indian mobile number: 10 digits starting with 6-9
export const mobile = () =>
  Joi.string()
    .pattern(/^[6-9]\d{9}$/)
    .messages({ 'string.pattern.base': 'Enter a 10-digit mobile number' });

// Calendar date only (YYYY-MM-DD), stored as midnight UTC
export const dateOnly = ({ allowFuture = true } = {}) =>
  Joi.string()
    .trim()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .custom((value, helpers) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        return helpers.error('date.invalid');
      }
      if (!allowFuture) {
        const todayUtc = new Date();
        todayUtc.setUTCHours(23, 59, 59, 999);
        if (date > todayUtc) {
          return helpers.error('date.max');
        }
      }
      return date;
    })
    .messages({
      'string.pattern.base': '{{#label}} must be in YYYY-MM-DD format',
      'date.invalid': '{{#label}} must be a valid calendar date',
      'date.max': '{{#label}} cannot be in the future',
    });

// For routes like /courses/:id
export const idParams = Joi.object({ id: objectId().required() });

// Query for every list route: ?page=1&limit=20&sort=-name&search=bca
// sortFields lists the fields this list may be sorted by.
export function listQuery(sortFields, extra = {}) {
  const sortValues = sortFields.flatMap((field) => [field, `-${field}`]);
  return Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    sort: Joi.string()
      .valid(...sortValues)
      .default(sortValues[0]),
    search: Joi.string().trim().max(100).allow(''),
    // Used only in the Super Admin's "All institutes" view, to show one institute
    instituteId: objectId().allow(''),
    ...extra,
  });
}
