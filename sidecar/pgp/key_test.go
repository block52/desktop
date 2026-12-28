package pgp

import (
	"bytes"
	"errors"
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/ProtonMail/go-crypto/openpgp/armor"
	"github.com/ProtonMail/go-crypto/openpgp/packet"
)

var testNow = time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

func newEntity(t *testing.T, created time.Time, lifetimeSecs uint32) *openpgp.Entity {
	t.Helper()
	config := &packet.Config{Algorithm: packet.PubKeyAlgoEdDSA, Time: func() time.Time { return created }, KeyLifetimeSecs: lifetimeSecs}
	entity, err := openpgp.NewEntity("Test", "", "test@example.com", config)
	if err != nil {
		t.Fatal(err)
	}
	return entity
}

func armored(t *testing.T, blockType string, write func(io.Writer) error) string {
	t.Helper()
	var out bytes.Buffer
	w, err := armor.Encode(&out, blockType, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := write(w); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return out.String()
}

func publicArmor(t *testing.T, entities ...*openpgp.Entity) string {
	return armored(t, publicKeyBlock, func(w io.Writer) error {
		for _, entity := range entities {
			if err := entity.Serialize(w); err != nil {
				return err
			}
		}
		return nil
	})
}

func TestFingerprint(t *testing.T) {
	entity := newEntity(t, testNow, 0)
	got, err := Fingerprint(publicArmor(t, entity))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 40 || got != strings.ToUpper(got) || got != fingerprintOf(entity) {
		t.Fatalf("fingerprint %q", got)
	}
}

func TestRefusesWhatIsNotOnePublicKey(t *testing.T) {
	one, two := newEntity(t, testNow, 0), newEntity(t, testNow, 0)
	private := armored(t, privateKeyBlock, func(w io.Writer) error { return one.SerializePrivate(w, nil) })
	// A private key relabelled as a public block must still be refused.
	disguised := armored(t, publicKeyBlock, func(w io.Writer) error { return one.SerializePrivate(w, nil) })
	cases := []struct {
		name  string
		input string
		want  error
	}{
		{"empty", "", ErrNotArmoredKey},
		{"plain text", "hello", ErrNotArmoredKey},
		{"too long", publicArmor(t, one) + strings.Repeat(" ", MaxKeyChars), ErrNotArmoredKey},
		{"a private key", private, ErrPrivateKey},
		{"a private key in a public block", disguised, ErrPrivateKey},
		{"public and private together", publicArmor(t, one) + private, ErrPrivateKey},
		{"two keys in one block", publicArmor(t, one, two), ErrNotOneKey},
		{"two blocks", publicArmor(t, one) + "\n" + publicArmor(t, two), ErrNotOneKey},
		{"a broken block", "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nabc\n-----END PGP PUBLIC KEY BLOCK-----\n", ErrUnreadable},
	}
	for _, c := range cases {
		if _, err := Fingerprint(c.input); !errors.Is(err, c.want) {
			t.Errorf("%s: Fingerprint error %v, want %v", c.name, err, c.want)
		}
		if _, _, err := Encrypt(c.input, "secret", testNow); !errors.Is(err, c.want) {
			t.Errorf("%s: Encrypt error %v, want %v", c.name, err, c.want)
		}
	}
}

func TestEncryptOpensWithThePrivateKey(t *testing.T) {
	entity := newEntity(t, testNow, 0)
	secret := strings.Repeat("ab", 32)
	fingerprint, message, err := Encrypt(publicArmor(t, entity), secret, testNow)
	if err != nil {
		t.Fatal(err)
	}
	if fingerprint != fingerprintOf(entity) {
		t.Fatalf("fingerprint %q", fingerprint)
	}
	if !strings.Contains(message, "BEGIN PGP MESSAGE") || strings.Contains(message, secret) {
		t.Fatalf("message is not an armored ciphertext: %q", message)
	}
	block, err := armor.Decode(strings.NewReader(message))
	if err != nil {
		t.Fatal(err)
	}
	details, err := openpgp.ReadMessage(block.Body, openpgp.EntityList{entity}, nil, &packet.Config{Time: func() time.Time { return testNow }})
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(details.UnverifiedBody)
	if err != nil {
		t.Fatal(err)
	}
	if string(plain) != secret {
		t.Fatalf("decrypted %q", plain)
	}
}

func TestEncryptRefusesAnExpiredKey(t *testing.T) {
	entity := newEntity(t, testNow.Add(-48*time.Hour), 3600)
	key := publicArmor(t, entity)
	if _, _, err := Encrypt(key, "secret", testNow); !errors.Is(err, ErrCannotEncrypt) {
		t.Fatalf("error %v, want %v", err, ErrCannotEncrypt)
	}
	// The same key was fine while it was valid, and its fingerprint can still be read.
	if _, _, err := Encrypt(key, "secret", testNow.Add(-48*time.Hour).Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if _, err := Fingerprint(key); err != nil {
		t.Fatal(err)
	}
}

// The wallet is unlocked with the user's own gpg, so a message from here must open there.
func TestRealGpgOpensTheMessage(t *testing.T) {
	if _, err := exec.LookPath("gpg"); err != nil {
		t.Skip("gpg is not installed")
	}
	home, err := os.MkdirTemp("", "b52-gpgtest-")
	if err != nil {
		t.Fatal(err)
	}
	gpg := func(stdin string, args ...string) string {
		t.Helper()
		cmd := exec.Command("gpg", append([]string{"--homedir", home, "--batch", "--no-tty", "--quiet"}, args...)...)
		cmd.Stdin = strings.NewReader(stdin)
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		out, err := cmd.Output()
		if err != nil {
			t.Fatalf("gpg %v: %v\n%s", args, err, stderr.String())
		}
		return string(out)
	}
	t.Cleanup(func() {
		_ = exec.Command("gpgconf", "--homedir", home, "--kill", "gpg-agent").Run()
		_ = os.RemoveAll(home)
	})
	if err := os.Chmod(home, 0o700); err != nil {
		t.Fatal(err)
	}

	for _, algo := range []string{"default", "rsa3072"} {
		name := "Test " + algo
		gpg("", "--passphrase", "", "--quick-gen-key", name+" <test@example.com>", algo, "default", "never")
		if algo == "rsa3072" {
			// gpg's default RSA key has no encryption subkey; add one, as a key made in the usual dialog has.
			if _, _, err := Encrypt(gpg("", "--armor", "--export", name), "secret", time.Now()); !errors.Is(err, ErrCannotEncrypt) {
				t.Fatalf("a sign-only key gave %v", err)
			}
			primary := strings.Split(strings.SplitN(gpg("", "--with-colons", "--fingerprint", name), "fpr:", 2)[1], ":")[8]
			gpg("", "--passphrase", "", "--quick-add-key", primary, "rsa3072", "encr", "never")
		}
		publicKey := gpg("", "--armor", "--export", name)
		listing := gpg("", "--with-colons", "--fingerprint", name)

		secret := strings.Repeat("cd", 32)
		fingerprint, message, err := Encrypt(publicKey, secret, time.Now())
		if err != nil {
			t.Fatalf("%s: %v", algo, err)
		}
		if !strings.Contains(listing, "fpr:::::::::"+fingerprint+":") {
			t.Fatalf("%s: gpg does not list fingerprint %s", algo, fingerprint)
		}
		if got := gpg(message, "--decrypt"); got != secret {
			t.Fatalf("%s: gpg decrypted %q", algo, got)
		}
		if _, err := Fingerprint(gpg("", "--armor", "--export-secret-keys", name)); !errors.Is(err, ErrPrivateKey) {
			t.Fatalf("%s: a gpg private key gave %v", algo, err)
		}
	}
}
