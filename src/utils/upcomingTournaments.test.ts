import { describe, expect, it } from "vitest";
import type { TournamentStateDTO } from "@block52/poker-vm-sdk";
import { selectUpcomingTournaments } from "./upcomingTournaments";

function tournament(id: string, status: TournamentStateDTO["status"], startTime: number): TournamentStateDTO {
    return {
        tournamentId: id,
        status,
        options: { startTime } as TournamentStateDTO["options"],
        entrants: [],
        tables: [],
        level: 0,
        prizePool: "0",
        payouts: [],
        results: [],
        intents: [],
        seq: 0
    };
}

describe("selectUpcomingTournaments", () => {
    it("keeps only registering tournaments, soonest start first", () => {
        const picked = selectUpcomingTournaments(
            [
                tournament("late", "registering", 3000),
                tournament("running", "running", 1000),
                tournament("soon", "registering", 2000),
                tournament("done", "finished", 500)
            ],
            2
        );
        expect(picked.map(t => t.tournamentId)).toEqual(["soon", "late"]);
    });

    it("sorts when-full tournaments (no start time) after scheduled ones", () => {
        const picked = selectUpcomingTournaments(
            [tournament("whenFull", "registering", 0), tournament("scheduled", "registering", 9000)],
            2
        );
        expect(picked.map(t => t.tournamentId)).toEqual(["scheduled", "whenFull"]);
    });

    it("caps at the requested count and handles empty input", () => {
        expect(selectUpcomingTournaments([], 2)).toEqual([]);
        const picked = selectUpcomingTournaments(
            [tournament("a", "registering", 1), tournament("b", "registering", 2), tournament("c", "registering", 3)],
            2
        );
        expect(picked).toHaveLength(2);
    });
});
