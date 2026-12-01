import { describe, expect, it } from "vitest";
import { protocolFeeShare } from "./validatorShare";

describe("protocolFeeShare", () => {
    it("is the bond over the total bond", () => {
        expect(protocolFeeShare(10, 40)).toBe("25%");
        expect(protocolFeeShare(10, 30)).toBe("33.3%");
    });
    it("is the whole fee for the only validator", () => {
        expect(protocolFeeShare(10, 10)).toBe("100%");
    });
    it("shows a dash when there is no bond to share by", () => {
        expect(protocolFeeShare(0, 0)).toBe("—");
        expect(protocolFeeShare(5, 0)).toBe("—");
    });
});
