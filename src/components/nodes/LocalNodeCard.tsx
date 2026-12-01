import React, { useCallback, useEffect, useState } from "react";
import { describeLocalNode, probeLocalNode, type LocalNodeProbe } from "../../utils/localNode";
import styles from "./LocalNodeCard.module.css";

const POLL_MS = 10_000;

interface LocalNodeCardProps {
    /** The highest block height a remote node reports, to measure how far behind the local node is. */
    tip: number | null;
}

/**
 * The node on this machine: whether it is running, in sync and on the current
 * version, with the one thing to do next (download, update, or how to start).
 * The download itself is the same verified one in "Node software" (#75).
 */
const LocalNodeCard: React.FC<LocalNodeCardProps> = ({ tip }) => {
    const binaries = window.electronAPI?.binaries;
    const [probe, setProbe] = useState<LocalNodeProbe | null>(null);
    const [installed, setInstalled] = useState<string | null>(null);
    const [latest, setLatest] = useState<string | null>(null);
    const [binariesKnown, setBinariesKnown] = useState(binaries === undefined);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const readBinary = useCallback(() => {
        binaries
            ?.status()
            .then(list => {
                const node = list.find(s => s.name === "pokerchaind");
                setInstalled(node === undefined ? null : node.installed.version);
                setLatest(node === undefined ? null : node.latest);
            })
            .catch(() => undefined)
            .finally(() => setBinariesKnown(true));
    }, [binaries]);

    useEffect(() => {
        readBinary();
    }, [readBinary]);

    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        const load = () => {
            void probeLocalNode(controller.signal).then(next => {
                if (!cancelled) setProbe(next);
            });
        };
        load();
        const timer = setInterval(load, POLL_MS);
        return () => {
            cancelled = true;
            controller.abort();
            clearInterval(timer);
        };
    }, []);

    if (probe === null || !binariesKnown) return null;

    const description = describeLocalNode(probe, { installed, latest }, tip);

    const install = async () => {
        if (binaries === undefined) return;
        setBusy(true);
        setError("");
        try {
            await binaries.download("pokerchaind");
            readBinary();
        } catch (e) {
            setError(e instanceof Error ? e.message : "Download failed.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={`pane-lite ${styles.panel}`} data-testid="local-node-card">
            <span className="section-label">Your node</span>
            <div className={styles.body}>
                <span
                    className={`${styles.light} ${styles[`light_${description.tone}`]} ${description.state === "syncing" ? styles.pulse : ""}`}
                    data-testid="local-node-light"
                    data-tone={description.tone}
                    role="img"
                    aria-label={description.headline}
                />
                <div className={styles.text}>
                    <span className={styles.headline}>{description.headline}</span>
                    <span className={styles.detail}>{description.detail}</span>
                    {probe.reachable && probe.height !== null && (
                        <span className={styles.meta}>Block #{probe.height.toLocaleString()}</span>
                    )}
                    {error !== "" && <span className={styles.error}>{error}</span>}
                </div>
                {description.action !== null && binaries !== undefined ? (
                    <button type="button" className={`btn-ghost ${styles.action}`} disabled={busy} onClick={install}>
                        {busy ? "Downloading…" : description.action === "download" ? "Download" : "Update"}
                    </button>
                ) : (
                    <span className={`${styles.badge} ${description.tone === "ok" ? styles.badgeOk : description.tone === "muted" ? styles.badgeMuted : styles.badgeAttention}`}>
                        {description.headline}
                    </span>
                )}
            </div>
        </div>
    );
};

export default LocalNodeCard;
