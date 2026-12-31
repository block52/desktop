package pgp

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// DefaultKeyServers are searched in this order, after a server the user added. Both speak HKP (/pks/lookup).
var DefaultKeyServers = []string{"https://keys.openpgp.org", "https://keyserver.ubuntu.com"}

const requestTimeout = 10 * time.Second

var (
	fingerprintOrKeyID = regexp.MustCompile(`^(?:0x)?([0-9A-Fa-f]{8}|[0-9A-Fa-f]{16}|[0-9A-Fa-f]{40}|[0-9A-Fa-f]{64})$`)
	emailAddress       = regexp.MustCompile(`^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$`)
	whitespace         = regexp.MustCompile(`\s+`)
)

// The messages the app shows as they are.
var (
	ErrBadQuery     = errors.New("Enter an email address or a key fingerprint.")
	ErrBadKeyServer = errors.New("The key server must be an https:// address.")
	ErrAmbiguous    = errors.New("That search matched more than one key. Search by fingerprint instead.")
	ErrNoKeyFound   = errors.New("No key found on the key servers. Add your own key server, or paste the key.")
)

// keyQuery is an email, or a fingerprint / key id as upper-case hex without a 0x.
type keyQuery struct {
	email bool
	value string
}

// parseKeyQuery reads an email address, or a fingerprint / key id with or without spaces and a 0x prefix.
func parseKeyQuery(raw string) (keyQuery, error) {
	trimmed := strings.TrimSpace(raw)
	if emailAddress.MatchString(trimmed) {
		return keyQuery{email: true, value: trimmed}, nil
	}
	if hex := fingerprintOrKeyID.FindStringSubmatch(whitespace.ReplaceAllString(trimmed, "")); hex != nil {
		return keyQuery{value: strings.ToUpper(hex[1])}, nil
	}
	return keyQuery{}, ErrBadQuery
}

// normalizeKeyServer accepts only https, with nothing after the host but an optional port: the lookup path is ours to add.
func normalizeKeyServer(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return "", ErrBadKeyServer
	}
	return "https://" + strings.ToLower(u.Host), nil
}

func lookupURL(server string, query keyQuery) string {
	search := query.value
	if !query.email {
		search = "0x" + query.value
	}
	return server + "/pks/lookup?op=get&options=mr&search=" + url.QueryEscape(search)
}

// FoundKey is a public key a key server answered with, and where it came from.
type FoundKey struct {
	Armored     string `json:"armored"`
	Fingerprint string `json:"fingerprint"`
	Server      string `json:"server"`
}

// Finder looks keys up over HTTPS. The zero value uses DefaultKeyServers and a client that refuses redirects,
// so an answer only ever comes from the https address that was asked.
type Finder struct {
	Servers []string
	Client  *http.Client
}

func (f Finder) client() *http.Client {
	if f.Client != nil {
		return f.Client
	}
	return &http.Client{
		Timeout:       requestTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("the key server redirected") },
	}
}

// Find looks a public key up on the user's key server first, then the popular ones. A key server is only a
// directory: anyone can upload a key for any email, so the caller must show the fingerprint for the user to
// confirm. A fingerprint search must return that very key; a short key id (which can be forged) must at least
// end the same way.
func (f Finder) Find(ctx context.Context, rawQuery, customServer string) (FoundKey, error) {
	query, err := parseKeyQuery(rawQuery)
	if err != nil {
		return FoundKey{}, err
	}
	servers := f.Servers
	if servers == nil {
		servers = DefaultKeyServers
	}
	if strings.TrimSpace(customServer) != "" {
		custom, err := normalizeKeyServer(customServer)
		if err != nil {
			return FoundKey{}, err
		}
		servers = append([]string{custom}, servers...)
	}

	client := f.client()
	asked := map[string]bool{}
	ambiguous := false
	for _, server := range servers {
		if asked[server] {
			continue
		}
		asked[server] = true
		// Unreachable, slow, redirecting or refusing: try the next server.
		armored, ok := fetchKey(ctx, client, lookupURL(server, query))
		if !ok {
			continue
		}
		fingerprint, err := Fingerprint(armored)
		if err != nil {
			if errors.Is(err, ErrNotOneKey) {
				ambiguous = true
			}
			continue
		}
		if !query.email && !strings.HasSuffix(fingerprint, query.value) {
			continue
		}
		return FoundKey{Armored: armored, Fingerprint: fingerprint, Server: server}, nil
	}
	if ambiguous {
		return FoundKey{}, ErrAmbiguous
	}
	return FoundKey{}, ErrNoKeyFound
}

func fetchKey(ctx context.Context, client *http.Client, address string) (string, bool) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return "", false
	}
	req.Header.Set("Accept", "application/pgp-keys")
	resp, err := client.Do(req)
	if err != nil {
		return "", false
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return "", false
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, MaxKeyChars+1))
	if err != nil || len(body) == 0 || len(body) > MaxKeyChars || !strings.Contains(string(body), "BEGIN "+publicKeyBlock) {
		return "", false
	}
	return strings.TrimSpace(string(body)), true
}
