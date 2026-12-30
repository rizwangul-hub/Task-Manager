/**
 * Formula columns: numbers, + - * / ( ) and other columns in braces, such as "{Price} * {Quantity}".
 * The text is read piece by piece and never run as code.
 */
const TOKENS = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|\{([^{}]+)\}|([-+*/()]))/y;

const tokenize = (formula) => {
  const tokens = [];
  const text = formula.trim();
  TOKENS.lastIndex = 0;
  while (TOKENS.lastIndex < text.length) {
    const at = TOKENS.lastIndex;
    const match = TOKENS.exec(text);
    if (!match) throw new Error(`Cannot read "${text.slice(at, at + 12).trim()}"`);
    if (match[1]) tokens.push({ number: Number(match[1]) });
    else if (match[2]) tokens.push({ name: match[2].trim() });
    else tokens.push({ sign: match[3] });
  }
  return tokens;
};

/** Works out a formula. `valueOf(name)` gives the number of a column; an empty cell counts as 0. */
export const calculate = (formula, valueOf) => {
  const tokens = tokenize(formula);
  let index = 0;
  const isSign = (...signs) => signs.includes(tokens[index]?.sign);

  const single = () => {
    const token = tokens[index];
    index += 1;
    if (!token) throw new Error('The formula is not finished');
    if (token.number !== undefined) return token.number;
    if (token.name) return valueOf(token.name);
    if (token.sign === '-') return -single();
    if (token.sign === '(') {
      const value = sum();
      if (!isSign(')')) throw new Error('A bracket is not closed');
      index += 1;
      return value;
    }
    throw new Error(`"${token.sign}" is in the wrong place`);
  };
  const product = () => {
    let value = single();
    while (isSign('*', '/')) {
      const { sign } = tokens[index];
      index += 1;
      value = sign === '*' ? value * single() : value / single();
    }
    return value;
  };
  function sum() {
    let value = product();
    while (isSign('+', '-')) {
      const { sign } = tokens[index];
      index += 1;
      value = sign === '+' ? value + product() : value - product();
    }
    return value;
  }

  const result = sum();
  if (index < tokens.length) throw new Error('A sign such as + or * is missing');
  return result;
};

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
export const HOURS = 'Hours';

/** The number columns a formula can use. "Hours" is the logged time of the task. */
export const formulaNames = (columns) => [
  ...columns.filter(({ type }) => type === 'Number' || type === 'Rating').map(({ label }) => label), HOURS
];

/** What is wrong with a formula, or null. */
export const formulaProblem = (formula, columns) => {
  const names = formulaNames(columns);
  try {
    calculate(formula, (name) => {
      if (!names.some((known) => same(known, name))) throw new Error(`There is no number column called "${name}"`);
      return 1;
    });
    return null;
  } catch (error) {
    return error.message;
  }
};

/** The result for one task, or null when it cannot be worked out (such as dividing by zero). */
export const formulaValue = (column, task, columns) => {
  try {
    const value = calculate(column.formula || '', (name) => {
      const source = columns.find((item) => (item.type === 'Number' || item.type === 'Rating') && same(item.label, name));
      if (source) return Number(task.customFields?.find((field) => field.key === source.key)?.value) || 0;
      if (same(name, HOURS)) return (task.totalTimeSpentMinutes || 0) / 60;
      throw new Error('Unknown column');
    });
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
};
