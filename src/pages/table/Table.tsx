import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { COSMOS_CONSTANTS, PlayerActionType, NonPlayerActionType, TexasHoldemRound, GameVariant, PlayerStatus, hasAction, isSitAndGoFormat, isTournamentFormat } from "@block52/poker-vm-sdk";
import { useGameState } from "../../context/GameStateContext";
import { useToast } from "@block52/ui-sdk";
import { useNetwork } from "../../context/NetworkContext";
import { useCosmosWallet } from "../../hooks/useCosmosWallet";
import { usePlayerLegalActions } from "../../hooks/playerActions/usePlayerLegalActions";
import { betHand } from "../../hooks/playerActions/betHand";
import { callHand } from "../../hooks/playerActions/callHand";
import { checkHand } from "../../hooks/playerActions/checkHand";
import { raiseHand } from "../../hooks/playerActions/raiseHand";
import { foldHand } from "../../hooks/playerActions/foldHand";
import { muckCards } from "../../hooks/playerActions/muckCards";
import { showCards } from "../../hooks/playerActions/showCards";
import { sitIn } from "../../hooks/playerActions/sitIn";
import { sitInAndWait } from "../../hooks/playerActions/sitInAndWait";
import { joinTable } from "../../hooks/playerActions/joinTable";
import { leaveTable } from "../../hooks/playerActions/leaveTable";
import { useAutoDeal } from "../../hooks/playerActions/useAutoDeal";
import { useAutoPostBlinds } from "../../hooks/playerActions/useAutoPostBlinds";
import { useAutoNewHand } from "../../hooks/playerActions/useAutoNewHand";
import { microToDecimal } from "../../utils/currency";
import { parseUsdcToMicro } from "@block52/poker-ui-core/constants/currency";
import { getCosmosAddress } from "../../utils/cosmos/storage";
import type { PlayerActionResult, JoinTableResult, LeaveTableResult } from "../../types";
import { TableHeader } from "../../components/table/TableHeader";
import { TableBoard } from "../../components/table/TableBoard";
import { HandLog } from "../../components/table/HandLog";
import { TableModals } from "../../components/table/TableModals";
import { useSeatJoinNotice } from "../../hooks/useSeatJoinNotice";
import { useAllInEquity } from "../../hooks/useAllInEquity";
import { useHandStrength } from "../../hooks/useHandStrength";
import { useHandSeed } from "../../hooks/useHandSeed";
import { useHoleCardWatchdog } from "../../hooks/useHoleCardWatchdog";
import { PlayerActionButtons } from "../../components/table/PlayerActionButtons";
import { NoWalletOverlay } from "../../components/table/NoWalletOverlay";
import { TableErrorPage } from "../../components/table/TableErrorPage";
import { topUpTable, type TopUpResult } from "../../hooks/playerActions/topUp";
import { maxTopUpMicro } from "../../utils/topUpLimits";
import { ConnectionBanner } from "../../components/table/ConnectionBanner";
import { StepButtons, type BlockingStep } from "../../components/table/StepButtons";
import { TournamentStrip } from "../../components/table/TournamentStrip";
import { primaryAction } from "../../components/table/PlayerActionButtons";
import { claimWinnings } from "../../hooks/playerActions/claimWinnings";
import { actionErrorMessage, isPayoutAlreadyClaimed } from "../../utils/chainErrors";
import { useGameSettings } from "../../hooks/useGameSettings";
import { useTableSounds } from "../../hooks/useTableSounds";
import { useTurnTimer } from "../../hooks/useTurnTimer";
import { useSngResultDismissal } from "../../hooks/useSngResultDismissal";
import { useMaxElementHeight } from "../../hooks/useMaxElementHeight";
import { useTableAutoPlay } from "../../hooks/playerActions/useTableAutoPlay";
import { postSmallBlind } from "../../hooks/playerActions/postSmallBlind";
import { postBigBlind } from "../../hooks/playerActions/postBigBlind";
import { dealCardsWithEntropy } from "../../hooks/playerActions/dealCards";
import { isTournamentFinished, tournamentSurvivor } from "../../utils/tournamentState";
import { getPlayerActionDisplay } from "../../utils/playerActionDisplay";
import { getRaiseToAmount } from "@block52/poker-ui-core/utils/raiseUtils";
import { sitOut } from "../../hooks/playerActions/sitOut";
import { useAutoSitOutNextBB } from "../../hooks/playerActions/useAutoSitOutNextBB";
import { isCheckFreeForPlayer, hasVoluntarilyCommittedThisRound, amountToCallMicroForPlayer } from "@block52/poker-ui-core/utils/chipUtils";
import { preActionButtons, shouldShowPreActions, shouldClearPreAction } from "@block52/poker-ui-core/utils/preActions";
import type { PreAction } from "@block52/poker-ui-core/utils/preActions";
import { loadTableTheme, nextTableTheme, saveTableTheme, type TableTheme } from "../../config/tableTheme";
import styles from "./Table.module.css";

function formatMicro(value: string): string {
    return (Number(value) / 1_000_000).toFixed(3);
}

/** Sit & Go amounts are whole tournament chips, shown with thousands separators and no currency. */
function formatChips(value: string): string {
    return Number(value).toLocaleString("en-US");
}

function getVariantLabel(variant: string | undefined): string {
    if (variant === String(GameVariant.OMAHA)) return "PLO";
    return "NLH";
}

// The action slot floats 8px above the bottom edge; keep the seat a little clear of it as well.
const ACTION_SLOT_GAP_PX = 14;
// The bar's height with the wager row showing (your turn). Reserved from the moment you are seated, so the
// board does not shift when the bar first appears or grows; a taller bar (narrow windows) raises it once.
const ACTION_SLOT_DEFAULT_HEIGHT_PX = 136;
/** The board before the table state has loaded. */
const NO_COMMUNITY_CARDS: readonly string[] = [];

const Table: React.FC<{ onOpenNav: () => void }> = ({ onOpenNav }) => {
    const navigate = useNavigate();
    const { id } = useParams<{ id: string }>();
    const tableId = id ?? "";
    const { currentNetwork } = useNetwork();
    const { gameState, gameFormat, gameVariant, gameCreator, isLoading, error, validationError, subscribeToTable, unsubscribeFromTable, getLatestSnapshot, connection, retryConnection, latestEvents } =
        useGameState();
    const { showSuccess, showError, showWarning } = useToast();
    const legalActions = usePlayerLegalActions();
    const { balance: cosmosBalance, address: walletAddress, refreshBalance } = useCosmosWallet();
    // Seats keep clear of the floating action bar: reserve its tallest height at the bottom of the board.
    const [setActionSlotElement, actionSlotMaxHeight] = useMaxElementHeight();
    const [isRefreshingBalance, setIsRefreshingBalance] = useState<boolean>(false);

    const [wagerAmount, setWagerAmount] = useState<string>("");
    /** Seat the player clicked to sit at; non-null while the join modal is open. */
    const [joinSeat, setJoinSeat] = useState<number | null>(null);
    /** Table whose Sit & Go registration prompt the viewer closed — it doesn't auto-reopen. */
    const [sngDismissedTable, setSngDismissedTable] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
    /** Which action is in flight ("Call", "Bet", ...), so its button can show a spinner. */
    const [pendingAction, setPendingAction] = useState<string | null>(null);
    /** An action that was accepted but whose result has not reached the table yet. */
    const [awaitingFrame, setAwaitingFrame] = useState<{ label: string; actionCount: number | undefined } | null>(null);
    /** What the game is doing for the player automatically ("Posting small blind…"). */
    const [autoActivity, setAutoActivity] = useState<string | null>(null);
    const [logOpen, setLogOpen] = useState<boolean>(false);
    const [leaveOpen, setLeaveOpen] = useState<boolean>(false);
    const [topUpOpen, setTopUpOpen] = useState<boolean>(false);
    /** Tables whose Sit & Go result dialog the player closed (remembered per table and wallet). */
    const settings = useGameSettings();
    // Actions pause while the live feed is stale: the table on screen may not match the chain.
    const isFeedStale = connection.status !== "live";
    const turn = useTurnTimer(gameState);
    /** Pre-selected "Check": ephemeral per-round intent, not a saved setting. */
    /** The armed pre-action (Check/Fold, Check, Fold, Call {amount}, Call Any, All In), or null (ui#388 parity). */
    const [preAction, setPreAction] = useState<PreAction | null>(null);
    /** The owed amount "Call {amount}" was armed at; a raise changing it stands the pick down (ui#875). */
    const [armedCallMicro, setArmedCallMicro] = useState<bigint | null>(null);
    /** "Sit out next hand": an optimistic overlay on the chain's pendingSitOut, cleared when the chain reports. */
    const [sitOutNextHandOptimistic, setSitOutNextHandOptimistic] = useState<{ source: string | null; checked: boolean } | null>(null);
    /** "Sit out next big blind": held in the app until the big blind reaches the seat. */
    const [sitOutNextBbQueued, setSitOutNextBbQueued] = useState<boolean>(false);
    const [tableTheme, setTableTheme] = useState<TableTheme>(loadTableTheme);
    const cycleTheme = () => {
        const next = nextTableTheme(tableTheme);
        setTableTheme(next);
        saveTableTheme(next);
    };

    const hasWallet = !!getCosmosAddress();
    const localAddress = getCosmosAddress()?.toLowerCase() ?? null;
    const usdcBalanceAmount = cosmosBalance.find(balance => balance.denom === COSMOS_CONSTANTS.TOKEN_DENOM)?.amount ?? "0";

    useEffect(() => {
        if (!id || !hasWallet) {
            return;
        }
        subscribeToTable(id);
        return () => {
            unsubscribeFromTable();
        };
    }, [id, hasWallet, subscribeToTable, unsubscribeFromTable]);

    const validationMessage = validationError?.message;
    useEffect(() => {
        if (validationMessage !== undefined) {
            showWarning(`Validation: ${validationMessage}`);
        }
    }, [validationMessage, showWarning]);

    // Actions already on the table when a submission goes out; the table has moved on once this changes.
    const actionCountNow = gameState?.previousActions.length;
    const actionInFlight = useRef(false);
    const runAction = async (label: string, action: () => Promise<PlayerActionResult | JoinTableResult | LeaveTableResult | TopUpResult>): Promise<boolean> => {
        // State updates land after the render, so a fast double click would slip through `disabled`.
        if (actionInFlight.current) return false;
        actionInFlight.current = true;
        setIsSubmitting(true);
        setPendingAction(label);
        try {
            await action();
            // Accepted by the chain, but the table only moves on when its next frame arrives: keep the
            // spinner until then (or the safety timeout below), so the click never looks like it did nothing.
            setAwaitingFrame({ label, actionCount: actionCountNow });
            showSuccess(`${label} confirmed`);
            return true;
        } catch (err) {
            showError(actionErrorMessage(err));
            return false;
        } finally {
            actionInFlight.current = false;
            setIsSubmitting(false);
            setPendingAction(null);
        }
    };

    const confirmJoin = async (amount: string) => {
        if (modalSeat === null) return;
        const joined = await runAction("Join", () =>
            joinTable(tableId, { amount, seatNumber: modalSeat }, currentNetwork, getLatestSnapshot)
        );
        if (joined) {
            closeJoinModal();
        }
    };

    const smallBlindAmount = gameState ? BigInt(gameState.gameOptions.smallBlind) : 0n;
    const bigBlindAmount = gameState ? BigInt(gameState.gameOptions.bigBlind) : 0n;

    useAutoPostBlinds(
        tableId,
        currentNetwork,
        hasAction(legalActions.legalActions, PlayerActionType.SMALL_BLIND),
        hasAction(legalActions.legalActions, PlayerActionType.BIG_BLIND),
        smallBlindAmount,
        bigBlindAmount,
        legalActions.isPlayerTurn,
        blindType => setAutoActivity(blindType === "small" ? "Posting small blind…" : "Posting big blind…"),
        blindType => {
            setAutoActivity(null);
            // Accepted by the chain; keep the button working until the table's next frame shows it.
            setAwaitingFrame({ label: blindType === "small" ? "Post small blind" : "Post big blind", actionCount: actionCountNow });
            showSuccess(`Posted ${blindType} blind`);
        },
        err => {
            setAutoActivity(null);
            showError(actionErrorMessage(err));
        },
        settings.autoPostBlinds
    );

    useAutoDeal(
        tableId,
        currentNetwork,
        hasAction(legalActions.legalActions, NonPlayerActionType.DEAL),
        legalActions.isPlayerTurn,
        () => setAutoActivity("Dealing cards…"),
        () => {
            setAutoActivity(null);
            setAwaitingFrame({ label: "Deal", actionCount: actionCountNow });
            showSuccess("Cards dealt");
        },
        err => {
            setAutoActivity(null);
            showError(actionErrorMessage(err));
        },
        settings.autoDeal
    );

    useAutoNewHand(
        tableId,
        currentNetwork,
        () => setAutoActivity("Starting next hand…"),
        () => {
            setAutoActivity(null);
            showSuccess("New hand started");
        },
        err => {
            setAutoActivity(null);
            showError(actionErrorMessage(err));
        },
        settings.autoNewHand
    );

    // Clear the "waiting for the table" spinner once a new action lands, or after a safety timeout.
    useEffect(() => {
        if (awaitingFrame === null) return;
        if (actionCountNow !== undefined && actionCountNow !== awaitingFrame.actionCount) {
            setAwaitingFrame(null);
            return;
        }
        const timer = setTimeout(() => setAwaitingFrame(null), 8000);
        return () => clearTimeout(timer);
    }, [awaitingFrame, actionCountNow]);

    const hasFoldAction = hasAction(legalActions.legalActions, PlayerActionType.FOLD);
    const hasCheckAction = hasAction(legalActions.legalActions, PlayerActionType.CHECK);
    const hasCallAction = hasAction(legalActions.legalActions, PlayerActionType.CALL);
    const hasMuckAction = hasAction(legalActions.legalActions, PlayerActionType.MUCK);
    const hasShowAction = hasAction(legalActions.legalActions, PlayerActionType.SHOW);
    const isUsersTurn = legalActions.isPlayerTurn;

    const { isDismissed: isResultDismissed, dismiss: dismissResult } = useSngResultDismissal(tableId, localAddress);

    useHoleCardWatchdog({
        gameState,
        localAddress,
        resubscribe: () => {
            unsubscribeFromTable();
            subscribeToTable(tableId);
        }
    });

    const equityBySeat = useAllInEquity(gameState);
    const justJoined = useSeatJoinNotice(latestEvents, localAddress);
    const handSeed = useHandSeed(tableId, gameState !== undefined ? gameState.handNumber : null);

    // ---- Sitting in (cash): what the panel offers, and the automatic sit-in for a fresh joiner ----
    const seatDisplay = getPlayerActionDisplay({
        playerStatus: legalActions.playerStatus,
        sitInMethod: legalActions.sitInMethod,
        legalActions: legalActions.legalActions,
        totalSeatedPlayers: gameState !== undefined ? gameState.players.length : 0,
        handNumber: gameState !== undefined ? gameState.handNumber : 0,
        hasActivePlayers:
            gameState !== undefined &&
            gameState.players.some(player => player.status === PlayerStatus.ACTIVE || player.status === PlayerStatus.ALL_IN),
        sitInOptions: settings.sitInOptions,
        gameFormat
    });
    const autoSitInFired = useRef<boolean>(false);
    const wantsAutoSitIn = seatDisplay.kind === "auto-sit-in" && !isFeedStale && legalActions.isPlayerInGame;
    useEffect(() => {
        if (wantsAutoSitIn && !autoSitInFired.current) {
            autoSitInFired.current = true;
            setAutoActivity("Sitting you in…");
            sitIn(tableId, currentNetwork)
                .then(() => {
                    setAwaitingFrame({ label: "Sit in", actionCount: actionCountNow });
                })
                .catch(err => showError(actionErrorMessage(err)))
                .finally(() => setAutoActivity(null));
        }
        if (!wantsAutoSitIn) {
            autoSitInFired.current = false;
        }
    }, [wantsAutoSitIn, tableId, currentNetwork, showError, actionCountNow]);
    useTableSounds({
        previousActions: gameState?.previousActions,
        isUsersTurn,
        actionSounds: settings.playerActionSounds,
        turnSound: settings.turnNotificationSound
    });

    // Fold / check / show / muck / pre-check on the player's behalf. They share runAction's in-flight guard,
    // so they can never overlap each other or a click.
    // Chips owed to call right now (0 when even) — drives "Call {amount}" and the
    // fire-time stand-down guard, available before the turn when there is no CALL
    // legal action yet (poker-ui-core chipUtils, same derivation as the web).
    const preActionCallMicro =
        gameState !== undefined ? amountToCallMicroForPlayer(gameState.players, localAddress, gameState.round, gameState.previousActions) : 0n;
    const clearPreAction = () => {
        setPreAction(null);
        setArmedCallMicro(null);
    };

    useTableAutoPlay({
        settings,
        hasFoldAction,
        hasCheckAction,
        hasMuckAction,
        hasShowAction,
        hasCallAction,
        isUsersTurn,
        timeRemaining: turn.timeRemaining,
        isBusy: isSubmitting || isFeedStale || awaitingFrame !== null,
        runAction,
        fold: () => foldHand(tableId, currentNetwork),
        check: () => checkHand(tableId, currentNetwork),
        show: () => showCards(tableId, currentNetwork),
        muck: () => muckCards(tableId, currentNetwork),
        call: () => callHand(tableId, preActionCallMicro, currentNetwork),
        preAction,
        preActionCallGuard: { armedCallMicro, owedMicro: preActionCallMicro },
        onPreActionResolved: clearPreAction,
        onTimedOut: showWarning
    });

    // An armed pre-action is scoped to the current betting round.
    const currentRound = gameState?.round;
    useEffect(() => {
        setPreAction(null);
        setArmedCallMicro(null);
    }, [currentRound]);

    // ---- Sit out (cash games only: tournament seats never sit out voluntarily) ----
    const pendingSitOut = legalActions.pendingSitOut;
    const sitOutAllowed = !isTournamentFormat(gameFormat) && hasAction(legalActions.legalActions, NonPlayerActionType.SIT_OUT);
    const sitOutNextHandChecked =
        sitOutNextHandOptimistic !== null && sitOutNextHandOptimistic.source === pendingSitOut
            ? sitOutNextHandOptimistic.checked
            : pendingSitOut === "next-hand";
    const submitSitOut = () => {
        void sitOut(tableId, currentNetwork).catch(err => {
            setSitOutNextHandOptimistic(null);
            showError(actionErrorMessage(err));
        });
    };
    const toggleSitOutNextHand = () => {
        setSitOutNextHandOptimistic({ source: pendingSitOut, checked: !sitOutNextHandChecked });
        submitSitOut();
    };
    useAutoSitOutNextBB(
        legalActions.playerSeat ?? undefined,
        gameState?.bigBlindPosition,
        sitOutNextBbQueued && sitOutAllowed,
        () => {
            submitSitOut();
            setSitOutNextBbQueued(false);
        }
    );

    // "Checking is free for me right now" — offered before the turn, only while seated in the hand.
    const myPlayer = gameState?.players.find(player => player.address.toLowerCase() === localAddress);
    const handStrength = useHandStrength(myPlayer?.holeCards, gameState === undefined ? NO_COMMUNITY_CARDS : gameState.communityCards, gameVariant);
    const isCheckFree =
        gameState !== undefined &&
        myPlayer !== undefined &&
        isCheckFreeForPlayer(gameState.players, myPlayer.address, gameState.round, gameState.previousActions);
    // Which pre-action buttons apply right now (ui#388): can check -> Check/Fold, Check, Call Any;
    // owe a bet you can cover -> Fold, Call {amount}, Call Any; calling would jam -> Fold, All In;
    // committed with nothing owed -> none (the bar hides until a raise lands).
    const canCheckNext =
        isCheckFree &&
        gameState !== undefined &&
        myPlayer !== undefined &&
        !hasVoluntarilyCommittedThisRound(myPlayer.address, gameState.round, gameState.previousActions);
    const preActionStackMicro = myPlayer?.stack !== undefined ? BigInt(myPlayer.stack) : 0n;
    const owesBetNow = preActionCallMicro > 0n;
    const preActionBtns = preActionButtons(canCheckNext, owesBetNow, owesBetNow && preActionStackMicro > 0n && preActionCallMicro >= preActionStackMicro);
    const showPreActionBar =
        shouldShowPreActions({ enabled: settings.preSelectCheck, isUsersTurn, playerStatus: myPlayer?.status, round: gameState?.round }) &&
        preActionBtns.length > 0;
    // Leaving the hand, a situation change that removed the armed button, or a raise
    // moving an armed "Call {amount}" all withdraw the intent before the turn arrives.
    const preActionLeftHand = shouldClearPreAction({ action: preAction, isUsersTurn, playerStatus: myPlayer?.status });
    const preActionStale =
        preAction !== null && !isUsersTurn && (!preActionBtns.includes(preAction) || (preAction === "call-exact" && preActionCallMicro !== armedCallMicro));
    if (preAction !== null && (preActionLeftHand || preActionStale)) {
        clearPreAction();
    }
    if (!hasWallet) {
        return (
            <div className={styles.page}>
                <NoWalletOverlay onConnect={() => navigate("/wallet")} onBack={() => navigate("/")} />
            </div>
        );
    }

    if (error) {
        return (
            <div className={styles.page}>
                <TableErrorPage message={error.message} onRetry={() => id && subscribeToTable(id)} onBack={() => navigate("/")} />
            </div>
        );
    }

    if (isLoading || !gameState) {
        return (
            <div className={styles.page}>
                <div className={styles.connecting} role="status">
                    <span className={styles.spinner} aria-hidden="true" />
                    <span className={styles.connectingTitle}>Entering the table…</span>
                    {id !== undefined && (
                        <span className={styles.connectingId} title={id}>
                            {id.slice(0, 8)}…{id.slice(-6)}
                        </span>
                    )}
                </div>
            </div>
        );
    }

    const isUserSeated = gameState.players.some(player => player.address.toLowerCase() === localAddress);
    const hasEmptySeats = gameState.players.length < gameState.gameOptions.maxPlayers;
    const sitAndGoWaiting =
        isSitAndGoFormat(gameFormat) && isUserSeated && hasEmptySeats && gameState.round === TexasHoldemRound.ANTE
            ? {
                  prizePool: formatMicro(gameState.totalPot),
                  seated: gameState.players.length,
                  maxPlayers: gameState.gameOptions.maxPlayers,
              }
            : undefined;
    const waitingForPlayers =
        hasEmptySeats && gameState.players.length < gameState.gameOptions.minPlayers
            ? {
                  seated: gameState.players.length,
                  minPlayers: gameState.gameOptions.minPlayers,
                  maxPlayers: gameState.gameOptions.maxPlayers,
              }
            : undefined;

    // Chip-denominated (no micro-USDC division) for every tournament format —
    // sit-and-go AND scheduled multi-table tournaments (format "tournament").
    // Using the SNG-only check here rendered a "tournament" table as cash, so
    // stacks/blinds/pot all divided by 1e6 and showed 0.
    const isTournamentBlinds = isTournamentFormat(gameFormat);

    // Sit & Go has no seat or amount to choose, so registration opens on its own
    // when an unseated viewer lands on the table. Clicking an open seat also opens it.
    const takenSeats = new Set(gameState.players.map(player => player.seat));
    let firstFreeSeat: number | null = null;
    for (let seat = 1; seat <= gameState.gameOptions.maxPlayers; seat++) {
        if (!takenSeats.has(seat)) {
            firstFreeSeat = seat;
            break;
        }
    }
    const autoPromptSeat = isTournamentBlinds && !isUserSeated && sngDismissedTable !== tableId ? firstFreeSeat : null;
    const modalSeat = isUserSeated ? null : (joinSeat ?? autoPromptSeat);
    const closeJoinModal = () => {
        setJoinSeat(null);
        setSngDismissedTable(tableId);
    };
    const totalPotMicro = BigInt(gameState.totalPot);
    const mainPotMicro = gameState.pots.length > 0 ? BigInt(gameState.pots[0]) : 0n;
    const isPreflopRound = gameState.round === TexasHoldemRound.ANTE || gameState.round === TexasHoldemRound.PREFLOP;
    const showMainPot = !isPreflopRound && mainPotMicro > 0n && mainPotMicro !== totalPotMicro;
    const formatAmount = isTournamentBlinds ? formatChips : formatMicro;
    const potText = (raw: bigint) => (isTournamentBlinds ? formatChips(raw.toString()) : `$${formatMicro(raw.toString())}`);
    // Sit & Go amounts are tournament chips; cash amounts are micro-USDC.
    const chipValue = (amount: string) => (isTournamentBlinds ? Number(amount) : Number(amount) / 1_000_000);
    const winnersBySeat = new Map(
        gameState.winners.map(winner => [winner.seat, { amount: formatAmount(winner.amount), description: winner.description }] as const)
    );
    // A finished tournament's last frame still carries the final pot and bets; none of it is live.
    const tournamentFinished = isTournamentFinished(gameState, isTournamentBlinds);
    const survivorAddress = tournamentFinished ? tournamentSurvivor(gameState) : null;
    const resultsByAddress = new Map(
        gameState.results.map(result => [
            result.playerId.toLowerCase(),
            { place: result.place, payout: result.payout !== "0" ? `$${(Number(result.payout) / 1_000_000).toFixed(2)}` : undefined }
        ] as const)
    );
    // The chain may leave the last player standing out of `results`; they are the winner.
    if (survivorAddress !== null && !resultsByAddress.has(survivorAddress.toLowerCase())) {
        const firstPrize = gameState.payouts !== undefined ? gameState.payouts.find(payout => payout.place === 1) : undefined;
        resultsByAddress.set(survivorAddress.toLowerCase(), {
            place: 1,
            payout: firstPrize !== undefined && firstPrize.amount !== "0" ? `$${(Number(firstPrize.amount) / 1_000_000).toFixed(2)}` : undefined
        });
    }
    const winningCards = gameState.winners.flatMap(winner => winner.cards ?? []).map(code => code.toUpperCase());
    const blindText = (value: string) => formatAmount(value);
    const callMicro = legalActions.legalActions.find(candidate => candidate.action === PlayerActionType.CALL)?.min;
    // A bet or raise must carry an amount: until the player picks one it defaults to the action's minimum.
    const betSpec = primaryAction(legalActions.legalActions);
    const wagerDisplay =
        wagerAmount.trim() !== ""
            ? wagerAmount
            : betSpec !== null
              ? isTournamentBlinds
                  ? betSpec.min
                  : microToDecimal(BigInt(betSpec.min))
              : "";
    const callRaw = callMicro !== undefined ? BigInt(callMicro) : 0n;
    // Wagers are typed in display units; the chain wants raw units (micro-USDC, or chips for a Sit & Go).
    const toRaw = (display: string) => (isTournamentBlinds ? BigInt(Math.round(Number(display))) : parseUsdcToMicro(display));

    // ---- Leaving, and the end of a Sit & Go ----
    // The chain drops LEAVE from the legal actions once a tournament has started (the roster is frozen).
    const canLeave = isUserSeated && hasAction(legalActions.legalActions, NonPlayerActionType.LEAVE);
    const isInActiveHand =
        myPlayer !== undefined &&
        (myPlayer.status === PlayerStatus.ACTIVE || myPlayer.status === PlayerStatus.ALL_IN) &&
        gameState.round !== TexasHoldemRound.ANTE &&
        gameState.round !== TexasHoldemRound.END;
    const leaveReturnAmount = isTournamentBlinds
        ? `$${(Number(gameState.gameOptions.minBuyIn) / 1_000_000).toFixed(2)}`
        : `$${((myPlayer !== undefined ? Number(myPlayer.stack) : 0) / 1_000_000).toFixed(2)}`;

    // Top-up is a cash-game, between-hands action: visible while seated, enabled when the chain offers TOP_UP.
    const topUpVisible = isUserSeated && !isTournamentBlinds;
    const canTopUp = topUpVisible && hasAction(legalActions.legalActions, NonPlayerActionType.TOP_UP);
    const maxTopUp =
        myPlayer !== undefined
            ? maxTopUpMicro(BigInt(myPlayer.stack), BigInt(gameState.gameOptions.maxBuyIn), BigInt(usdcBalanceAmount))
            : 0n;

    const isFolded = myPlayer?.status === PlayerStatus.FOLDED;

    const myResult = localAddress !== null ? gameState.results.find(result => result.playerId.toLowerCase() === localAddress) : undefined;
    const showResult = isTournamentBlinds && myResult !== undefined && !isResultDismissed;

    // ---- Blind and deal steps (driven automatically; the buttons show them and allow a manual press) ----
    const smallBlindDue = hasAction(legalActions.legalActions, PlayerActionType.SMALL_BLIND);
    const bigBlindDue = hasAction(legalActions.legalActions, PlayerActionType.BIG_BLIND);
    const dealDue = hasAction(legalActions.legalActions, NonPlayerActionType.DEAL);
    const stepDue = smallBlindDue || bigBlindDue || dealDue;
    // In flight (by hand or automatically) or accepted and waiting for the table to move on.
    const stepLabel = pendingAction ?? awaitingFrame?.label ?? null;
    // With the auto setting on, a due step is already being taken for you: show it as in progress straight away.
    const autoSmall = settings.autoPostBlinds && smallBlindDue && legalActions.isPlayerTurn;
    const autoBig = settings.autoPostBlinds && bigBlindDue && legalActions.isPlayerTurn;
    const autoDealing = settings.autoDeal && dealDue && legalActions.isPlayerTurn;
    const blockingStep: BlockingStep =
        autoActivity === "Posting small blind…" || stepLabel === "Post small blind" || autoSmall
            ? "small-blind"
            : autoActivity === "Posting big blind…" || stepLabel === "Post big blind" || autoBig
              ? "big-blind"
              : autoActivity === "Dealing cards…" || stepLabel === "Deal" || autoDealing
                ? "deal"
                : null;
    const stepButtons =
        isUserSeated && stepDue ? (
            <StepButtons
                showSmallBlind={smallBlindDue}
                showBigBlind={bigBlindDue}
                smallAmount={formatAmount(gameState.gameOptions.smallBlind)}
                bigAmount={formatAmount(gameState.gameOptions.bigBlind)}
                currencySymbol={isTournamentBlinds ? "" : "$"}
                canDeal={dealDue}
                handNumber={gameState.handNumber}
                blockingStep={blockingStep}
                disabled={isSubmitting || isFeedStale}
                onPostSmall={() => runAction("Post small blind", () => postSmallBlind(tableId, smallBlindAmount, currentNetwork))}
                onPostBig={() => runAction("Post big blind", () => postBigBlind(tableId, bigBlindAmount, currentNetwork))}
                onDeal={() => runAction("Deal", () => dealCardsWithEntropy(tableId, currentNetwork, ""))}
            />
        ) : undefined;

    const content = (
        <>
            <ConnectionBanner connection={connection} onRetry={retryConnection} />
            <TableHeader
                tableLabel={`Table ${tableId.slice(0, 6)}…${tableId.slice(-4)}`}
                tableId={tableId}
                currencySymbol={isTournamentBlinds ? "" : "$"}
                buyInLabel={
                    isTournamentBlinds
                        ? // A directed MTT table carries minBuyIn 0 — the entry was paid at
                          // tournament registration, so "Entry $0.00" is a lie; show nothing.
                          Number(gameState.gameOptions.minBuyIn) > 0
                            ? `Entry $${(Number(gameState.gameOptions.minBuyIn) / 1_000_000).toFixed(2)}`
                            : undefined
                        : `Buy-in $${(Number(gameState.gameOptions.minBuyIn) / 1_000_000).toFixed(2)} – $${(Number(gameState.gameOptions.maxBuyIn) / 1_000_000).toFixed(2)}`
                }
                wallet={
                    walletAddress !== null
                        ? {
                              address: walletAddress,
                              balance: (Number(usdcBalanceAmount) / 1_000_000).toFixed(2),
                              isRefreshing: isRefreshingBalance,
                              // Not seated and below the table's minimum buy-in: the balance shows red.
                              isShort: !isUserSeated && BigInt(usdcBalanceAmount) < BigInt(gameState.gameOptions.minBuyIn),
                              onRefresh: () => {
                                  setIsRefreshingBalance(true);
                                  void refreshBalance().finally(() => setIsRefreshingBalance(false));
                              }
                          }
                        : undefined
                }
                variantLabel={getVariantLabel(gameVariant !== undefined ? String(gameVariant) : undefined)}
                smallBlind={blindText(gameState.gameOptions.smallBlind)}
                bigBlind={blindText(gameState.gameOptions.bigBlind)}
                handNumber={gameState.handNumber}
                shuffleSeed={handSeed}
                isCreatedByYou={gameCreator !== undefined && localAddress !== null && gameCreator.toLowerCase() === localAddress}
                onBack={() => navigate("/")}
                onLeave={canLeave ? () => setLeaveOpen(true) : undefined}
                leaveDisabled={isSubmitting}
                onOpenNav={onOpenNav}
                onToggleLog={() => setLogOpen(open => !open)}
                theme={tableTheme}
                onCycleTheme={cycleTheme}
                settings={settings}
                onToggleSetting={settings.toggle}
            />
            {isTournamentBlinds && gameState.gameOptions.blindLevelDuration !== undefined && (
                <TournamentStrip
                    level={gameState.gameOptions.blindLevel}
                    smallBlind={formatChips(gameState.gameOptions.smallBlind)}
                    bigBlind={formatChips(gameState.gameOptions.bigBlind)}
                    nextSmallBlind={
                        gameState.gameOptions.nextSmallBlind !== undefined ? formatChips(gameState.gameOptions.nextSmallBlind) : undefined
                    }
                    nextBigBlind={gameState.gameOptions.nextBigBlind !== undefined ? formatChips(gameState.gameOptions.nextBigBlind) : undefined}
                    levelStartTime={gameState.gameOptions.levelStartTime}
                    levelDurationMinutes={gameState.gameOptions.blindLevelDuration}
                    isFinished={tournamentFinished}
                    prizes={
                        gameState.payouts !== undefined
                            ? gameState.payouts.map(p => ({ place: p.place, amount: `$${(Number(p.amount) / 1_000_000).toFixed(2)}` }))
                            : []
                    }
                />
            )}
            <div className={styles.boardRow} style={{ "--action-reserve": `${isUserSeated && !tournamentFinished ? Math.max(actionSlotMaxHeight, ACTION_SLOT_DEFAULT_HEIGHT_PX) + ACTION_SLOT_GAP_PX : 0}px` } as React.CSSProperties}>
                <TableBoard
                    players={tournamentFinished ? gameState.players.map(player => ({ ...player, sumOfBets: "0" })) : gameState.players}
                    maxPlayers={gameState.gameOptions.maxPlayers}
                    localAddress={localAddress}
                    nextToAct={tournamentFinished ? -1 : gameState.nextToAct}
                    smallBlindPosition={gameState.smallBlindPosition}
                    bigBlindPosition={gameState.bigBlindPosition}
                    dealer={gameState.dealer}
                    formatStack={formatAmount}
                    chipValue={chipValue}
                    turnTimeoutSec={turn.timeoutSeconds}
                    turnRemainingSec={turn.timeRemaining}
                    turnKey={turn.turnKey}
                    resultsByAddress={resultsByAddress}
                    winnersBySeat={winnersBySeat}
                    winningCards={winningCards}
                    equityBySeat={equityBySeat}
                    heroFooter={justJoined ? <span className={styles.joinNotice}>YOUR SEAT</span> : undefined}
                    maxBuyIn={gameState.gameOptions.maxBuyIn}
                    onVacantSeatClick={isUserSeated ? undefined : setJoinSeat}
                    communityCards={gameState.communityCards}
                    pot={potText(totalPotMicro)}
                    hasPot={totalPotMicro > 0n}
                    hidePot={tournamentFinished}
                    potValue={chipValue(gameState.totalPot)}
                    mainPot={showMainPot ? potText(mainPotMicro) : undefined}
                    round={gameState.round}
                    theme={tableTheme}
                    sitAndGoWaiting={sitAndGoWaiting}
                    waitingForPlayers={waitingForPlayers}
                >
                    {stepButtons !== undefined && <div className={styles.stepDock}>{stepButtons}</div>}
                    <button
                        type="button"
                        className={styles.historyTab}
                        onClick={() => setLogOpen(open => !open)}
                        aria-expanded={logOpen}
                        aria-label="Hand history"
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m15 18-6-6 6-6" />
                        </svg>
                        <span>History</span>
                    </button>
                    {topUpVisible && (
                        <button
                            type="button"
                            className={styles.topUpButton}
                            disabled={!canTopUp || isSubmitting}
                            onClick={() => setTopUpOpen(true)}
                            title={canTopUp ? "Add chips to your stack" : "You can add chips between hands, not while you are in the current hand."}
                        >
                            <span aria-hidden="true">💰</span> Top-up chips
                        </button>
                    )}
                    {logOpen && (
                        <HandLog
                            actions={gameState.previousActions}
                            handNumber={gameState.handNumber}
                            localAddress={localAddress}
                            formatAmount={formatAmount}
                            currencySymbol={isTournamentBlinds ? "" : "$"}
                            onClose={() => setLogOpen(false)}
                            onReplay={() => navigate("/hand-history", { state: { gameId: tableId } })}
                        />
                    )}
                </TableBoard>
            </div>
            <TableModals
                isSubmitting={isSubmitting}
                leave={
                    leaveOpen && canLeave
                        ? {
                              returnAmount: leaveReturnAmount,
                              isTournament: isTournamentBlinds,
                              isInActiveHand,
                              onClose: () => setLeaveOpen(false),
                              onConfirm: async () => {
                                  // A prize already claimed means the chain has removed the seat: leaving again is a no-op.
                                  const leave = async () => {
                                      try {
                                          return await leaveTable(tableId, currentNetwork);
                                      } catch (err) {
                                          if (!isPayoutAlreadyClaimed(err)) throw err;
                                          return { hash: "", gameId: tableId, action: NonPlayerActionType.LEAVE };
                                      }
                                  };
                                  const left = await runAction("Leave", leave);
                                  if (left) {
                                      setLeaveOpen(false);
                                      navigate("/");
                                  }
                              }
                          }
                        : null
                }
                topUp={
                    topUpOpen && canTopUp && myPlayer !== undefined
                        ? {
                              stack: BigInt(myPlayer.stack),
                              maxAddable: maxTopUp,
                              onClose: () => setTopUpOpen(false),
                              onConfirm: async amount => {
                                  const added = await runAction("Top up", () => topUpTable(tableId, currentNetwork, amount));
                                  if (added) setTopUpOpen(false);
                              }
                          }
                        : null
                }
                result={
                    showResult && myResult !== undefined
                        ? {
                              place: myResult.place,
                              payout: myResult.payout !== "0" ? `$${(Number(myResult.payout) / 1_000_000).toFixed(2)}` : undefined,
                              onClose: dismissResult,
                              // Claiming settles with MsgLeaveGame, so a claimed prize means the seat is already left.
                              onClaim: async () => {
                                  try {
                                      await claimWinnings(tableId, currentNetwork, gameState);
                                      showSuccess("Prize collected");
                                  } catch (err) {
                                      if (!isPayoutAlreadyClaimed(err)) {
                                          showError(actionErrorMessage(err));
                                          return;
                                      }
                                      showSuccess("Prize already collected");
                                  }
                                  dismissResult();
                                  navigate("/");
                              },
                              onLeave: async () => {
                                  try {
                                      await leaveTable(tableId, currentNetwork);
                                      showSuccess("Left the table");
                                  } catch (err) {
                                      if (!isPayoutAlreadyClaimed(err)) {
                                          showError(actionErrorMessage(err));
                                          return;
                                      }
                                  }
                                  dismissResult();
                                  navigate("/");
                              }
                          }
                        : null
                }
                join={
                    modalSeat !== null
                        ? {
                              seatNumber: modalSeat,
                              isTournament: isTournamentBlinds,
                              gameOptions: gameState.gameOptions,
                              seated: gameState.players.length,
                              balance: usdcBalanceAmount,
                              onConfirm: confirmJoin,
                              onClose: closeJoinModal
                          }
                        : null
                }
            />
            {isUserSeated && !tournamentFinished && (
                <div className={styles.actionSlot} ref={setActionSlotElement}>
                {!waitingForPlayers && !sitAndGoWaiting && (
                <PlayerActionButtons
                    isSubmitting={isSubmitting || isFeedStale || awaitingFrame !== null}
                    legalActions={legalActions.legalActions}
                    isPlayerTurn={legalActions.isPlayerTurn}
                    wagerAmount={wagerDisplay}
                    onWagerChange={setWagerAmount}
                    potValue={chipValue(gameState.totalPot)}
                    sitOut={
                        sitOutAllowed
                            ? {
                                  nextHandChecked: sitOutNextHandChecked,
                                  nextBbChecked: sitOutNextBbQueued,
                                  onToggleNextHand: toggleSitOutNextHand,
                                  onToggleNextBb: () => setSitOutNextBbQueued(queued => !queued)
                              }
                            : undefined
                    }
                    handLabel={isFolded ? null : handStrength}
                    stepActive={stepDue}
                    sitInMode={
                        seatDisplay.kind === "sit-in-bootstrap" ? "bootstrap" : seatDisplay.kind === "sit-in-options" ? "options" : "none"
                    }
                    seatNotice={
                        seatDisplay.kind === "pending"
                            ? seatDisplay.waitingMessage
                            : seatDisplay.kind === "waiting-for-players"
                              ? "Waiting for players to join…"
                              : seatDisplay.kind === "auto-sit-in"
                                ? "Sitting you in…"
                                : null
                    }
                    pendingAction={pendingAction ?? awaitingFrame?.label ?? null}
                    activity={autoActivity}
                    bigBlind={gameState.gameOptions.bigBlind}
                    preActions={
                        showPreActionBar
                            ? {
                                  buttons: preActionBtns,
                                  armed: preAction,
                                  callAmountLabel: isTournamentBlinds
                                      ? formatChips(preActionCallMicro.toString())
                                      : `$${microToDecimal(preActionCallMicro)}`,
                                  onArm: action => {
                                      setPreAction(action);
                                      setArmedCallMicro(action === "call-exact" ? preActionCallMicro : null);
                                  }
                              }
                            : undefined
                    }
                    microPerUnit={isTournamentBlinds ? 1 : 1_000_000}
                    raiseToOffset={getRaiseToAmount(0, gameState.previousActions, gameState.round, walletAddress ?? "", isTournamentBlinds)}
                    currencySymbol={isTournamentBlinds ? "" : "$"}
                    onBet={() => runAction("Bet", () => betHand(tableId, toRaw(wagerDisplay), currentNetwork))}
                    onCall={() => runAction("Call", () => callHand(tableId, callRaw, currentNetwork))}
                    onRaise={() => runAction("Raise", () => raiseHand(tableId, toRaw(wagerDisplay), currentNetwork))}
                    onCheck={() => runAction("Check", () => checkHand(tableId, currentNetwork))}
                    onFold={() => runAction("Fold", () => foldHand(tableId, currentNetwork))}
                    onMuck={() => runAction("Muck", () => muckCards(tableId, currentNetwork))}
                    onShow={() => runAction("Show", () => showCards(tableId, currentNetwork))}
                    onSitIn={() => runAction("Sit in", () => sitIn(tableId, currentNetwork))}
                    onSitInAndWait={() => runAction("Sit in and wait", () => sitInAndWait(tableId, currentNetwork))}
                />
                )}
                </div>
            )}
        </>
    );

    return <div className={styles.page}>{content}</div>;
};

export default Table;
