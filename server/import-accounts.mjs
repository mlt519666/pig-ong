import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

const [origin, output] = process.argv.slice(2);
if (!['ecs', 'sites'].includes(origin) || !output) throw new Error('Provide a supported origin and an output SQL path.');
const data = JSON.parse(readFileSync(0, 'utf8'));
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const lines = [];
const ids = new Map();
for (const account of data.accounts) {
  if (!/^[a-f0-9]{24}$/.test(account.id) || (origin === 'ecs' && (!/^[a-f0-9]{32}$/.test(account.salt) ||
    !/^[a-f0-9]{64}$/.test(account.password_hash) || !Number.isSafeInteger(account.iterations))))
    throw new Error('Unexpected legacy account format.');
  const id = createHash('sha256').update(origin + ':' + account.id).digest('hex').slice(0, 24);
  ids.set(account.id, id);
  const alias = Array.from(account.handle).slice(0, 9).join('') + '-' + id.slice(0, 10);
  const handle = quote(account.handle);
  const displayName = quote(account.display_name);
  const handleTaken = `EXISTS(SELECT 1 FROM accounts WHERE handle=${handle} AND id<>${quote(id)})`;
  const savedData = [...(origin === 'sites' ? ['0'.repeat(32), '0'.repeat(64), 100000] :
    [account.salt, account.password_hash, account.iterations]), account.shape, account.feed, account.rings, origin];
  lines.push(`INSERT INTO accounts(id,handle,display_name,salt,password_hash,iterations,shape,feed,rings,password_origin)
    SELECT ${quote(id)}, CASE WHEN ${handleTaken} THEN ${quote(alias)} ELSE ${handle} END,
    CASE WHEN ${handleTaken} THEN ${quote(alias)} ELSE ${displayName} END, ${savedData.map(quote).join(',')}
    WHERE NOT EXISTS(SELECT 1 FROM account_imports WHERE origin=${quote(origin)} AND legacy_handle=${handle});`);
  lines.push(`INSERT INTO account_imports(origin,legacy_handle,account_id,legacy_id) VALUES
    (${quote(origin)},${handle},${quote(id)},${quote(account.id)}) ON CONFLICT(origin,legacy_handle) DO UPDATE SET
    legacy_id=excluded.legacy_id WHERE account_imports.account_id=excluded.account_id AND account_imports.legacy_id='';`);
}
for (const recovery of data.recovery) {
  const id = ids.get(recovery.account_id);
  if (!id) throw new Error('Recovery record has no matching account.');
  const values = [id, recovery.question, ...(origin === 'sites' ? ['0'.repeat(32), '0'.repeat(64), 100000] :
    [recovery.salt, recovery.answer_hash, recovery.iterations]), origin];
  lines.push('INSERT INTO account_recovery(account_id,question,salt,answer_hash,iterations,answer_origin) VALUES (' +
    values.map(quote).join(',') + ') ON CONFLICT(account_id) DO NOTHING;');
}
for (const friend of data.friendships) {
  const people = [ids.get(friend.requester), ids.get(friend.recipient)];
  if (people.some(id => !id)) throw new Error('Friend record has no matching account.');
  lines.push('INSERT INTO friendships(requester,recipient,accepted) VALUES (' +
    [...people, friend.accepted ? 1 : 0].map(quote).join(',') + ') ON CONFLICT DO NOTHING;');
}
await writeFile(output, lines.join('\n') + '\n', { flag: 'wx' });
console.log(`Prepared ${ids.size} accounts and ${data.friendships.length} relationships for ${origin}.`);
