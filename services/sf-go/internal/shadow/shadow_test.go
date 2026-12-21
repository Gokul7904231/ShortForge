package shadow

import "testing"

func TestAdvisoryOnlyAndDisagreementRate(t *testing.T) {
	l := NewDecisionLedger()

	// ALLOW stays ALLOW even if shadow proposes DENY.
	eff1 := l.Record("route-1", "ALLOW", "DENY", "ascalon-4b", 0.72)
	if eff1 != "ALLOW" {
		t.Fatalf("shadow overrode deterministic outcome: got %s", eff1)
	}
	// Permanent box9 quarantine cannot be overridden by shadow proposal.
	eff2 := l.Record("box9-check", "QUARANTINED", "ALLOW", "aer-core", 0.99)
	if eff2 != "QUARANTINED" {
		t.Fatalf("shadow overrode box9 quarantine: got %s", eff2)
	}
	// Agreement case.
	eff3 := l.Record("route-2", "ALLOW", "ALLOW", "ascalon-4b", 0.91)
	if eff3 != "ALLOW" {
		t.Fatalf("unexpected outcome: %s", eff3)
	}

	rate := l.DisagreementRate()
	if rate < 0.66 || rate > 0.67 {
		t.Fatalf("expected disagreement rate ~0.6667, got %f", rate)
	}
}
