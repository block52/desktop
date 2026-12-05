package main

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

type equityResult struct {
	WinPercentages []float64 `json:"winPercentages"`
	TiePercentage  float64   `json:"tiePercentage"`
	Exact          bool      `json:"exact"`
	Runouts        int       `json:"runouts"`
}

func runEquity(t *testing.T, line string) (equityResult, response) {
	t.Helper()
	var req request
	if err := json.Unmarshal([]byte(line), &req); err != nil {
		t.Fatal(err)
	}
	resp := handle(req)
	if resp.Error != "" {
		return equityResult{}, resp
	}
	raw, err := json.Marshal(resp.Result)
	if err != nil {
		t.Fatal(err)
	}
	var out equityResult
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out, resp
}

func TestEquityMethodRiver(t *testing.T) {
	// Aces against kings on 2c 7s 9d Tc: the kings win 2 of the 44 river cards.
	got, _ := runEquity(t, `{"id":1,"method":"equity","hands":[["AS","AH"],["KS","KH"]],"board":["2C","7S","9D","TC"]}`)
	if !got.Exact || got.Runouts != 44 {
		t.Fatalf("exact=%v runouts=%d, want exact over 44", got.Exact, got.Runouts)
	}
	if want := 100 * 42.0 / 44; math.Abs(got.WinPercentages[0]-want) > 1e-9 {
		t.Errorf("aces win %.9f, want %.9f", got.WinPercentages[0], want)
	}
}

func TestEquityMethodSampledRepeatsWithTheSeed(t *testing.T) {
	line := `{"id":1,"method":"equity","hands":[["AS","KS"],["QH","QD"]],"board":[],"iterations":2000,"equitySeed":42}`
	a, _ := runEquity(t, line)
	b, _ := runEquity(t, line)
	if a.Exact || a.Runouts != 2000 {
		t.Fatalf("exact=%v runouts=%d, want 2000 sampled", a.Exact, a.Runouts)
	}
	if a.WinPercentages[0] != b.WinPercentages[0] || a.TiePercentage != b.TiePercentage {
		t.Errorf("same seed gave %v then %v", a, b)
	}
}

func TestEquityMethodErrors(t *testing.T) {
	cases := map[string]string{
		"bad card":       `{"id":1,"method":"equity","hands":[["AS","ZZ"],["KS","KH"]],"board":[]}`,
		"bad variant":    `{"id":1,"method":"equity","variant":"stud","hands":[["AS","AH"],["KS","KH"]],"board":[]}`,
		"one hand":       `{"id":1,"method":"equity","hands":[["AS","AH"]],"board":[]}`,
		"duplicate card": `{"id":1,"method":"equity","hands":[["AS","AH"],["AS","KH"]],"board":[]}`,
		"no iterations":  `{"id":1,"method":"equity","hands":[["AS","AH"],["KS","KH"]],"board":[]}`,
	}
	for name, line := range cases {
		t.Run(name, func(t *testing.T) {
			if _, resp := runEquity(t, line); resp.Error == "" || strings.TrimSpace(resp.Error) == "" {
				t.Errorf("want an error, got %+v", resp)
			}
		})
	}
}
