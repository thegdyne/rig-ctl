# midimix-ctl

Programs the Akai MIDImix from JSON layouts. Read docs/SPEC-midimixctl.md and docs/FORMAT-midimix-sysex.md before any change.

## Rules

- Node, no dependencies. node --test after any change under lib/.
- On macOS, send and ports run tools/midi-send.py with MIDIMIX_PYTHON (default ~/.venvs/midi/bin/python; needs mido and python-rtmidi). Linux uses amidi; --host uses it over SSH.
- build writes a device message (command 0x64). build --file writes a .midimix for the Akai editor (0x67).
- To make a layout: edit layouts/*.json only. Never hand-edit .syx or .midimix files.
- Workflow: build, then diff against dumps/current.syx, show the diff, send with midimixctl send only after a yes, copy the sent file to dumps/current.syx.
- Commit the layout with a message naming what changed, then git push.
- Fixtures in test/fixtures are hardware truth. Never regenerate them.
