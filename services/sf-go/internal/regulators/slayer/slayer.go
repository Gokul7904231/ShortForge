package slayer

import "errors"

// ContainmentPostconditions enforces the 4-postcondition Slayer containment proof.
type ContainmentPostconditions struct {
	KillConfirmed          bool
	LeaseRevoked           bool
	FencingEpochIncremented bool
	WorkerCordoned         bool
}

type IncidentStatus string

const (
	StatusOpen      IncidentStatus = "OPEN"
	StatusContained IncidentStatus = "CONTAINED"
)

type ContainmentResult struct {
	Status                IncidentStatus
	EmittedHealerRequest  bool
}

var ErrIncompleteContainment = errors.New("SLAYER_CONTAINMENT_INCOMPLETE")

// Contain transitions to CONTAINED only when all 4 postconditions hold.
// Slayer emits a HEALER_PRIORITY_REQUEST rather than commanding Healer directly.
func Contain(p ContainmentPostconditions) (ContainmentResult, error) {
	if !p.KillConfirmed || !p.LeaseRevoked || !p.FencingEpochIncremented || !p.WorkerCordoned {
		return ContainmentResult{Status: StatusOpen}, ErrIncompleteContainment
	}
	return ContainmentResult{
		Status:               StatusContained,
		EmittedHealerRequest: true,
	}, nil
}
