package main

import "testing"

func TestInstaBoxAllowlistAndSecretRejection(t *testing.T) {
	allowed := []string{"instabox-box2", "instabox-box8", "instabox-box10", "instabox-box13"}
	for _, n := range allowed {
		if !allowedNodes[n] {
			t.Errorf("expected %s to be allowed", n)
		}
	}
	rejected := []string{"instabox-box1", "instabox-box9", "box2", ""}
	for _, n := range rejected {
		if allowedNodes[n] {
			t.Errorf("expected %s to be rejected", n)
		}
	}
	for _, s := range []string{"changeme", "default", "test", "secret", "password", "placeholder"} {
		if !forbiddenSecrets[s] {
			t.Errorf("expected placeholder secret %q to be rejected", s)
		}
	}
}
