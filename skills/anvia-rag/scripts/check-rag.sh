#!/bin/sh
# Heuristic checks for Anvia retrieval/RAG code in an app directory.
# Usage: sh scripts/check-rag.sh [--dir <app-root>]
# Fails with a list of violations; passes silently with "rag OK".

DIR="."
if [ "$1" = "--dir" ] && [ -n "$2" ]; then
  DIR="$2"
fi

ROOTS_FOUND=0
for root in "$DIR/src" "$DIR/app" "$DIR/lib" "$DIR/server"; do
  if [ -d "$root" ]; then
    ROOTS_FOUND=1
    break
  fi
done
if [ "$ROOTS_FOUND" -eq 0 ]; then
  echo "ERROR: no src/app/lib/server directory under '$DIR' — nothing was checked."
  echo "Run from the app root or pass --dir <app-root>."
  exit 1
fi

fail=0
violation() {
  echo "VIOLATION: $1"
  fail=1
}
warning() {
  echo "WARNING: $1"
}

# Match calls rather than imports. Restrict diagnostics to the file containing
# the call so options in an unrelated file cannot satisfy the check.
calls='(embedDocuments|retrieveDocuments|create(Vector|Graph)SearchTool|createVectorIndex|createKnowledgeGraph|[.]searchIndex|[.]vectorStore|ingest(Vector|Graph)(Documents|Text)(ToStores)?)'
files=$(grep -rlE --include='*.ts' --include='*.tsx' --include='*.mts' --include='*.cts' \
  "$calls[[:space:]]*(<.*>)?[[:space:]]*[(]" \
  "$DIR/src" "$DIR/app" "$DIR/lib" "$DIR/server" 2>/dev/null | sort -u)

if [ -z "$files" ]; then
  echo "rag OK (no retrieval code found)"
  exit 0
fi

while IFS= read -r file; do
  # High-level searchIndex() can infer dimensions. Direct stores need them.
  if grep -Eq '[.]vectorStore[[:space:]]*(<.*>)?[[:space:]]*[(][[:space:]]*[{]' "$file" && ! grep -Eq 'dimensions|[.][.][.]' "$file"; then
    violation "$file — check vectorStore dimensions (see references/stores.md)."
  fi

  # Both vector and graph tools supply generic descriptions.
  if grep -Eq '(create(Vector|Graph)SearchTool|[.]asTool)[[:space:]]*[(][[:space:]]*[{]' "$file" &&
    ! grep -q 'description' "$file"; then
    warning "$file — add a routing description to the search tool (see references/rag-tool.md)."
  fi

  if grep -Eq '[.]sync[[:space:]]*[(]|sync:[[:space:]]*true' "$file"; then
    if ! grep -q 'scope' "$file"; then
      warning "$file — verify an explicit sync scope and complete source (see references/pipeline.md)."
    fi
    if grep -Eq 'allowEmpty:[[:space:]]*true' "$file"; then
      warning "$file — empty sync can delete all tracked documents in the scope."
    fi
  fi
done <<EOF
$files
EOF

if [ "$fail" -eq 0 ]; then
  echo "rag OK"
  exit 0
fi
echo "See skills/anvia-rag/references/ for fixes."
exit 1
