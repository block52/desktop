// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { GameVariant } from "@block52/poker-vm-sdk";
import { useHandStrength } from "./useHandStrength";

type Bridge = NonNullable<NonNullable<Window["electronAPI"]>["handStrength"]>;

function installBridge(describeHand: Bridge["describe"]): void {
    window.electronAPI = { handStrength: { describe: describeHand } } as unknown as Window["electronAPI"];
}

afterEach(() => {
    window.electronAPI = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe("useHandStrength", () => {
    it("asks the Go sidecar for the words, with the game's variant", async () => {
        const describeHand = vi.fn<Bridge["describe"]>().mockResolvedValue("Pair of Aces");
        installBridge(describeHand);

        const { result } = renderHook(() => useHandStrength(["AS", "7D"], ["AH", "2C", "9D"], GameVariant.TEXAS_HOLDEM));

        expect(result.current).toBeNull();
        await waitFor(() => expect(result.current).toBe("Pair of Aces"));
        expect(describeHand).toHaveBeenCalledExactlyOnceWith({ hole: ["AS", "7D"], board: ["AH", "2C", "9D"], variant: "texas-holdem" });
    });

    it("asks again only when the cards change, and shows nothing while the new street is on its way", async () => {
        const describeHand = vi.fn<Bridge["describe"]>().mockResolvedValueOnce("Pocket Aces").mockResolvedValueOnce("Trip Aces");
        installBridge(describeHand);

        const { result, rerender } = renderHook(({ board }: { board: string[] }) => useHandStrength(["AS", "AD"], board, undefined), {
            initialProps: { board: [] as string[] }
        });
        await waitFor(() => expect(result.current).toBe("Pocket Aces"));

        rerender({ board: [] });
        expect(describeHand).toHaveBeenCalledTimes(1);

        rerender({ board: ["AH", "2C", "9D"] });
        expect(result.current).toBeNull();
        await waitFor(() => expect(result.current).toBe("Trip Aces"));
        expect(describeHand).toHaveBeenCalledTimes(2);
    });

    it("does not ask about hidden or missing hole cards", () => {
        const describeHand = vi.fn<Bridge["describe"]>();
        installBridge(describeHand);

        expect(renderHook(() => useHandStrength(["X", "X"], [], undefined)).result.current).toBeNull();
        expect(renderHook(() => useHandStrength(undefined, [], undefined)).result.current).toBeNull();
        expect(describeHand).not.toHaveBeenCalled();
    });

    it("shows nothing when the sidecar fails", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
        installBridge(vi.fn<Bridge["describe"]>().mockRejectedValue(new Error("wallet sidecar exited")));

        const { result } = renderHook(() => useHandStrength(["AS", "AD"], [], undefined));

        await waitFor(() => expect(logged).toHaveBeenCalled());
        expect(result.current).toBeNull();
    });

    it("uses the SDK when VITE_GO_HAND_STRENGTH is false", () => {
        vi.stubEnv("VITE_GO_HAND_STRENGTH", "false");
        const describeHand = vi.fn<Bridge["describe"]>();
        installBridge(describeHand);

        const { result } = renderHook(() => useHandStrength(["AS", "AD"], [], undefined));

        expect(result.current).toBe("Pocket Aces");
        expect(describeHand).not.toHaveBeenCalled();
    });

    it("uses the SDK outside Electron", () => {
        const { result } = renderHook(() => useHandStrength(["AS", "7D"], ["AH", "2C", "9D"], undefined));
        expect(result.current).toBe("Pair of Aces");
    });
});
