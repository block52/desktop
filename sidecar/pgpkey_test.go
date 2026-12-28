package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/ProtonMail/go-crypto/openpgp/armor"
)

func testPublicKey(t *testing.T) string {
	t.Helper()
	entity, err := openpgp.NewEntity("Test", "", "test@example.com", nil)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	w, err := armor.Encode(&out, "PGP PUBLIC KEY BLOCK", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := entity.Serialize(w); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return out.String()
}

func callPgp(t *testing.T, fields map[string]any) response {
	t.Helper()
	line, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	var req request
	if err := json.Unmarshal(line, &req); err != nil {
		t.Fatal(err)
	}
	return handle(req)
}

func TestPgpMethods(t *testing.T) {
	key := testPublicKey(t)

	encrypted := callPgp(t, map[string]any{"id": 2, "method": "pgpEncrypt", "publicKey": key, "plaintext": "a wallet key"})
	if encrypted.Error != "" || encrypted.ID != 2 {
		t.Fatalf("pgpEncrypt: %+v", encrypted)
	}
	result := encrypted.Result.(map[string]string)
	if len(result["fingerprint"]) != 40 || !strings.Contains(result["armored"], "BEGIN PGP MESSAGE") || strings.Contains(result["armored"], "a wallet key") {
		t.Fatalf("pgpEncrypt result %+v", result)
	}

	if resp := callPgp(t, map[string]any{"id": 3, "method": "pgpEncrypt", "publicKey": "hello", "plaintext": "x"}); !strings.Contains(resp.Error, "armored PGP public key") {
		t.Fatalf("pgpEncrypt with junk: %+v", resp)
	}
	// A bad search is refused before any key server is asked.
	if resp := callPgp(t, map[string]any{"id": 4, "method": "pgpFindKey", "query": "hello"}); !strings.Contains(resp.Error, "email address or a key fingerprint") {
		t.Fatalf("pgpFindKey with junk: %+v", resp)
	}
}
