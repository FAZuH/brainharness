# Sessions

## Sub-features
Open a transcript, rename, delete.

## How to get to it (user POV)
Sidebar; right-click a session for Rename and "Delete…".

## Driving it with control-brainharness
Launch with `--seed golden`. `drive --rclick 'role=button[name=/^test session\. ask a few/]' --click 'role=button[name="Delete…"]' --click 'role=dialog >> role=button[name=/^Delete/]'`, then `api GET /api/chats`.

## Gotchas
Needs the golden seed. Two seeded titles start with "test session"; match past that prefix.
