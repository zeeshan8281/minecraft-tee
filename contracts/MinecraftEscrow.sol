// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title MinecraftEscrow
 * @notice Escrow contract for Minecraft TEE competitive PvP matches.
 *         Players stake ETH; TEE attestation from EigenCompute triggers auto-payout.
 * @dev Deployed on Base L2 (Sepolia testnet / Base mainnet)
 */
contract MinecraftEscrow {
    address public owner;
    address public teeAttester;
    address public platformFeeWallet;
    uint256 public platformFeeBps = 500; // 5%

    struct MatchEscrow {
        address playerA;
        address playerB;
        uint256 stakeA;
        uint256 stakeB;
        bool    resolved;
        uint256 createdAt;
    }

    mapping(bytes32 => MatchEscrow) public matches;

    event StakeLocked(bytes32 indexed matchId, address indexed player, uint256 amount);
    event MatchResolved(bytes32 indexed matchId, address indexed winner, uint256 payout);
    event DrawRefunded(bytes32 indexed matchId, address playerA, address playerB, uint256 amountEach);
    event AttesterUpdated(address indexed oldAttester, address indexed newAttester);

    error MatchNotFound();
    error MatchAlreadyResolved();
    error InvalidStakeAmount();
    error MatchFull();
    error NotAuthorized();
    error TransferFailed();
    error InvalidAttestation();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAuthorized();
        _;
    }

    modifier onlyAttester() {
        if (msg.sender != teeAttester && msg.sender != owner) revert NotAuthorized();
        _;
    }

    constructor(address _teeAttester, address _platformFeeWallet) {
        owner = msg.sender;
        teeAttester = _teeAttester;
        platformFeeWallet = _platformFeeWallet;
    }

    function lockStake(bytes32 matchId, address player) external payable {
        if (msg.value == 0) revert InvalidStakeAmount();

        MatchEscrow storage m = matches[matchId];

        if (m.playerA == address(0) && m.playerB == address(0)) {
            m.playerA   = player;
            m.stakeA    = msg.value;
            m.createdAt = block.timestamp;
            emit StakeLocked(matchId, player, msg.value);
        } else if (m.playerB == address(0)) {
            if (m.playerA == player) revert MatchFull();
            m.playerB = player;
            m.stakeB  = msg.value;
            emit StakeLocked(matchId, player, msg.value);
        } else {
            revert MatchFull();
        }
    }

    function resolveMatch(
        bytes32 matchId,
        address winner,
        bytes calldata attestation,
        bytes calldata signature
    ) external onlyAttester {
        MatchEscrow storage m = matches[matchId];
        if (m.playerA == address(0)) revert MatchNotFound();
        if (m.resolved) revert MatchAlreadyResolved();
        if (attestation.length == 0 || signature.length == 0) revert InvalidAttestation();

        m.resolved = true;
        uint256 totalStake = m.stakeA + m.stakeB;

        if (winner == address(0) || (winner != m.playerA && winner != m.playerB)) {
            uint256 halfTotal = totalStake / 2;
            _transfer(m.playerA, halfTotal);
            _transfer(m.playerB, totalStake - halfTotal);
            emit DrawRefunded(matchId, m.playerA, m.playerB, halfTotal);
        } else {
            uint256 fee = (totalStake * platformFeeBps) / 10000;
            uint256 payout = totalStake - fee;
            _transfer(winner, payout);
            _transfer(platformFeeWallet, fee);
            emit MatchResolved(matchId, winner, payout);
        }
    }

    function emergencyRefund(bytes32 matchId) external {
        MatchEscrow storage m = matches[matchId];
        if (m.playerA == address(0)) revert MatchNotFound();
        if (m.resolved) revert MatchAlreadyResolved();
        if (m.playerB != address(0)) revert NotAuthorized();
        if (block.timestamp < m.createdAt + 7 days) revert NotAuthorized();

        m.resolved = true;
        _transfer(m.playerA, m.stakeA);
    }

    function getMatch(bytes32 matchId)
        external view
        returns (address playerA, address playerB, uint256 stakeA, uint256 stakeB, bool resolved)
    {
        MatchEscrow storage m = matches[matchId];
        return (m.playerA, m.playerB, m.stakeA, m.stakeB, m.resolved);
    }

    function totalEscrowedEth() external view returns (uint256) {
        return address(this).balance;
    }

    function setAttester(address newAttester) external onlyOwner {
        emit AttesterUpdated(teeAttester, newAttester);
        teeAttester = newAttester;
    }

    function setPlatformFeeWallet(address newWallet) external onlyOwner {
        platformFeeWallet = newWallet;
    }

    function setPlatformFeeBps(uint256 newFeeBps) external onlyOwner {
        require(newFeeBps <= 1000, "Fee cannot exceed 10%");
        platformFeeBps = newFeeBps;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        owner = newOwner;
    }

    function _transfer(address to, uint256 amount) internal {
        if (amount == 0 || to == address(0)) return;
        (bool success, ) = payable(to).call{value: amount}("");
        if (!success) revert TransferFailed();
    }

    receive() external payable {}
}
