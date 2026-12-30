import mongoose from 'mongoose';

const isWebLink = (value) => {
  if (typeof value !== 'string' || value.length > 2000) return false;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

/** Undefined means the value does not fit the column. */
export const parseFieldValue = (column, value) => {
  if (value === null || value === '') return null;
  switch (column.type) {
    case 'Text': return typeof value === 'string' ? value.slice(0, 2000) : undefined;
    case 'Number': return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    case 'Date': return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined;
    case 'Checkbox': return typeof value === 'boolean' ? value : undefined;
    case 'Dropdown': return column.options.some((option) => option.label === value) ? value : undefined;
    case 'Rating': return Number.isInteger(value) && value >= 1 && value <= 5 ? value : undefined;
    case 'Link': return isWebLink(value) ? value : undefined;
    case 'People': {
      if (!Array.isArray(value) || value.length > 20 || !value.every((id) => typeof id === 'string' && mongoose.isValidObjectId(id))) return undefined;
      return value.length ? [...new Set(value)] : null;
    }
    // A formula is worked out from other columns and never saved
    default: return undefined;
  }
};

/** The same, from the text an automation keeps. Dates are written as days from today. */
export const fieldValueFromText = (column, text, now = new Date()) => {
  if (text === '') return null;
  if (column.type === 'Checkbox') return text === 'true' ? true : text === 'false' ? false : undefined;
  if (column.type === 'Number' || column.type === 'Rating') return parseFieldValue(column, Number(text));
  if (column.type === 'Date') {
    if (!/^\d{1,3}$/.test(text)) return undefined;
    return new Date(now.getTime() + Number(text) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  return parseFieldValue(column, text);
};
