// Package pgp is the public-key half of the wallet's PGP protection: reading a public key's fingerprint,
// encrypting the wallet key to it, and finding a key on a key server. It never sees a private key: unlocking
// stays with the user's own gpg, which holds the private key, the passphrase prompt and any hardware key.
package pgp

import (
	"bytes"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/ProtonMail/go-crypto/openpgp/armor"
	"github.com/ProtonMail/go-crypto/openpgp/packet"
)

// MaxKeyChars bounds an armored key: a real one is a few thousand characters.
const MaxKeyChars = 200_000

const (
	publicKeyBlock  = "PGP PUBLIC KEY BLOCK"
	privateKeyBlock = "PGP PRIVATE KEY BLOCK"
	messageBlock    = "PGP MESSAGE"
)

// The messages the app shows as they are.
var (
	ErrNotArmoredKey = errors.New("Paste an armored PGP public key (-----BEGIN PGP PUBLIC KEY BLOCK-----).")
	ErrPrivateKey    = errors.New("That is a private key. Paste the public key only.")
	ErrNotOneKey     = errors.New("Paste exactly one PGP public key.")
	ErrUnreadable    = errors.New("Could not read that PGP key.")
	ErrCannotEncrypt = errors.New("That key cannot encrypt (it may be expired, revoked or sign-only).")
)

// readPublicKey returns the one public key in an armored block, and refuses a private key, several keys
// (in one block or in several) and anything that is not a key.
func readPublicKey(armored string) (*openpgp.Entity, error) {
	if len(armored) == 0 || len(armored) > MaxKeyChars || !strings.Contains(armored, "BEGIN "+publicKeyBlock) {
		if strings.Contains(armored, "BEGIN "+privateKeyBlock) {
			return nil, ErrPrivateKey
		}
		return nil, ErrNotArmoredKey
	}
	if strings.Contains(armored, "BEGIN "+privateKeyBlock) {
		return nil, ErrPrivateKey
	}
	if strings.Count(armored, "-----BEGIN PGP ") != 1 {
		return nil, ErrNotOneKey
	}
	block, err := armor.Decode(strings.NewReader(armored))
	if err != nil || block.Type != publicKeyBlock {
		return nil, ErrUnreadable
	}
	entities, err := openpgp.ReadKeyRing(block.Body)
	if err != nil {
		return nil, ErrUnreadable
	}
	if len(entities) != 1 {
		return nil, ErrNotOneKey
	}
	if entities[0].PrivateKey != nil {
		return nil, ErrPrivateKey
	}
	return entities[0], nil
}

func fingerprintOf(entity *openpgp.Entity) string {
	return fmt.Sprintf("%X", entity.PrimaryKey.Fingerprint)
}

// Fingerprint is the primary key's fingerprint, as upper-case hex, of exactly one armored public key.
func Fingerprint(armored string) (string, error) {
	entity, err := readPublicKey(armored)
	if err != nil {
		return "", err
	}
	return fingerprintOf(entity), nil
}

// Encrypt encrypts plaintext to exactly one armored public key and returns that key's fingerprint with the
// armored message. The user chose this exact key, so there is no web of trust to consult; an expired, revoked
// or sign-only key is refused. The message is a plain OpenPGP one (AES-256, no AEAD) so any gpg can open it.
func Encrypt(armored, plaintext string, now time.Time) (fingerprint, message string, err error) {
	entity, err := readPublicKey(armored)
	if err != nil {
		return "", "", err
	}
	if _, ok := entity.EncryptionKey(now); !ok {
		return "", "", ErrCannotEncrypt
	}
	config := &packet.Config{
		DefaultCipher:          packet.CipherAES256,
		DefaultCompressionAlgo: packet.CompressionNone,
		Time:                   func() time.Time { return now },
	}
	var out bytes.Buffer
	armorWriter, err := armor.Encode(&out, messageBlock, nil)
	if err != nil {
		return "", "", err
	}
	plain, err := openpgp.Encrypt(armorWriter, []*openpgp.Entity{entity}, nil, &openpgp.FileHints{IsBinary: true}, config)
	if err != nil {
		return "", "", ErrCannotEncrypt
	}
	if _, err = plain.Write([]byte(plaintext)); err != nil {
		return "", "", err
	}
	if err = plain.Close(); err != nil {
		return "", "", err
	}
	if err = armorWriter.Close(); err != nil {
		return "", "", err
	}
	return fingerprintOf(entity), out.String() + "\n", nil
}
