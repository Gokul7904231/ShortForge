## Requirements

### Requirement: Normalized Provider and Offer Catalog
`internal/router/` MUST model compute pools as `Provider -> Account -> Offer -> ProvisionedResource` across InstaBox (`box2–8`, `box10–13`; excluding `box1` and `box9`), RunPod, Modal, Daytona, Kaggle (runtime GPU discovery), and Local Worker.

#### Scenario: Excluded InstaBox nodes cannot be registered
- **GIVEN** an offer or resource referencing `instabox-box1` or `instabox-box9`
- **WHEN** registered in the catalog
- **THEN** registration fails closed
