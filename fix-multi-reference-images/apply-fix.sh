#!/usr/bin/env bash
# ============================================================
#  MediaForge AI fix installer - multi-reference images + paste UX
#  Copies the 8 fix files into the project next to this folder.
#  Creates a .bak-<timestamp> backup of every file it overwrites.
# ============================================================
set -euo pipefail

PKG="$(cd "$(dirname "$0")" && pwd)"
DEST="$(dirname "$PKG")"

if [[ ! -f "$DEST/package.json" ]]; then
  echo "[ERROR] package.json not found in $DEST"
  echo "        Place the fix-multi-reference-images folder NEXT TO the"
  echo "        MediaForge project folder (beside its package.json) and rerun."
  exit 1
fi
if [[ ! -f "$DEST/src/app/create/page.tsx" ]]; then
  echo "[ERROR] This does not look like a MediaForge AI checkout: $DEST"
  exit 1
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
FILES=(
  "src/components/create/image-upload.tsx"
  "src/app/create/page.tsx"
  "src/lib/paste-target.ts"
  "src/lib/i18n/dictionaries.ts"
  "tests/validation.test.ts"
  "tests/paste-isolation.test.tsx"
  "tests/paste-target.test.tsx"
  "vitest.config.ts"
)

for rel in "${FILES[@]}"; do
  if [[ ! -f "$PKG/$rel" ]]; then
    echo "[ERROR] Missing file in package: $rel"
    exit 1
  fi
  mkdir -p "$DEST/$(dirname "$rel")"
  if [[ -f "$DEST/$rel" ]]; then
    cp "$DEST/$rel" "$DEST/$rel.bak-$STAMP"
    echo "  backed up: $rel.bak-$STAMP"
  fi
  cp "$PKG/$rel" "$DEST/$rel"
  echo "  installed: $rel"
done

echo ""
echo "[OK] Fix applied. Backups: *.bak-$STAMP"
echo "Next steps:  npx tsc --noEmit  &&  npm test"
