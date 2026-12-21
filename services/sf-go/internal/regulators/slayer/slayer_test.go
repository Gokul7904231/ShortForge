package slayer

import (
	"errors"
	"testing"
)

func TestFourPostconditionContainment(t *testing.T) {
	cases := []ContainmentPostconditions{
		{KillConfirmed: false, LeaseRevoked: true, FencingEpochIncremented: true, WorkerCordoned: true},
		{KillConfirmed: true, LeaseRevoked: false, FencingEpochIncremented: true, WorkerCordoned: true},
		{KillConfirmed: true, LeaseRevoked: true, FencingEpochIncremented: false, WorkerCordoned: true},
		{KillConfirmed: true, LeaseRevoked: true, FencingEpochIncremented: true, WorkerCordoned: false},
	}
	for i, c := range cases {
		if _, err := Contain(c); !errors.Is(err, ErrIncompleteContainment) {
			t.Fatalf("case %d: expected ErrIncompleteContainment, got %v", i, err)
		}
	}
	res, err := Contain(ContainmentPostconditions{
		KillConfirmed: true, LeaseRevoked: true, FencingEpochIncremented: true, WorkerCordoned: true,
	})
	if err != nil || res.Status != StatusContained || !res.EmittedHealerRequest {
		t.Fatalf("expected CONTAINED + HEALER_PRIORITY_REQUEST, got res=%+v err=%v", res, err)
	}
}
