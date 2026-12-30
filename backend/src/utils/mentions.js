/**
 * People named with @Full Name in a comment. The longest name wins, so
 * "@Sana Khan" does not also reach a person called "Sana".
 */
export const findMentions = (content, people) => {
  const text = content.toLowerCase();
  const byLength = people
    .map((person) => ({ person, name: person.name?.trim().toLowerCase() }))
    .filter(({ name }) => name)
    .sort((a, b) => b.name.length - a.name.length);
  const found = new Set();
  for (const { index } of text.matchAll(/(?<![\p{L}\p{N}._-])@/gu)) {
    const rest = text.slice(index + 1);
    const named = byLength.filter(({ name }) => rest.startsWith(name) && !/^[\p{L}\p{N}]/u.test(rest.slice(name.length)));
    // Two people can share one name: tell both
    named.filter(({ name }) => name.length === named[0].name.length).forEach(({ person }) => found.add(person));
  }
  return [...found];
};
