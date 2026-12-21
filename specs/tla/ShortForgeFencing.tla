---- MODULE ShortForgeFencing ----
EXTENDS Naturals

CONSTANTS Workers, MaxRetries

VARIABLES
  epoch,
  owner,
  retries,
  verified,
  published,
  cordoned

TypeOK ==
  /\ epoch \in Nat
  /\ retries \in 0..MaxRetries
  /\ verified \in BOOLEAN
  /\ published \in BOOLEAN
  /\ cordoned \subseteq Workers

FencingMonotonic ==
  epoch >= 1

BoundedRetries ==
  retries <= MaxRetries

NoUnverifiedPublish ==
  published => verified

Box9Excluded ==
  "instabox-box9" \in cordoned

Init ==
  /\ epoch = 1
  /\ owner \in Workers \ {"instabox-box9"}
  /\ retries = 0
  /\ verified = FALSE
  /\ published = FALSE
  /\ cordoned = {"instabox-box9"}

AdvanceEpoch ==
  /\ epoch' = epoch + 1
  /\ UNCHANGED <<owner, retries, verified, published, cordoned>>

RetryRepair ==
  /\ retries < MaxRetries
  /\ retries' = retries + 1
  /\ UNCHANGED <<epoch, owner, verified, published, cordoned>>

VerifyF07 ==
  /\ verified' = TRUE
  /\ UNCHANGED <<epoch, owner, retries, published, cordoned>>

Publish ==
  /\ verified = TRUE
  /\ published' = TRUE
  /\ UNCHANGED <<epoch, owner, retries, verified, cordoned>>

Next ==
  AdvanceEpoch \/ RetryRepair \/ VerifyF07 \/ Publish

Spec == Init /\ [][Next]_<<epoch, owner, retries, verified, published, cordoned>>
====
