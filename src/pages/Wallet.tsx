import React, { useState, useCallback, useEffect } from "react";
import { COSMOS_CONSTANTS } from "@block52/poker-vm-sdk";
import { getCosmosAddress, setCosmosAddress } from "../utils/cosmos/storage";
import { requireWalletBridge } from "../utils/cosmos/walletBridge";
import { clearCosmosClient, clearSigningClientCache, getSigningClient } from "../utils/cosmos/client";
import { useCosmosWallet } from "../hooks/useCosmosWallet";
import { microToDecimal } from "../utils/currency";
import { parseUsdcToMicro } from "@block52/poker-ui-core/constants/currency";
import { useNetwork } from "../context/NetworkContext";
import { useCopyToClipboard } from "@block52/ui-sdk";
import { useAppKit, useAppKitAccount } from "@reown/appkit/react";
import AvailableCard from "../components/wallet/AvailableCard";
import ActivityPanel from "../components/wallet/ActivityPanel";
import BridgeHistory from "../components/wallet/BridgeHistory";
import DepositWithdrawPanel, { WalletTab } from "../components/wallet/DepositWithdrawPanel";
import WalletKeysModal from "../components/wallet/WalletKeysModal";
import ModalErrorBoundary from "../components/modal/ModalErrorBoundary";
import SeedPhraseGrid from "../components/wallet/SeedPhraseGrid";
import SendModal from "../components/modal/SendModal";
import AvatarPickerModal from "../components/modal/AvatarPickerModal";
import { useOnChainAvatar } from "../hooks/useOnChainAvatar";
import { useEthAccount } from "../hooks/wallet/useEthAccount";
import styles from "./Wallet.module.css";

const Wallet: React.FC = () => {
    const { address: cosmosAddress, balance, loaded: usdcLoaded, error: usdcError, refreshBalance } = useCosmosWallet();
    const { currentNetwork } = useNetwork();

    const [showSendModal, setShowSendModal] = useState(false);
    const [showKeysModal, setShowKeysModal] = useState(false);
    const [showAvatarPicker, setShowAvatarPicker] = useState(false);
    const [avatarRefresh, setAvatarRefresh] = useState(0);
    const [walletTab, setWalletTab] = useState<WalletTab>("deposit");
    const [refreshToken, setRefreshToken] = useState(0);
    const [isRefreshing, setIsRefreshing] = useState(false);

    // The Ethereum wallet derived from the seed: one instance, shared by the wallet card and the deposit form.
    const eth = useEthAccount();
    const refreshEth = eth.refresh;

    const handleRefresh = useCallback(async () => {
        setIsRefreshing(true);
        setRefreshToken(t => t + 1);
        try {
            await Promise.all([refreshBalance(), refreshEth()]);
        } finally {
            setIsRefreshing(false);
        }
    }, [refreshBalance, refreshEth]);

    const usdcBalanceAmount =
        balance.find(b => b.denom === COSMOS_CONSTANTS.TOKEN_DENOM)?.amount ?? "0";

    const handleSend = useCallback(
        async (recipient: string, amountUsdc: string): Promise<string> => {
            const { signingClient, userAddress: fromAddress } = await getSigningClient(currentNetwork);

            const amountMicro = parseUsdcToMicro(amountUsdc);
            return signingClient.sendTokens(
                fromAddress,
                recipient,
                amountMicro,
                COSMOS_CONSTANTS.TOKEN_DENOM,
            );
        },
        [currentNetwork],
    );

    const [existingAddress, setExistingAddress] = useState<string | null>(null);

    const { open: openAppKit } = useAppKit();
    const { address: web3Address, isConnected: isWeb3Connected } = useAppKitAccount();
    const onChainAvatar = useOnChainAvatar(existingAddress, avatarRefresh);

    const [newMnemonic, setNewMnemonic] = useState("");
    const [newAddress, setNewAddress] = useState("");

    const [importMnemonic, setImportMnemonic] = useState("");

    const [isBusy, setIsBusy] = useState(false);
    const [error, setError] = useState("");
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        const load = async () => {
            let address = getCosmosAddress();

            // The wallet is the source of truth: always take the address from it, and repair the stored copy if it differs.
            if (address !== null) {
                try {
                    const derived = await requireWalletBridge().getAddress();
                    if (derived !== address) setCosmosAddress(derived);
                    address = derived;
                } catch (err) {
                    console.error("Failed to derive address:", err);
                }
            }

            setExistingAddress(address);
            setIsLoading(false);
        };

        load();
    }, []);

    const handleSeedSaved = () => {
        setExistingAddress(newAddress);
        setNewMnemonic("");
        setNewAddress("");
    };

    const handleGenerate = async () => {
        setIsBusy(true);
        setError("");
        try {
            const wallet = await requireWalletBridge().generate();
            setCosmosAddress(wallet.address);
            void clearSigningClientCache();
            clearCosmosClient();
            setNewMnemonic(wallet.mnemonic);
            setNewAddress(wallet.address);
        } catch (err) {
            console.error("Generate wallet failed:", err);
            setError("Failed to generate wallet. Please try again.");
        } finally {
            setIsBusy(false);
        }
    };

    const handleImport = async () => {
        setIsBusy(true);
        setError("");
        try {
            const address = await requireWalletBridge().importMnemonic(importMnemonic.trim());
            setCosmosAddress(address);
            void clearSigningClientCache();
            clearCosmosClient();
            setExistingAddress(address);
            setImportMnemonic("");
        } catch (err) {
            console.error("Import wallet failed:", err);
            setError("Failed to import wallet. Check your seed phrase.");
        } finally {
            setIsBusy(false);
        }
    };

    const copy = useCopyToClipboard();

    if (isLoading) {
        return <div className={styles.loading}>Loading wallet...</div>;
    }

    return (
        <div className={styles.page}>
            <div className={styles.inner}>
                <div className={styles.header}>
                    <h1 className={styles.pageTitle}>Wallet</h1>
                    <p className={styles.pageSubtitle}>Your Block52 and Ethereum wallets. Move USDC into Block52 from either, withdraw any time.</p>
                </div>

                {existingAddress && (
                    <div className={styles.grid}>
                        <AvailableCard
                            usdcBalanceMicro={usdcBalanceAmount}
                            usdcLoaded={usdcLoaded}
                            usdcError={usdcError ?? ""}
                            address={existingAddress}
                            eth={eth}
                            web3Address={web3Address === undefined ? null : web3Address}
                            isWeb3Connected={isWeb3Connected}
                            tab={walletTab}
                            onTabChange={setWalletTab}
                            onSend={() => setShowSendModal(true)}
                            onManageWeb3={() => openAppKit({ view: "Account" })}
                            onShowKeys={() => setShowKeysModal(true)}
                            onRefresh={handleRefresh}
                            isRefreshing={isRefreshing}
                        />
                        <DepositWithdrawPanel
                            tab={walletTab}
                            cosmosAddress={existingAddress}
                            eth={eth}
                            usdcBalanceMicro={usdcBalanceAmount}
                            onBalanceRefresh={refreshBalance}
                        />
                    </div>
                )}

                {existingAddress && (
                    <div className={`pane-lite ${styles.card}`}>
                        <span className="section-label">Table avatar</span>
                        <p className={styles.cardDesc}>
                            {onChainAvatar === null
                                ? "Show one of your NFTs on your seat at the tables."
                                : `Registered: ${onChainAvatar.contractAddress} #${onChainAvatar.tokenId}`}
                        </p>
                        <button type="button" className={`btn-ghost ${styles.ghostAction}`} onClick={() => setShowAvatarPicker(true)}>
                            {onChainAvatar === null ? "Choose NFT avatar" : "Change NFT avatar"}
                        </button>
                    </div>
                )}

                {showAvatarPicker && existingAddress && (
                    <AvatarPickerModal
                        cosmosAddress={existingAddress}
                        current={onChainAvatar}
                        onClose={() => setShowAvatarPicker(false)}
                        onRegistered={() => setAvatarRefresh(count => count + 1)}
                    />
                )}

                {existingAddress && (
                    <>
                        <h2 className={styles.sectionTitle}>Activity</h2>
                        <ActivityPanel address={existingAddress} refreshToken={refreshToken} />
                        <h2 className={styles.sectionTitle}>Bridge history</h2>
                        <BridgeHistory address={existingAddress} refreshToken={refreshToken} />
                    </>
                )}

                {/* Generate new wallet */}
                {!existingAddress && (
                    <div className={`pane-lite ${styles.card}`}>
                        <span className="section-label">Generate New Wallet</span>
                        <p className={styles.cardDesc}>
                            Create a new Block52 wallet with a 24-word seed phrase.
                        </p>

                        <button
                            onClick={handleGenerate}
                            disabled={isBusy}
                            className={`btn-glow ${styles.primaryAction} ${styles.fullWidth}`}
                        >
                            {isBusy ? "Generating..." : "Generate New Wallet"}
                        </button>

                        {newMnemonic && (
                            <>
                                <div className={styles.warning}>
                                    <p className={styles.warningTitle}>Important</p>
                                    <p className={styles.warningText}>
                                        Write down your seed phrase and store it safely. This is the only way to recover your wallet.
                                    </p>
                                </div>

                                <div className={styles.field}>
                                    <div className={styles.seedHeaderRow}>
                                        <span className={styles.fieldLabel}>Your Seed Phrase</span>
                                        <button
                                            onClick={() => copy(newMnemonic)}
                                            className={`btn-ghost ${styles.ghostAction}`}
                                        >
                                            Copy
                                        </button>
                                    </div>
                                    <SeedPhraseGrid mnemonic={newMnemonic} />
                                </div>

                                <div className={styles.field}>
                                    <span className={styles.fieldLabel}>Your Address</span>
                                    <div className={styles.fieldRow}>
                                        <input
                                            type="text"
                                            value={newAddress}
                                            readOnly
                                            className={styles.input}
                                        />
                                        <button
                                            onClick={() => copy(newAddress)}
                                            className={`btn-ghost ${styles.ghostAction}`}
                                        >
                                            Copy
                                        </button>
                                    </div>
                                </div>

                                <button
                                    onClick={handleSeedSaved}
                                    className={`btn-glow ${styles.primaryAction} ${styles.fullWidth}`}
                                >
                                    I have saved my seed phrase
                                </button>
                            </>
                        )}
                    </div>
                )}

                {/* Import wallet */}
                {!existingAddress && (
                    <div className={`pane-lite ${styles.card}`}>
                        <span className="section-label">Import Existing Wallet</span>
                        <p className={styles.cardDesc}>
                            Import an existing wallet using your 12 or 24-word seed phrase.
                        </p>

                        <div className={styles.field}>
                            <span className={styles.fieldLabel}>Seed Phrase</span>
                            <textarea
                                value={importMnemonic}
                                onChange={e => setImportMnemonic(e.target.value)}
                                placeholder="Enter your seed phrase (12 or 24 words)"
                                rows={3}
                                className={styles.textarea}
                            />
                        </div>

                        <button
                            onClick={handleImport}
                            disabled={isBusy || !importMnemonic.trim()}
                            className={`btn-glow ${styles.primaryAction} ${styles.fullWidth}`}
                        >
                            {isBusy ? "Importing..." : "Import Wallet"}
                        </button>
                    </div>
                )}

                {error && (
                    <div className={styles.error}>
                        <p className={styles.errorText}>{error}</p>
                    </div>
                )}
            </div>

            {showSendModal && cosmosAddress && (
                <SendModal
                    fromAddress={cosmosAddress}
                    usdcBalance={microToDecimal(BigInt(usdcBalanceAmount))}
                    onSend={handleSend}
                    onClose={() => setShowSendModal(false)}
                />
            )}

            {showKeysModal && existingAddress && (
                <ModalErrorBoundary onClose={() => setShowKeysModal(false)}>
                    <WalletKeysModal
                        address={existingAddress}
                        onClose={() => setShowKeysModal(false)}
                        onCleared={() => {
                            setShowKeysModal(false);
                            setExistingAddress(null);
                            setNewMnemonic("");
                            setNewAddress("");
                        }}
                    />
                </ModalErrorBoundary>
            )}
        </div>
    );
};

export default Wallet;
