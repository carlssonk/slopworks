import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDiff } from '../src/Diff.tsx'

test('diff line numbers reset at hunks and ignore file headers', () => {
  const [first, second] = parseDiff(`diff --git a/name with spaces b/name with spaces
--- a/name with spaces
+++ b/name with spaces
@@ -1,2 +1,2 @@
 context
---removed
+++added
@@ -9 +9,0 @@
-removed
diff --git a/new b/new
--- /dev/null
+++ b/new
@@ -0,0 +1 @@
+new`)
  assert.equal(first.path, 'name with spaces')
  assert.deepEqual([first.added, first.removed, second.added, second.removed], [1, 2, 1, 0])
  assert.deepEqual(
    first.rows.filter((row) => row.kind !== 'header').map((row) => [row.before, row.after]),
    [
      [1, 1],
      [2, undefined],
      [undefined, 2],
      [9, undefined],
    ],
  )
  assert.equal(second.rows.at(-1)?.after, 1)
})
