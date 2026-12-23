# shift-rotation-baton

## ADDED Requirements

### Requirement: Proactive rotation
At 7h15m continuous uptime (awakeSince), the system SHALL wake the freshest rested node, mark the aging node DRAINING, and let it sleep cleanly before the 8-hour InstaBox cooldown cliff.

### Requirement: Clean sleep
A DRAINING node SHALL finish in-flight shards before sleeping.
