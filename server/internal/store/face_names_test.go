package store

import (
	"errors"
	"strings"
	"testing"
)

func TestNormalizeFaceName(t *testing.T) {
	tests := []struct {
		name      string
		raw       string
		want      string
		wantError bool
	}{
		{name: "plain name", raw: "Rahul", want: "Rahul"},
		{name: "surrounding whitespace is trimmed", raw: "  Priya \t\n", want: "Priya"},
		{name: "inner spaces are kept", raw: "Anna Maria", want: "Anna Maria"},
		{name: "non-ascii name", raw: "Zoë 李", want: "Zoë 李"},
		{name: "exactly 80 characters", raw: strings.Repeat("é", 80), want: strings.Repeat("é", 80)},
		{name: "empty is rejected", raw: "", wantError: true},
		{name: "whitespace only is rejected", raw: "   \t ", wantError: true},
		{name: "81 characters is rejected", raw: strings.Repeat("a", 81), wantError: true},
		{name: "control characters are rejected", raw: "Ra\x00hul", wantError: true},
		{name: "inner newline is rejected", raw: "Ra\nhul", wantError: true},
		{name: "invalid utf-8 is rejected", raw: "Ra\xffhul", wantError: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got, err := NormalizeFaceName(test.raw)
			if test.wantError {
				if !errors.Is(err, ErrFaceNameInvalid) {
					t.Fatalf("expected ErrFaceNameInvalid, got %q, %v", got, err)
				}
				return
			}
			if err != nil || got != test.want {
				t.Fatalf("NormalizeFaceName(%q) = %q, %v; want %q", test.raw, got, err, test.want)
			}
		})
	}
}

func TestMergedFaceClusterName(t *testing.T) {
	tests := []struct {
		name   string
		ids    []string
		names  map[string]string
		want   string
		wantOK bool
	}{
		{name: "first selected name wins", ids: []string{"a", "b"}, names: map[string]string{"a": "Rahul", "b": "Priya"}, want: "Rahul", wantOK: true},
		{name: "unnamed target takes first named source", ids: []string{"a", "b", "c"}, names: map[string]string{"b": "Priya", "c": "Rahul"}, want: "Priya", wantOK: true},
		{name: "named and unnamed keeps the name", ids: []string{"a", "b"}, names: map[string]string{"b": "Priya"}, want: "Priya", wantOK: true},
		{name: "no names", ids: []string{"a", "b"}, names: map[string]string{}, wantOK: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got, ok := mergedFaceClusterName(test.ids, test.names)
			if got != test.want || ok != test.wantOK {
				t.Fatalf("mergedFaceClusterName = %q, %v; want %q, %v", got, ok, test.want, test.wantOK)
			}
		})
	}
}
