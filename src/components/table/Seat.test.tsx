// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Seat from "./Seat";

beforeAll(() => {
    globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
    };
});

afterEach(cleanup);

const base = { left: 30, top: 40, occupied: true, name: "Seat 3", seatNumber: 3, stack: "$10.00" };

describe("Seat", () => {
    it("shows the turn countdown around the avatar while the seat is to act", () => {
        render(<Seat {...base} isActive turnTimeoutSec={30} turnRemainingSec={12} turnKey="t1" />);
        const timer = screen.getByRole("timer", { name: "Time to act" });
        expect(timer.textContent).toBe("12");
    });

    it("has no countdown when the seat is not to act", () => {
        render(<Seat {...base} turnTimeoutSec={30} turnRemainingSec={12} />);
        expect(screen.queryByRole("timer")).toBeNull();
    });

    it("keeps the seat's last action on the avatar", () => {
        render(<Seat {...base} lastAction={{ action: "all-in", index: 4 }} />);
        expect(screen.getByText("All-in")).toBeTruthy();
    });

    it("marks a folded seat with a Fold chip, and shows nothing for blind posts", () => {
        const { container, rerender } = render(<Seat {...base} isFolded />);
        expect(screen.getByText("Fold")).toBeTruthy();
        rerender(<Seat {...base} lastAction={{ action: "post-big-blind", index: 1 }} />);
        expect(screen.queryByText("Fold")).toBeNull();
        expect(container.querySelector("[class*='actionChip']")).toBeNull();
    });

    it("shows the countdown on the hero plate as well as the bar under it", () => {
        render(<Seat {...base} isHero isActive turnTimeoutSec={30} turnRemainingSec={8} turnKey="t1" />);
        const timers = screen.getAllByRole("timer");
        expect(timers.length).toBe(2);
        expect(timers.some(timer => timer.textContent === "8")).toBe(true);
    });
    it("dims the folded hero — cards included — but never while winning (desktop parity with getSeatOpacityClass)", () => {
        const { container, rerender } = render(<Seat {...base} isHero isFolded holeCards={["AS", "KD"]} />);
        const hero = container.querySelector("[data-seat-hero]") as HTMLElement;
        expect(hero.className).toContain("folded");

        rerender(<Seat {...base} isHero isFolded holeCards={["AS", "KD"]} hasWinner winner={{ amount: "100", formatted: "$1.00" }} />);
        const winningHero = container.querySelector("[data-seat-hero]") as HTMLElement;
        expect(winningHero.className).not.toContain("folded");
        expect(winningHero.className).not.toContain("lost");
    });
});
