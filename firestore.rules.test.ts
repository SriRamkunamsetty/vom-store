import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rules = readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

test('rules start with rules_version 2 and default-deny safety net', () => {
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('all Dirty Dozen defenses are enforced in firestore.rules', () => {
  // 1. Verified email gate on admin & writes
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  // 2. Admin marker collection is admin-write only
  assert.match(rules, /match \/admins\/\{uid\}[\s\S]*?allow create: if isAdmin\(\)/);
  // 3. Strict hasAll/hasOnly key checks prevent shadow fields
  assert.match(rules, /data\.keys\(\)\.hasAll\(/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  // 1b. Admin role strictly requires verified email
  assert.match(rules, /function isAdmin\(\)\s*\{\s*return isVerifiedUser\(\)/);
  // 4 & 5. PII & order list isolation
  assert.match(rules, /allow list: if isSignedIn\(\) && \(resource\.data\.userId == request\.auth\.uid \|\| isAdmin\(\)\);/);
  assert.match(rules, /match \/addresses\/\{addressId\}/);
  // 6, 7, 8. Order identity, cancel-only update & terminal state lock
  assert.match(rules, /incoming\(\)\.userId == request\.auth\.uid/);
  assert.match(rules, /existing\(\)\.status in \['Placed', 'Packed'\]\s+&&\s+incoming\(\)\.status == 'Cancelled'/);
  // 9 & 10. Atomic stock decrement tied to newly created order
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['stock', 'lastOrderId', 'updatedAt'\]\)/);
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/orders\/\$\(incoming\(\)\.lastOrderId\)\)/);
  assert.match(rules, /!exists\(\/databases\/\$\(database\)\/documents\/orders\/\$\(incoming\(\)\.lastOrderId\)\)/);
  assert.match(rules, /getAfter\(\/databases\/\$\(database\)\/documents\/orders\/\$\(incoming\(\)\.lastOrderId\)\)\.data\.createdAt == request\.time/);
  // 11. Path ID poisoning guard
  assert.match(rules, /function isValidId\(id\)/);
  // 12. Server timestamp enforcement
  assert.match(rules, /request\.time/);
});

test('all collections from firebase-blueprint.json have explicit match blocks', () => {
  const blueprint = JSON.parse(readFileSync(new URL('./firebase-blueprint.json', import.meta.url), 'utf8'));
  for (const path of Object.keys(blueprint.firestore)) {
    const segments = path.split('/').filter(Boolean);
    const leaf = segments.slice(-2).join('/');
    const escaped = leaf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`match\\s+\\/${escaped}\\s*\\{`);
    assert.match(rules, pattern, `Missing match block for ${path} (leaf: /${leaf})`);
  }
});
