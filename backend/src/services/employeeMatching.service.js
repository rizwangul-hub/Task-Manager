/**
 * Rules that decide who a WhatsApp task belongs to, and whether it is safe to
 * create it without a human review. Pure functions: no database or network.
 */
export const AUTO_CREATE_MIN_CONFIDENCE = 0.8;

const HONORIFICS = new Set([
  'mr', 'mrs', 'ms', 'miss', 'sir', 'madam', 'dr', 'bhai', 'bhaijan', 'sahab', 'sahib', 'saab', 'jan', 'ji', 'please', 'plz'
]);

const tokenize = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const nameTokens = (value) => tokenize(value).filter((token) => !HONORIFICS.has(token));

const getId = (value) => String(value?._id || value || '');

/** Every employee whose name contains all the words of `name`; an exact first-and-last name wins outright. */
export const findEmployeesByName = (name, employees = []) => {
  const wanted = nameTokens(name);
  if (!wanted.length) return [];
  const exact = employees.filter((employee) => nameTokens(employee.fullName).join(' ') === wanted.join(' '));
  if (exact.length && wanted.length > 1) return exact;
  return employees.filter((employee) => {
    const available = nameTokens(employee.fullName);
    return wanted.every((token) => available.includes(token));
  });
};

/**
 * Match on the name as it was written, never on the AI's own choice between
 * people who share a name.
 */
export const matchEmployee = (extraction, employees = []) => {
  const written = extraction?.assigneeMention || extraction?.assigneeName || '';
  if (!nameTokens(written).length) return { contact: null, reason: 'No employee is named in the message.' };

  const matches = findEmployeesByName(written, employees);
  if (matches.length > 1) {
    return {
      contact: null,
      reason: `"${written}" matches more than one contact: ${matches.map((match) => match.fullName).join(', ')}.`
    };
  }
  if (!matches.length) return { contact: null, reason: `"${written}" does not match any active contact.` };
  if (extraction.assigneeContactId && getId(extraction.assigneeContactId) !== getId(matches[0])) {
    return { contact: null, reason: `The AI was not sure who "${written}" is.` };
  }
  return { contact: matches[0], reason: '' };
};

export const decideAutoCreation = ({
  enabled = true,
  isGroup,
  group,
  boss,
  provider,
  extraction,
  employees = [],
  messageText = '',
  isVoice = false
}) => {
  const review = (reason) => ({ create: false, contact: null, reason });

  if (!enabled) return review('Automatic task creation is switched off.');
  if (!isGroup) return review('Direct messages are always reviewed.');
  if (!group?.autoCreateTasks) return review('Automatic tasks are not switched on for this group.');
  if (!boss) return review('The sender is not marked as a boss.');
  if (!extraction?.isTask || !extraction.title) return review('No clear task was found.');
  if (!['gemini', 'openai'].includes(provider)) return review('The AI was unavailable, so basic rules were used.');

  const { contact, reason } = matchEmployee(extraction, employees);
  if (!contact) return review(reason);
  if (getId(contact) === getId(boss)) return review('The task appears to be assigned to its own sender.');

  if (!isVoice) {
    const written = nameTokens(extraction.assigneeMention || extraction.assigneeName);
    const messageWords = new Set(tokenize(messageText));
    if (!written.every((token) => messageWords.has(token))) {
      return review('The employee name does not appear in the message as written.');
    }
  }
  if (!(extraction.confidence >= AUTO_CREATE_MIN_CONFIDENCE)) return review('The AI was not confident enough.');
  if (extraction.missingInformation?.length) {
    return review(`Needs clarification: ${extraction.missingInformation.join('; ')}`);
  }
  return { create: true, contact, reason: `Sent by ${boss.fullName} for ${contact.fullName}.` };
};
