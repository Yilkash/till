// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title TillAgentRegistry
/// @notice An ERC-8004 style identity registry for AI agents that pay on Till. Each agent is an
///         ERC-721 token: the token's owner controls the agent's card (agentURI) and metadata, and
///         links the wallet the agent pays with. Linking a wallet needs a signature from that wallet,
///         so nobody can claim an address they don't control. When the identity changes hands, the
///         linked wallet is cleared and the new owner must link one again.
/// @dev QDay doesn't provide an official ERC-8004 registry on Aevum for this challenge and asked
///      builders to deploy their own. Interface follows ERC-8004's Identity Registry: register,
///      setAgentURI, getMetadata / setMetadata, setAgentWallet / getAgentWallet / unsetAgentWallet.
contract TillAgentRegistry is ERC721, EIP712 {
    struct MetadataEntry {
        string key;
        bytes value;
    }

    bytes32 public constant AGENT_WALLET_TYPEHASH =
        keccak256("AgentWallet(uint256 agentId,address newWallet,uint256 deadline)");
    /// @dev The wallet is stored under this metadata key too, as ERC-8004 describes, but only
    ///      setAgentWallet can change it.
    string private constant WALLET_KEY = "agentWallet";

    uint256 private _nextId = 1;
    mapping(uint256 agentId => string) private _uris;
    mapping(uint256 agentId => address) private _wallets;
    mapping(uint256 agentId => mapping(string key => bytes)) private _metadata;

    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
    event MetadataSet(uint256 indexed agentId, string indexed indexedKey, string key, bytes value);
    event AgentWalletSet(uint256 indexed agentId, address indexed wallet);

    error NotAuthorized(uint256 agentId);
    error ReservedKey();
    error SignatureExpired();
    error BadWalletSignature();
    error ZeroAddress();

    constructor() ERC721("Till Agent Identity", "TILLAGENT") EIP712("TillAgentRegistry", "1") {}

    // ---------------------------------------------------------------- registration

    function register() external returns (uint256 agentId) {
        return _register("", new MetadataEntry[](0));
    }

    function register(string calldata agentURI) external returns (uint256 agentId) {
        return _register(agentURI, new MetadataEntry[](0));
    }

    function register(string calldata agentURI, MetadataEntry[] calldata metadata) external returns (uint256 agentId) {
        return _register(agentURI, metadata);
    }

    function _register(string memory agentURI, MetadataEntry[] memory metadata) private returns (uint256 agentId) {
        agentId = _nextId++;
        _safeMint(msg.sender, agentId);
        _uris[agentId] = agentURI;
        // The registering account is the agent's wallet until the owner links another one.
        _wallets[agentId] = msg.sender;
        for (uint256 i; i < metadata.length; ++i) _setMetadata(agentId, metadata[i].key, metadata[i].value);
        emit Registered(agentId, agentURI, msg.sender);
        emit AgentWalletSet(agentId, msg.sender);
    }

    // ---------------------------------------------------------------- owner controls

    function setAgentURI(uint256 agentId, string calldata newURI) external onlyAuthorized(agentId) {
        _uris[agentId] = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    function setMetadata(uint256 agentId, string calldata key, bytes calldata value) external onlyAuthorized(agentId) {
        _setMetadata(agentId, key, value);
    }

    /// @notice Link the wallet this agent pays with. `signature` is the wallet's EIP-712 signature
    ///         over (agentId, newWallet, deadline); smart-contract wallets sign via ERC-1271.
    function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes calldata signature) external onlyAuthorized(agentId) {
        if (newWallet == address(0)) revert ZeroAddress();
        if (block.timestamp > deadline) revert SignatureExpired();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(AGENT_WALLET_TYPEHASH, agentId, newWallet, deadline)));
        if (!SignatureChecker.isValidSignatureNow(newWallet, digest, signature)) revert BadWalletSignature();
        _wallets[agentId] = newWallet;
        emit AgentWalletSet(agentId, newWallet);
    }

    function unsetAgentWallet(uint256 agentId) external onlyAuthorized(agentId) {
        delete _wallets[agentId];
        emit AgentWalletSet(agentId, address(0));
    }

    // ---------------------------------------------------------------- views

    function tokenURI(uint256 agentId) public view override returns (string memory) {
        _requireOwned(agentId);
        return _uris[agentId];
    }

    function getAgentWallet(uint256 agentId) external view returns (address) {
        _requireOwned(agentId);
        return _wallets[agentId];
    }

    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory) {
        _requireOwned(agentId);
        if (keccak256(bytes(key)) == keccak256(bytes(WALLET_KEY))) return abi.encodePacked(_wallets[agentId]);
        return _metadata[agentId][key];
    }

    function isAuthorizedOrOwner(address spender, uint256 agentId) external view returns (bool) {
        return _isAuthorized(_requireOwned(agentId), spender, agentId);
    }

    function totalAgents() external view returns (uint256) {
        return _nextId - 1;
    }

    function getVersion() external pure returns (string memory) {
        return "1.0.0";
    }

    function walletDigest(uint256 agentId, address newWallet, uint256 deadline) external view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(AGENT_WALLET_TYPEHASH, agentId, newWallet, deadline)));
    }

    // ---------------------------------------------------------------- internals

    modifier onlyAuthorized(uint256 agentId) {
        if (!_isAuthorized(_requireOwned(agentId), msg.sender, agentId)) revert NotAuthorized(agentId);
        _;
    }

    function _setMetadata(uint256 agentId, string memory key, bytes memory value) private {
        if (keccak256(bytes(key)) == keccak256(bytes(WALLET_KEY))) revert ReservedKey();
        _metadata[agentId][key] = value;
        emit MetadataSet(agentId, key, key, value);
    }

    /// @dev A new owner must link the agent's wallet again: the old link doesn't travel with the token.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0) && from != to) {
            delete _wallets[tokenId];
            emit AgentWalletSet(tokenId, address(0));
        }
    }
}
