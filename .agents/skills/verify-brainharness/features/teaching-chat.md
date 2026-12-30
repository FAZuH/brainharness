# Teaching chat

## Sub-features
Start a session, receive the reply, reply persists.

## How to get to it (user POV)
Home, type in "What do you want to learn?", "Start session".

## Driving it with control-brainharness
`connect-fake`, then `drive --fill 'role=textbox[name="What do you want to learn?"]' 'Teach me how tides work' --click 'role=button[name="Start session"]' --wait 'text=from the fake tutor!'`
