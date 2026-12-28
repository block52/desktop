package pgp

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestParseKeyQuery(t *testing.T) {
	const fp = "0123456789ABCDEF0123456789ABCDEF01234567"
	if q, err := parseKeyQuery(" me@example.com "); err != nil || !q.email || q.value != "me@example.com" {
		t.Fatalf("email: %+v %v", q, err)
	}
	for _, raw := range []string{"0123 4567 89ab cdef 0123 4567 89ab cdef 0123 4567", "0x" + strings.ToLower(fp), fp} {
		if q, err := parseKeyQuery(raw); err != nil || q.email || q.value != fp {
			t.Fatalf("%q: %+v %v", raw, q, err)
		}
	}
	if q, err := parseKeyQuery("89ABCDEF01234567"); err != nil || q.value != "89ABCDEF01234567" {
		t.Fatalf("key id: %+v %v", q, err)
	}
	for _, bad := range []string{"hello", "", "0x123"} {
		if _, err := parseKeyQuery(bad); !errors.Is(err, ErrBadQuery) {
			t.Fatalf("%q: %v", bad, err)
		}
	}
}

func TestNormalizeKeyServer(t *testing.T) {
	for raw, want := range map[string]string{
		"https://keys.example.org/":      "https://keys.example.org",
		" https://Keys.Example.org:8443": "https://keys.example.org:8443",
	} {
		if got, err := normalizeKeyServer(raw); err != nil || got != want {
			t.Fatalf("%q: %q %v", raw, got, err)
		}
	}
	for _, bad := range []string{"http://keys.example.org", "https://u:p@keys.example.org", "https://keys.example.org/?a=1", "https://keys.example.org/#x", "keys.example.org", ""} {
		if _, err := normalizeKeyServer(bad); !errors.Is(err, ErrBadKeyServer) {
			t.Fatalf("%q: %v", bad, err)
		}
	}
}

// keyServer is an HTTPS key server that answers every lookup with reply, and records what it was asked.
func keyServer(t *testing.T, reply func(w http.ResponseWriter, r *http.Request)) (*httptest.Server, *[]string) {
	t.Helper()
	var asked []string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.URL.Path+"?"+r.URL.RawQuery+" accept="+r.Header.Get("Accept"))
		reply(w, r)
	}))
	t.Cleanup(server.Close)
	return server, &asked
}

func serve(body string) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(body)) }
}

func notFound(w http.ResponseWriter, _ *http.Request) {
	http.Error(w, "Not found", http.StatusNotFound)
}

// finder trusts the test servers' certificate but keeps the real client's refusal to follow redirects.
func finder(first *httptest.Server, servers ...string) Finder {
	client := first.Client()
	client.CheckRedirect = Finder{}.client().CheckRedirect
	return Finder{Servers: servers, Client: client}
}

func TestFindAsksTheUsersServerFirstThenTheOthers(t *testing.T) {
	mine, askedMine := keyServer(t, notFound)
	other, askedOther := keyServer(t, notFound)
	_, err := finder(mine, other.URL, mine.URL).Find(context.Background(), "me@example.com", mine.URL+"/")
	if !errors.Is(err, ErrNoKeyFound) {
		t.Fatalf("error %v", err)
	}
	want := "/pks/lookup?op=get&options=mr&search=me%40example.com accept=application/pgp-keys"
	if len(*askedMine) != 1 || (*askedMine)[0] != want {
		t.Fatalf("the user's server was asked %v", *askedMine)
	}
	if len(*askedOther) != 1 || (*askedOther)[0] != want {
		t.Fatalf("the other server was asked %v", *askedOther)
	}
}

func TestFindReturnsTheKeyFromTheFirstServerThatHasIt(t *testing.T) {
	entity := newEntity(t, testNow, 0)
	key := publicArmor(t, entity)
	empty, _ := keyServer(t, notFound)
	down, _ := keyServer(t, notFound)
	down.Close()
	has, asked := keyServer(t, serve("\n"+key+"\n"))

	fp := fingerprintOf(entity)
	for _, query := range []string{"me@example.com", fp, "0x" + strings.ToLower(fp), fp[24:]} {
		found, err := finder(has, empty.URL, down.URL, has.URL).Find(context.Background(), query, "")
		if err != nil {
			t.Fatalf("%q: %v", query, err)
		}
		if found.Fingerprint != fp || found.Server != has.URL || found.Armored != strings.TrimSpace(key) {
			t.Fatalf("%q: found %+v", query, found)
		}
	}
	if !strings.Contains((*asked)[1], "search=0x"+fp) {
		t.Fatalf("a fingerprint was looked up as %q", (*asked)[1])
	}
}

func TestFindRefusesAKeyThatIsNotTheOneAskedFor(t *testing.T) {
	has, _ := keyServer(t, serve(publicArmor(t, newEntity(t, testNow, 0))))
	other := fingerprintOf(newEntity(t, testNow, 0))
	if _, err := finder(has, has.URL).Find(context.Background(), other, ""); !errors.Is(err, ErrNoKeyFound) {
		t.Fatalf("error %v", err)
	}
}

func TestFindRefusesRedirectsJunkAndOversizedAnswers(t *testing.T) {
	key := publicArmor(t, newEntity(t, testNow, 0))
	has, askedHas := keyServer(t, serve(key))
	redirecting, _ := keyServer(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, has.URL+r.URL.Path+"?"+r.URL.RawQuery, http.StatusFound)
	})
	junk, _ := keyServer(t, serve("<html>"))
	huge, _ := keyServer(t, serve(key+strings.Repeat(" ", MaxKeyChars)))
	for name, server := range map[string]*httptest.Server{"redirecting": redirecting, "junk": junk, "huge": huge} {
		if _, err := finder(has, server.URL).Find(context.Background(), "me@example.com", ""); !errors.Is(err, ErrNoKeyFound) {
			t.Fatalf("%s: error %v", name, err)
		}
	}
	if len(*askedHas) != 0 {
		t.Fatalf("the redirect was followed: %v", *askedHas)
	}
}

func TestFindAsksForAFingerprintWhenAnEmailMatchesSeveralKeys(t *testing.T) {
	several, _ := keyServer(t, serve(publicArmor(t, newEntity(t, testNow, 0), newEntity(t, testNow, 0))))
	if _, err := finder(several, several.URL).Find(context.Background(), "me@example.com", ""); !errors.Is(err, ErrAmbiguous) {
		t.Fatalf("error %v", err)
	}
}

func TestFindRefusesABadQueryOrServerBeforeAsking(t *testing.T) {
	has, asked := keyServer(t, serve(publicArmor(t, newEntity(t, testNow, 0))))
	if _, err := finder(has, has.URL).Find(context.Background(), "hello", ""); !errors.Is(err, ErrBadQuery) {
		t.Fatalf("error %v", err)
	}
	if _, err := finder(has, has.URL).Find(context.Background(), "me@example.com", "http://keys.example.org"); !errors.Is(err, ErrBadKeyServer) {
		t.Fatalf("error %v", err)
	}
	if len(*asked) != 0 {
		t.Fatalf("asked %v", *asked)
	}
}
