#!/bin/zsh -l
# Double-click to start. Keeps the Mac awake while it runs; close the window to stop.
cd "${0:A:h}/mac" || exit 1
(sleep 1; open http://localhost:4747) &
exec caffeinate -i node server.mjs
