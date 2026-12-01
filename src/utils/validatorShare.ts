/**
 * A validator's share of each protocol fee. The chain splits every fee across the
 * bonded validators in proportion to their bonded USDC, so the share is bond / total bond.
 */
export function protocolFeeShare(bondedUsdc: number, totalBondedUsdc: number): string {
    if (!(totalBondedUsdc > 0) || !(bondedUsdc >= 0)) return "—";
    const percent = (bondedUsdc / totalBondedUsdc) * 100;
    return `${percent.toFixed(percent % 1 === 0 ? 0 : 1)}%`;
}
