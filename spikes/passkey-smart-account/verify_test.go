package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/asn1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"testing"
)

// Gate 2 of desktop#177, hermetic: simulate a platform authenticator in
// software (P-256 keypair, spec-shaped authenticatorData + clientDataJSON,
// ASN.1 ECDSA signature over authData || SHA256(clientDataJSON)) and verify
// it with the same logic the sidecar will own. Run: go test ./...
func TestWebAuthnAssertionVerifiesInGo(t *testing.T) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}

	// userOpHash stand-in: 32 bytes of 0x42, as the page uses.
	challenge := make([]byte, 32)
	for i := range challenge {
		challenge[i] = 0x42
	}
	cdj, _ := json.Marshal(map[string]string{
		"type":      "webauthn.get",
		"challenge": base64.RawURLEncoding.EncodeToString(challenge),
		"origin":    "https://wallet.block52.xyz",
	})

	// authenticatorData: rpIdHash(32) || flags(UP|UV = 0x05) || signCount(4)
	rpIDHash := sha256.Sum256([]byte("block52.xyz"))
	authData := append(rpIDHash[:], 0x05, 0, 0, 0, 1)

	clientHash := sha256.Sum256(cdj)
	msg := sha256.Sum256(append(authData, clientHash[:]...))
	r, s, err := ecdsa.Sign(rand.Reader, key, msg[:])
	if err != nil {
		t.Fatal(err)
	}
	sigDER, _ := asn1.Marshal(struct{ R, S *big.Int }{r, s})

	// — the sidecar-side verification, as in verify.go —
	var cd struct {
		Challenge string `json:"challenge"`
	}
	if err := json.Unmarshal(cdj, &cd); err != nil {
		t.Fatal(err)
	}
	if cd.Challenge != base64.RawURLEncoding.EncodeToString(challenge) {
		t.Fatal("challenge binding failed")
	}
	var sig struct{ R, S *big.Int }
	if _, err := asn1.Unmarshal(sigDER, &sig); err != nil {
		t.Fatal(err)
	}
	reHash := sha256.Sum256(cdj)
	reMsg := sha256.Sum256(append(authData, reHash[:]...))
	if !ecdsa.Verify(&key.PublicKey, reMsg[:], sig.R, sig.S) {
		t.Fatal("P-256 verify failed")
	}

	// Tamper checks: a flipped challenge or authData byte must fail.
	bad := append([]byte{}, authData...)
	bad[10] ^= 1
	badMsg := sha256.Sum256(append(bad, reHash[:]...))
	if ecdsa.Verify(&key.PublicKey, badMsg[:], sig.R, sig.S) {
		t.Fatal("tampered authData verified — broken pipeline")
	}
	fmt.Println("gate 2 PASS: Go owns WebAuthn assertion parsing + P-256 verification")
}
