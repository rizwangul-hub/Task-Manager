// key, name, usual width
export const STANDARD_COLUMNS = [
  { key: 'assignees', label: 'Person', width: 97 },
  { key: 'status', label: 'Status', width: 140 },
  { key: 'priority', label: 'Priority', width: 140 },
  { key: 'dueDate', label: 'Date', width: 140 },
  { key: 'timeSpent', label: 'Time', width: 130 },
  { key: 'files', label: 'Files', width: 150 },
  { key: 'key', label: 'Task ID', width: 110 }
];
const CUSTOM_WIDTHS = { Date: 140, Checkbox: 100, People: 150, Link: 180, Rating: 140, Text: 160 };
const PHONE_WIDTH = 190;

export const isPhoneColumn = ({ type, label }) => type === 'Text' && /phone|mobile|whatsapp|number/i.test(label);

/** Shared columns show until someone hides them; the standard ones follow their switch. */
export const isColumnShown = (key, visibleCols) => (key.startsWith('custom_') ? visibleCols[key] !== false : Boolean(visibleCols[key]));

/** Every column of the board in its saved order; new ones come last. */
export const arrangeColumns = (customColumns, layout) => {
  const known = [
    ...STANDARD_COLUMNS.map((column) => ({ ...column })),
    ...customColumns.map((column) => ({ key: column.key, label: column.label, width: isPhoneColumn(column) ? PHONE_WIDTH : CUSTOM_WIDTHS[column.type] || 130, custom: column }))
  ];
  const place = new Map(layout.map(({ key }, index) => [key, index]));
  return known
    .map((column, index) => ({
      ...column,
      width: layout.find(({ key }) => key === column.key)?.width || column.width,
      // Without a saved place the priority follows the board's own columns
      place: place.get(column.key) ?? 1000 + index + (column.key === 'priority' ? 1000 : 0)
    }))
    .sort((a, b) => a.place - b.place);
};

export const moveBeside = (list, isMoved, isAnchor, side) => {
  const moved = list.find(isMoved);
  const rest = list.filter((item) => item !== moved);
  const index = rest.findIndex(isAnchor);
  if (!moved || index < 0) return list;
  rest.splice(side === 'after' ? index + 1 : index, 0, moved);
  return rest;
};
