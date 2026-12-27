#!/bin/bash
set -eu
cd "$(dirname "$0")/desktop"
if [ -s work/library.js ]; then
    # Keep the offline entry point in sync without copying user data into source files.
    tmp=$(mktemp work/editor.XXXXXX)
    trap 'rm -f "$tmp"' EXIT
    sed -e 's@src="@src="../@g' -e 's@href="@href="../@g' \
        -e 's@<!-- local-library -->@<script defer src="library.js"></script>@' index.html > "$tmp"
    mv "$tmp" work/弦音乐谱.html
    open work/弦音乐谱.html
else
    open index.html
fi
