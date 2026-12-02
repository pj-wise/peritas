#!/bin/sh
# Grep wall/src (excluding tests and fixtures) for train_01-specific literals. Each hit must be justified.
cd "$(dirname "$0")/../../wall/src" || exit 2
grep -rnE --exclude='*.test.ts' --exclude='*.test.tsx' --exclude-dir=fixtures \
  -e 'bay[1-6]\b' -e 'p-bay' -e 'squeezeway-mall' -e 'v2-shadow' -e '\b(640|360|320|90|25|30)\b' -e '30 ?fps' -e '/streams/' -e '8765' . \
  | grep -vE '^\S+:\s*(//|\*)' 
