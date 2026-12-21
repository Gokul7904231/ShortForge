package shadow

import "sync"

type DecisionRecord struct {
	Key                  string
	DeterministicOutcome string
	ShadowProposal       string
	ModelName            string
	NumPredict           int
	Confidence           float64
	Disagreed            bool
}

// DecisionLedger records advisory-only shadow proposals without ever overriding
// deterministic F00-F07 gates, Slayer containment, fencing tokens, or box9 quarantine.
type DecisionLedger struct {
	mu          sync.Mutex
	records     []DecisionRecord
	disagreeCnt int
}

func NewDecisionLedger() *DecisionLedger {
	return &DecisionLedger{}
}

// Record stores a shadow proposal alongside the deterministic outcome and returns
// the effective outcome, which is ALWAYS the deterministic outcome.
func (l *DecisionLedger) Record(key, deterministicOutcome, shadowProposal, model string, confidence float64) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	disagreed := deterministicOutcome != shadowProposal
	if disagreed {
		l.disagreeCnt++
	}
	l.records = append(l.records, DecisionRecord{
		Key:                  key,
		DeterministicOutcome: deterministicOutcome,
		ShadowProposal:       shadowProposal,
		ModelName:            model,
		NumPredict:           1536,
		Confidence:           confidence,
		Disagreed:            disagreed,
	})
	return deterministicOutcome
}

func (l *DecisionLedger) DisagreementRate() float64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.records) == 0 {
		return 0
	}
	return float64(l.disagreeCnt) / float64(len(l.records))
}
