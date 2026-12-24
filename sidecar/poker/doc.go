// Package poker is the sidecar's copy of the poker engine's hand evaluator and
// all-in equity (block52/poker-vm, pvm/go/engine: card.go, evaluator.go,
// evaluator_omaha.go, equity.go, describe.go), copied from poker-vm commit efab231e2
// (#2811, 2026-12-01).
//
// It is a copy rather than an import because poker-vm is a private repository
// and this one is public: the desktop's CI, release builds and outside
// contributors cannot fetch it. The engine stays the source of truth; when it
// changes, copy the files again, keep this commit reference current, and run
// the tests, which check the numbers against a corpus captured from the SDK.
// Only the package clause and the variant type (variant.go) differ from the
// engine. strength.go (a hand's words before showdown) is this package's own.
package poker
