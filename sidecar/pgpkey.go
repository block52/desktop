package main

import (
	"context"
	"time"

	"github.com/block52/desktop/sidecar/pgp"
)

// The public-key half of the wallet's PGP protection (see pgp/key.go). Unlocking is not here: that is the user's
// own gpg, which holds the private key.

// pgpEncrypt encrypts the wallet key to a public key, for the vault file to keep.
func pgpEncrypt(req request) response {
	fingerprint, armored, err := pgp.Encrypt(req.PublicKey, req.Plaintext, time.Now())
	if err != nil {
		return response{ID: req.ID, Error: err.Error()}
	}
	return response{ID: req.ID, Result: map[string]string{"fingerprint": fingerprint, "armored": armored}}
}

// pgpFindKey looks a public key up on the user's key server, then the popular ones.
func pgpFindKey(req request) response {
	found, err := pgp.Finder{}.Find(context.Background(), req.Query, req.KeyServer)
	if err != nil {
		return response{ID: req.ID, Error: err.Error()}
	}
	return response{ID: req.ID, Result: found}
}
