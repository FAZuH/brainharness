# Model setup

## Sub-features
First-run custom endpoint, one model per tier (Strong, Cheap, Vision), persistence.

## How to get to it (user POV)
Home, "Add a provider key", Provider, "Custom endpoint".

## Driving it with control-brainharness
`drive --click 'role=button[name="Add a provider key"]' --click 'role=button[name="Provider"]' --click 'role=button[name=/^Custom endpoint/]' --fill 'role=textbox[name="Custom endpoint base URL"]' <fake provider URL> --click 'role=dialog >> role=button[name="Connect"] >> nth=0' --wait 'text=Strong'`
Then pick each tier and "Save models"; `api GET /api/settings` shows `fake-tutor-1`.

## Gotchas
Several "Connect" buttons exist; the first in the dialog is the endpoint's. Use only the fake URL printed by `launch`.
