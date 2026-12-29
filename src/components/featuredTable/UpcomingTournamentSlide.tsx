import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { TournamentStateDTO } from "@block52/poker-vm-sdk";
import { formatCountdown } from "@block52/ui-sdk";
import { microToDecimal } from "../../utils/currency";
import { entrantCount, startLabel } from "../../utils/tournaments";
import styles from "./FeaturedTable.module.css";

interface UpcomingTournamentSlideProps {
    tournament: TournamentStateDTO;
}

function shortId(tournamentId: string): string {
    return `${tournamentId.slice(0, 6)}…${tournamentId.slice(-4)}`;
}

/**
 * A real on-chain tournament still in registration (ui#1082 phase 1): when it
 * starts, who's in, and Register opens its page in the app — unlike the
 * scheduled-JSON slide, whose Register can only link to the website.
 */
const UpcomingTournamentSlide: React.FC<UpcomingTournamentSlideProps> = ({ tournament }) => {
    const navigate = useNavigate();
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const interval = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(interval);
    }, []);

    const { options } = tournament;
    const buyIn = `$${microToDecimal(BigInt(options.buyIn))}`;
    const entered = entrantCount(tournament);
    const startsIn = options.startTime > 0 ? formatCountdown(options.startTime - now) : "When the field is full";

    return (
        <div className={styles.hero}>
            <div className={styles.tableEllipse} />

            <div className={styles.badges}>
                <span className={styles.badgeSng}>TOURNAMENT</span>
                <span className={styles.badgeStatus}>Registering</span>
            </div>

            <div className={styles.textBlock}>
                <div className={styles.heroTitle} title={tournament.tournamentId}>
                    {shortId(tournament.tournamentId)}
                </div>
                <div className={styles.heroDescription}>
                    {startLabel(options.startTime)} · {entered}/{options.maxEntrants} registered
                </div>
            </div>

            <div className={styles.footer}>
                <button
                    className={`btn-glow shimmer-hover ${styles.registerButton}`}
                    onClick={() => navigate(`/tournament/${tournament.tournamentId}`)}
                >
                    Register · {buyIn}
                </button>
                <div className={styles.metaStack}>
                    <span className={`section-label ${styles.metaLabel}`}>Starts in</span>
                    <span className={styles.metaValue}>{startsIn}</span>
                </div>
                <div className={styles.metaStack}>
                    <span className={`section-label ${styles.metaLabel}`}>Buy-in</span>
                    <span className={styles.prizeValue}>{buyIn}</span>
                </div>
            </div>
        </div>
    );
};

export default UpcomingTournamentSlide;
