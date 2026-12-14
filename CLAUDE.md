# rig-ctl

Programs every controller in the rig from JSON layouts. Read docs/SPEC-rig-ctl.md first, then the device's own docs under devices/<device>/docs.

## Rules

- Node, no dependencies. node --test after any change under lib/ or devices/.
- Every device module implements the contract in lib/device.js. Shared code lives in lib/, never copied into a device.
- To make a layout: edit layouts/<device>/*.json only. Never hand-edit .syx or device files.
- Workflow: build, diff against dumps/<device>/current.syx, show the diff, send only after a yes.
- Fixtures under devices/*/test/fixtures are hardware truth. Never regenerate them.
- Commit with a message naming the device and what changed, then git push.
