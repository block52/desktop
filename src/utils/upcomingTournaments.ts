import type { TournamentStateDTO } from "@block52/poker-vm-sdk";

/**
 * The on-chain tournaments to feature on the dashboard (ui#1082 phase 1):
 * still registering, soonest scheduled start first. A tournament with no
 * start time (starts when the field is full) sorts after the scheduled
 * ones. Running/finished tournaments are the live slide's and the lobby's
 * business, not "upcoming".
 */
export function selectUpcomingTournaments(tournaments: TournamentStateDTO[], count: number): TournamentStateDTO[] {
    const startKey = (tournament: TournamentStateDTO): number =>
        tournament.options.startTime > 0 ? tournament.options.startTime : Number.MAX_SAFE_INTEGER;
    return tournaments
        .filter(tournament => tournament.status === "registering")
        .sort((a, b) => startKey(a) - startKey(b))
        .slice(0, count);
}
