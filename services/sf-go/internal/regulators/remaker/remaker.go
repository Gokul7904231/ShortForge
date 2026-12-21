package remaker

import "errors"

const MaxAllowedAttempts = 2

var ErrRepairCapExceeded = errors.New("REMAKER_CAP_EXCEEDED_ROLLBACK_TO_BASELINE")

// AllowRepair enforces bounded repair attempts (max_allowed=2; attempt>=3 fails closed).
func AllowRepair(attempt int) error {
	if attempt < 1 || attempt > MaxAllowedAttempts {
		return ErrRepairCapExceeded
	}
	return nil
}
