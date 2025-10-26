pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract NFTLendFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchNotOpen();
    error BatchClosed();
    error InvalidCooldown();
    error ReplayAttempt();
    error StateMismatch();
    error InvalidProof();
    error NotInitialized();

    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event PausedContract();
    event UnpausedContract();
    event CooldownSet(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event DataSubmitted(address indexed provider, uint256 indexed batchId, uint256 encryptedScore);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 finalScore);

    address public owner;
    mapping(address => bool) public providers;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    uint256 public currentBatchId;
    bool public batchOpen;

    struct EncryptedUserData {
        euint32 creditScore; // Encrypted credit score (0-100)
        euint32 nftValue;    // Encrypted NFT value (e.g., in ETH, scaled to fit u32)
        euint32 loanAmount;  // Encrypted desired loan amount (scaled to fit u32)
        euint32 loanTerm;    // Encrypted loan term (e.g., in days)
    }
    mapping(uint256 => EncryptedUserData) public encryptedUserData;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkSubmissionCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        providers[owner] = true;
        cooldownSeconds = 60; // Default cooldown: 60 seconds
        currentBatchId = 0;
        batchOpen = false;
    }

    function addProvider(address _provider) external onlyOwner {
        providers[_provider] = true;
        emit ProviderAdded(_provider);
    }

    function removeProvider(address _provider) external onlyOwner {
        providers[_provider] = false;
        emit ProviderRemoved(_provider);
    }

    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit PausedContract();
    }

    function unpause() external onlyOwner {
        paused = false;
        emit UnpausedContract();
    }

    function setCooldownSeconds(uint256 _cooldownSeconds) external onlyOwner {
        if (_cooldownSeconds == 0) revert InvalidCooldown();
        uint256 oldCooldown = cooldownSeconds;
        cooldownSeconds = _cooldownSeconds;
        emit CooldownSet(oldCooldown, _cooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        if (batchOpen) revert BatchNotOpen(); // Or a more specific error like "BatchAlreadyOpen"
        currentBatchId++;
        batchOpen = true;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        if (!batchOpen) revert BatchClosed(); // Or "BatchAlreadyClosed"
        batchOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function submitEncryptedData(
        euint32 _encryptedCreditScore,
        euint32 _encryptedNftValue,
        euint32 _encryptedLoanAmount,
        euint32 _encryptedLoanTerm
    ) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (!batchOpen) revert BatchClosed();

        lastSubmissionTime[msg.sender] = block.timestamp;

        encryptedUserData[currentBatchId] = EncryptedUserData({
            creditScore: _encryptedCreditScore,
            nftValue: _encryptedNftValue,
            loanAmount: _encryptedLoanAmount,
            loanTerm: _encryptedLoanTerm
        });

        emit DataSubmitted(
            msg.sender,
            currentBatchId,
            _encryptedCreditScore.toBytes32() // Emitting one of the encrypted values for event
        );
    }

    function requestLoanAssessment(uint256 _batchId) external onlyProvider whenNotPaused checkDecryptionCooldown {
        if (batchOpen) revert BatchNotOpen(); // Cannot assess if batch is still open for submissions

        lastDecryptionRequestTime[msg.sender] = block.timestamp;

        EncryptedUserData memory data = encryptedUserData[_batchId];
        _requireInitialized(data.creditScore);
        _requireInitialized(data.nftValue);
        _requireInitialized(data.loanAmount);
        _requireInitialized(data.loanTerm);

        // 1. Prepare Ciphertexts for decryption
        // We want to decrypt the final risk score and the loan approval status
        euint32 memory riskScore = _computeRiskScore(data);
        ebool memory isApproved = _checkApproval(data, riskScore);

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = riskScore.toBytes32();
        cts[1] = isApproved.toBytes32();

        // 2. Compute State Hash
        bytes32 stateHash = _hashCiphertexts(cts);

        // 3. Request Decryption
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        // 4. Store Context
        decryptionContexts[requestId] = DecryptionContext({
            batchId: _batchId,
            stateHash: stateHash,
            processed: false
        });

        emit DecryptionRequested(requestId, _batchId);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        // a. Replay Guard
        if (decryptionContexts[requestId].processed) {
            revert ReplayAttempt();
        }

        // b. State Verification
        // Rebuild cts in the exact same order as in requestLoanAssessment
        EncryptedUserData memory data = encryptedUserData[decryptionContexts[requestId].batchId];
        euint32 memory riskScore = _computeRiskScore(data);
        ebool memory isApproved = _checkApproval(data, riskScore);

        bytes32[] memory currentCts = new bytes32[](2);
        currentCts[0] = riskScore.toBytes32();
        currentCts[1] = isApproved.toBytes32();

        bytes32 currentHash = _hashCiphertexts(currentCts);
        if (currentHash != decryptionContexts[requestId].stateHash) {
            revert StateMismatch();
        }

        // c. Proof Verification
        if (!FHE.checkSignatures(requestId, cleartexts, proof)) {
            revert InvalidProof();
        }

        // d. Decode & Finalize
        // cleartexts is abi.encodePacked(uint32, bool)
        // First 32 bytes for uint32, next 1 byte for bool
        uint32 finalRiskScore = uint32(bytes4(cleartexts));
        bool finalIsApproved = uint8(cleartexts[32]) != 0;

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, decryptionContexts[requestId].batchId, finalRiskScore);
        // Further actions with finalRiskScore and finalIsApproved can be taken here
        // e.g., storing them in a mapping for frontend display or triggering other logic.
    }

    function _computeRiskScore(EncryptedUserData memory _data) internal pure returns (euint32) {
        // Placeholder FHE computation for risk score
        // Example: riskScore = (loanAmount / nftValue) * (1 - creditScore/100) + (loanTerm / 365)
        // All operations are on encrypted types
        euint32 memory loanToValue = _data.loanAmount.fheMul(FHE.asEuint32(10000)).fheDiv(_data.nftValue); // Scaled to avoid decimals
        euint32 memory creditFactor = FHE.asEuint32(100).fheSub(_data.creditScore).fheMul(FHE.asEuint32(100)); // (100 - creditScore) * 100
        euint32 memory termFactor = _data.loanTerm.fheMul(FHE.asEuint32(1000)).fheDiv(FHE.asEuint32(365)); // loanTerm / 365 * 1000

        euint32 memory riskScore = loanToValue.fheMul(creditFactor).fheDiv(FHE.asEuint32(10000)).fheAdd(termFactor);
        return riskScore.fheDiv(FHE.asEuint32(100)); // Scale back down
    }

    function _checkApproval(EncryptedUserData memory _data, euint32 _riskScore) internal pure returns (ebool) {
        // Placeholder FHE logic for approval
        // Example: Approve if riskScore < threshold (e.g., 50) AND loanAmount < nftValue * LTV (e.g., 0.8)
        euint32 memory threshold = FHE.asEuint32(50);
        ebool memory scoreOk = _riskScore.fheLt(threshold);

        euint32 memory ltv = FHE.asEuint32(80); // 80%
        euint32 memory maxLoan = _data.nftValue.fheMul(ltv).fheDiv(FHE.asEuint32(100));
        ebool memory amountOk = _data.loanAmount.fheLe(maxLoan);

        return scoreOk.fheAnd(amountOk);
    }

    function _hashCiphertexts(bytes32[] memory _cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(_cts, address(this)));
    }

    function _initIfNeeded(euint32 _val, uint32 _clearVal) internal {
        if (!_val.isInitialized()) {
            _val = FHE.asEuint32(_clearVal);
        }
    }

    function _requireInitialized(euint32 _val) internal pure {
        if (!_val.isInitialized()) {
            revert NotInitialized();
        }
    }
}