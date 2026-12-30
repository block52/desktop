// Verifies a WebAuthn ES256 assertion the way the sidecar would (desktop#177
// gate 2): extract the P-256 pubkey from the enrollment attestation, rebuild
// the signed message (authenticatorData || SHA256(clientDataJSON)), check the
// challenge is our fake userOpHash (32 bytes of 0x42), verify the signature.
package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"os"

	"encoding/asn1"

	"github.com/fxamacker/cbor/v2"
)

type input struct {
	Enroll struct {
		AttestationObject string `json:"attestationObject"`
	} `json:"enroll"`
	Assert struct {
		AuthenticatorData string `json:"authenticatorData"`
		ClientDataJSON    string `json:"clientDataJSON"`
		Signature         string `json:"signature"`
	} `json:"assert"`
}

func b64u(s string) []byte {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		panic(err)
	}
	return b
}

func main() {
	var in input
	if err := json.NewDecoder(os.Stdin).Decode(&in); err != nil {
		fmt.Println("FAIL: bad input:", err)
		os.Exit(1)
	}

	// Enrollment: attestationObject(CBOR).authData → attested credential data → COSE key.
	var att struct {
		AuthData []byte `cbor:"authData"`
	}
	if err := cbor.Unmarshal(b64u(in.Enroll.AttestationObject), &att); err != nil {
		fmt.Println("FAIL: attestation CBOR:", err)
		os.Exit(1)
	}
	// authData: rpIdHash(32) flags(1) counter(4) | aaguid(16) credIdLen(2) credId | COSE key
	ad := att.AuthData
	credIDLen := int(ad[53])<<8 | int(ad[54])
	coseBytes := ad[55+credIDLen:]
	var cose map[int]interface{}
	if err := cbor.Unmarshal(coseBytes, &cose); err != nil {
		fmt.Println("FAIL: COSE key CBOR:", err)
		os.Exit(1)
	}
	x := new(big.Int).SetBytes(cose[-2].([]byte))
	y := new(big.Int).SetBytes(cose[-3].([]byte))
	pub := &ecdsa.PublicKey{Curve: elliptic.P256(), X: x, Y: y}

	// Assertion: challenge binding, then signature over authData || SHA256(clientDataJSON).
	cdj := b64u(in.Assert.ClientDataJSON)
	var cd struct {
		Type      string `json:"type"`
		Challenge string `json:"challenge"`
		Origin    string `json:"origin"`
	}
	if err := json.Unmarshal(cdj, &cd); err != nil {
		fmt.Println("FAIL: clientDataJSON:", err)
		os.Exit(1)
	}
	want := make([]byte, 32)
	for i := range want {
		want[i] = 0x42
	}
	if cd.Challenge != base64.RawURLEncoding.EncodeToString(want) {
		fmt.Println("FAIL: challenge mismatch — got", cd.Challenge)
		os.Exit(1)
	}
	clientHash := sha256.Sum256(cdj)
	msg := sha256.Sum256(append(b64u(in.Assert.AuthenticatorData), clientHash[:]...))

	var sig struct{ R, S *big.Int }
	if _, err := asn1.Unmarshal(b64u(in.Assert.Signature), &sig); err != nil {
		fmt.Println("FAIL: signature ASN.1:", err)
		os.Exit(1)
	}
	if ecdsa.Verify(pub, msg[:], sig.R, sig.S) {
		fmt.Printf("PASS: P-256 WebAuthn assertion verified in Go — challenge bound to the fake userOpHash, origin %s, pubkey (%s…, %s…)\n",
			cd.Origin, x.Text(16)[:8], y.Text(16)[:8])
	} else {
		fmt.Println("FAIL: ECDSA verify returned false")
		os.Exit(1)
	}
}
