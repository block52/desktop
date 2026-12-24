package main

import (
	"encoding/json"
	"testing"
)

func runHandStrength(t *testing.T, line string) (string, response) {
	t.Helper()
	var req request
	if err := json.Unmarshal([]byte(line), &req); err != nil {
		t.Fatal(err)
	}
	resp := handle(req)
	if resp.Error != "" {
		return "", resp
	}
	result, ok := resp.Result.(map[string]string)
	if !ok {
		t.Fatalf("unexpected result %#v", resp.Result)
	}
	return result["description"], resp
}

func TestHandStrengthMethod(t *testing.T) {
	cases := map[string]string{
		`{"id":1,"method":"handStrength","hole":["AS","AH"],"board":[]}`:                                                     "Pocket Aces",
		`{"id":1,"method":"handStrength","hole":["as","kd"]}`:                                                                "A high",
		`{"id":1,"method":"handStrength","hole":["AS","7D"],"board":["AH","7C","2D","9S"]}`:                                  "Two Pair, Aces and Sevens",
		`{"id":1,"method":"handStrength","variant":"texas-holdem","hole":["AS","KD"],"board":["3S","8S","9S","JS","QD"]}`:    "Spade Flush, Ace high",
		`{"id":1,"method":"handStrength","variant":"omaha","hole":["AS","KD","7C","2H"],"board":["3S","8S","9S","JS","QD"]}`: "Ace high",
	}
	for line, want := range cases {
		got, resp := runHandStrength(t, line)
		if resp.Error != "" {
			t.Errorf("%s: %s", line, resp.Error)
		} else if got != want {
			t.Errorf("%s: got %q, want %q", line, got, want)
		}
		if resp.ID != 1 {
			t.Errorf("%s: id %d", line, resp.ID)
		}
	}
}

func TestHandStrengthMethodErrors(t *testing.T) {
	cases := map[string]string{
		"hidden cards":   `{"id":1,"method":"handStrength","hole":["X","X"],"board":[]}`,
		"bad board card": `{"id":1,"method":"handStrength","hole":["AS","AH"],"board":["ZZ","2C","3C"]}`,
		"bad variant":    `{"id":1,"method":"handStrength","variant":"stud","hole":["AS","AH"],"board":[]}`,
		"no hole cards":  `{"id":1,"method":"handStrength","board":["2C","3C","4C"]}`,
		"duplicate card": `{"id":1,"method":"handStrength","hole":["AS","AS"],"board":[]}`,
	}
	for name, line := range cases {
		t.Run(name, func(t *testing.T) {
			if got, resp := runHandStrength(t, line); resp.Error == "" {
				t.Errorf("want an error, got %q", got)
			}
		})
	}
}
